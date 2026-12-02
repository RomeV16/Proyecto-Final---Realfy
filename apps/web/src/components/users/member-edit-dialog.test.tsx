// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, toast } = vi.hoisted(() => ({ apiClient: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast }));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { MemberEditDialog } from './member-edit-dialog';

const MEMBER = {
  id: 'u2',
  email: 'beto@example.test',
  firstName: 'Beto',
  lastName: 'Ventas',
  role: 'Ventas',
  status: 'active',
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  invitationExpiresAt: null,
  invitationExpired: false,
} as never;

const onClose = vi.fn();
const onChanged = vi.fn();
const onEmailChange = vi.fn();

function open(member: unknown = MEMBER) {
  const user = userEvent.setup();
  renderEs(
    <ConfirmProvider>
      <MemberEditDialog member={member as never} onClose={onClose} onChanged={onChanged} onEmailChange={onEmailChange} />
    </ConfirmProvider>,
  );
  return { user, dialog: () => screen.getByRole('dialog') };
}

describe('MemberEditDialog', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockResolvedValue({});
    toast.success.mockReset();
    onClose.mockReset();
    onChanged.mockReset();
    onEmailChange.mockReset();
  });

  it('no muestra nada sin usuario', () => {
    open(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('guarda el nombre y apellido con PATCH profile', async () => {
    const { user, dialog } = open();
    const first = within(dialog()).getByLabelText(/^Nombre/);
    expect(first).toHaveValue('Beto');
    await user.clear(first);
    await user.type(first, ' Alberto ');
    await user.click(within(dialog()).getByRole('button', { name: 'Guardar nombre' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/users/u2/profile');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ firstName: 'Alberto', lastName: 'Ventas' });
    expect(toast.success).toHaveBeenCalledWith('Nombre actualizado');
  });

  it('valida el nombre vacío sin llamar a la API', async () => {
    const { user, dialog } = open();
    await user.clear(within(dialog()).getByLabelText(/^Nombre/));
    await user.click(within(dialog()).getByRole('button', { name: 'Guardar nombre' }));
    expect(within(dialog()).getByText('Este campo es obligatorio')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('valida el correo nuevo', async () => {
    const { user, dialog } = open();
    await user.type(within(dialog()).getByLabelText(/^Correo nuevo/), 'no-es-correo');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    expect(within(dialog()).getByText('Ingresá un correo electrónico válido')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('pide el cambio de correo; si el correo salió solo avisa', async () => {
    apiClient.mockResolvedValue({ newEmail: 'nuevo@example.test', expiresAt: '2026-12-31T00:00:00.000Z', emailQueued: true });
    const { user, dialog } = open();
    await user.type(within(dialog()).getByLabelText(/^Correo nuevo/), 'nuevo@example.test');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Enviamos el enlace de confirmación a nuevo@example.test'));
    expect(apiClient.mock.calls[0][0]).toBe('/users/u2/email-change');
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ newEmail: 'nuevo@example.test' });
    expect(onEmailChange).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('si el correo no pudo salir entrega el enlace para compartirlo', async () => {
    const request = { newEmail: 'nuevo@example.test', expiresAt: '2026-12-31T00:00:00.000Z', emailQueued: false, link: 'https://x.test/a#t=1' };
    apiClient.mockResolvedValue(request);
    const { user, dialog } = open();
    await user.type(within(dialog()).getByLabelText(/^Correo nuevo/), 'nuevo@example.test');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    await waitFor(() => expect(onEmailChange).toHaveBeenCalledWith(request));
  });

  it('muestra el error de la API', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(409, 'EMAIL_IN_USE', 'x'));
    const { user, dialog } = open();
    await user.type(within(dialog()).getByLabelText(/^Correo nuevo/), 'otro@example.test');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Este correo ya tiene una cuenta');
  });

  it('con un cambio pendiente lo muestra y permite cancelarlo', async () => {
    const { user, dialog } = open({ ...(MEMBER as object), pendingEmail: 'pend@example.test' });
    expect(within(dialog()).getByText('Cambio de correo pendiente a pend@example.test')).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Cancelar cambio' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Cambio de correo cancelado'));
    expect(apiClient.mock.calls[0][0]).toBe('/users/u2/email-change/revoke');
  });

  it('cierra las sesiones solo después de confirmar y avisa la cantidad', async () => {
    apiClient.mockResolvedValue({ id: 'u2', revoked: 3 });
    const { user, dialog } = open();
    await user.click(within(dialog()).getByRole('button', { name: 'Cerrar sesiones de este usuario' }));
    const confirmDialog = (await screen.findAllByRole('dialog')).at(-1)!;
    expect(apiClient).not.toHaveBeenCalled();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cerrar sesiones' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Se cerraron 3 sesiones'));
    expect(apiClient.mock.calls[0][0]).toBe('/users/u2/sessions/revoke');
  });

  it('si no confirma no cierra nada, y «Cerrar» cierra el diálogo', async () => {
    const { user, dialog } = open();
    await user.click(within(dialog()).getByRole('button', { name: 'Cerrar sesiones de este usuario' }));
    const confirmDialog = (await screen.findAllByRole('dialog')).at(-1)!;
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalled();
    await user.click(within(dialog()).getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('si la persona es Admin pide la contraseña propia y la manda', async () => {
    apiClient.mockResolvedValue({ newEmail: 'nuevo@example.test', expiresAt: 'x', emailQueued: true });
    const { user, dialog } = open({ ...(MEMBER as object), roles: ['Admin'] });
    await user.type(within(dialog()).getByLabelText(/^Correo nuevo/), 'nuevo@example.test');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    expect(apiClient).not.toHaveBeenCalled();
    await user.type(within(dialog()).getByLabelText(/^Tu contraseña actual/), 'Actual12345');
    await user.click(within(dialog()).getByRole('button', { name: 'Enviar enlace de confirmación' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ newEmail: 'nuevo@example.test', currentPassword: 'Actual12345' });
  });
});
