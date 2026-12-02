// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, role } = vi.hoisted(() => ({ apiClient: vi.fn(), role: { current: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: role.current } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: role.current } }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { PersonPortalAccess } from './person-portal-access';

function setup() {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>
        <PersonPortalAccess personId="p-1" />
      </ConfirmProvider>
    </NextIntlClientProvider>,
  );
}

const VIEW = {
  personId: 'p-1',
  hasAccess: false,
  isActive: false,
  lastLoginAt: null,
  loginEmail: null,
  email: 'vera@ejemplo.test',
  portals: { inquilino: true, titular: false },
  invitation: null,
  resetPending: false,
  blocker: null,
};
const invitation = (delivery: string) => ({
  id: 'al-1',
  email: 'vera@ejemplo.test',
  expiresAt: '2026-12-09T10:00:00.000Z',
  sendCount: 1,
  lastSentAt: '2026-12-02T10:00:00.000Z',
  delivery,
});

describe('PersonPortalAccess (DEF-538)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    role.current = 'Admin';
  });

  it('CP-2911 — con acceso activo, «Desactivar acceso» pide confirmación, llama a la API y muestra el acceso desactivado', async () => {
    apiClient
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', lastLoginAt: '2026-11-20T10:00:00.000Z', blocker: 'ALREADY_ACTIVE' })
      .mockResolvedValueOnce({ personId: 'p-1', isActive: false, revokedSessions: 1 })
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: false, loginEmail: 'vera@ejemplo.test', lastLoginAt: '2026-11-20T10:00:00.000Z' });
    const user = userEvent.setup();
    setup();
    expect(await screen.findByText('Tiene acceso al portal activo.')).toBeTruthy();
    expect(screen.getByText('Entra con: vera@ejemplo.test')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Desactivar acceso' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('No se borra nada');
    const buttons = screen.getAllByRole('button', { name: 'Desactivar acceso' });
    await user.click(buttons[buttons.length - 1]);
    await screen.findByText('Su acceso al portal está desactivado.');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/disable', { method: 'POST' });
    expect(screen.queryByRole('button', { name: 'Desactivar acceso' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reactivar acceso' })).toBeTruthy();
  });

  it('sin acceso ni con qué invitar no ofrece el botón de desactivar', async () => {
    apiClient.mockResolvedValueOnce({ ...VIEW, blocker: 'NO_EMAIL', email: null });
    setup();
    expect(await screen.findByText('No tiene acceso al portal.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Desactivar acceso' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Invitar al portal' })).toBeNull();
    expect(screen.getByText('Cargá su correo en la ficha para poder invitarla.')).toBeTruthy();
  });

  it('a un rol sin permiso no le muestra la sección ni pide nada', async () => {
    role.current = 'Ventas';
    const { container } = setup();
    await waitFor(() => expect(container.textContent).toBe(''));
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-4459 — muestra a qué portales entraría y «Invitar al portal» llama a la API; si el correo sale no muestra el enlace', async () => {
    apiClient
      .mockResolvedValueOnce(VIEW)
      .mockResolvedValueOnce({ id: 'al-1', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-09T10:00:00.000Z', emailQueued: true })
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('sending') });
    const user = userEvent.setup();
    setup();
    expect(await screen.findByText('Portales a los que accede: portal de inquilinos.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Invitar al portal' }));
    expect(await screen.findByText('Enviando…')).toBeTruthy();
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/invite', { method: 'POST' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/Invitación pendiente para vera@ejemplo.test/)).toBeTruthy();
  });

  it('CP-4459 — si el correo no puede salir, la respuesta trae el enlace y se muestra una sola vez en el diálogo', async () => {
    apiClient
      .mockResolvedValueOnce(VIEW)
      .mockResolvedValueOnce({ id: 'al-1', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-09T10:00:00.000Z', emailQueued: false, token: 'tok', link: 'https://app.test/activar#t=tok' })
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('noMailService') });
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Invitar al portal' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Enlace') as HTMLInputElement).value).toBe('https://app.test/activar#t=tok');
    expect(await screen.findByText('La plataforma no manda correos: copiá el enlace y mandáselo.')).toBeTruthy();
  });

  it.each([
    ['sent', 'Enviada por correo.'],
    ['delivered', 'Entregada por correo.'],
    ['bounced', 'El correo rebotó: corregí el correo de la ficha y reenviá, o copiá el enlace.'],
    ['failed', 'El correo no salió: copiá el enlace y mandáselo.'],
    ['optedOut', 'Pidió no recibir correos: copiá el enlace y mandáselo.'],
    ['expired', 'La invitación venció: reenviala.'],
    ['notSent', 'Todavía no se mandó por correo.'],
  ])('CP-4459 — el estado del correo «%s» se explica y ofrece reenviar, copiar el enlace y revocar', async (delivery, text) => {
    apiClient.mockResolvedValueOnce({ ...VIEW, invitation: invitation(delivery) });
    setup();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reenviar invitación' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copiar enlace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revocar invitación' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invitar al portal' })).toBeNull();
  });

  it('CP-4459 — «Reenviar» y «Copiar enlace» llaman a su ruta; copiar muestra el enlace nuevo', async () => {
    apiClient
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('bounced') })
      .mockResolvedValueOnce({ id: 'al-1', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-09T10:00:00.000Z', emailQueued: true })
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('sending') })
      .mockResolvedValueOnce({ id: 'al-1', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-09T10:00:00.000Z', emailQueued: false, link: 'https://app.test/activar#t=nuevo' })
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('notSent') });
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Reenviar invitación' }));
    await screen.findByText('Enviando…');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/resend', { method: 'POST' });
    await user.click(screen.getByRole('button', { name: 'Copiar enlace' }));
    const dialog = await screen.findByRole('dialog');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/link', { method: 'POST' });
    expect(dialog.textContent).toContain('Este enlace reemplaza al anterior');
  });

  it('CP-4476 — con acceso activo ofrece enviar o copiar el enlace para cambiar la contraseña; no se ofrece sin acceso activo', async () => {
    const ACTIVE = { ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE' };
    apiClient
      .mockResolvedValueOnce(ACTIVE)
      .mockResolvedValueOnce({ id: 'al-2', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-02T12:00:00.000Z', emailQueued: true })
      .mockResolvedValueOnce(ACTIVE)
      .mockResolvedValueOnce({ id: 'al-3', personId: 'p-1', email: 'vera@ejemplo.test', expiresAt: '2026-12-02T12:00:00.000Z', emailQueued: false, link: 'https://app.test/activar#t=nuevo' })
      .mockResolvedValueOnce(ACTIVE);
    const user = userEvent.setup();
    const { unmount } = setup();
    await user.click(await screen.findByRole('button', { name: 'Enviar enlace para cambiar la contraseña' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/password-reset', { method: 'POST' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Copiar enlace de contraseña nueva' }));
    const dialog = await screen.findByRole('dialog');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/password-reset/link', { method: 'POST' });
    expect(dialog.textContent).toContain('Enlace para cambiar la contraseña');
    expect(dialog.textContent).toContain('Este enlace reemplaza al anterior');
    unmount();

    apiClient.mockReset();
    apiClient.mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: false, loginEmail: 'vera@ejemplo.test' });
    setup();
    await screen.findByRole('button', { name: 'Reactivar acceso' });
    expect(screen.queryByRole('button', { name: 'Enviar enlace para cambiar la contraseña' })).toBeNull();
  });

  it('CP-4459 — «Revocar invitación» pide confirmación y llama a su ruta', async () => {
    apiClient
      .mockResolvedValueOnce({ ...VIEW, invitation: invitation('sent') })
      .mockResolvedValueOnce({ id: 'al-1', revoked: true })
      .mockResolvedValueOnce(VIEW);
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Revocar invitación' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('El enlace deja de servir');
    const buttons = screen.getAllByRole('button', { name: 'Revocar invitación' });
    await user.click(buttons[buttons.length - 1]);
    await screen.findByRole('button', { name: 'Invitar al portal' });
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/revoke', { method: 'POST' });
  });

  it('CP-4459 — un error de la API (correo en uso) se muestra con el nombre de la otra persona', async () => {
    apiClient.mockResolvedValueOnce(VIEW).mockRejectedValueOnce(new ApiRequestError(409, 'PORTAL_EMAIL_IN_USE', 'x', { params: { name: 'Ana Portal' } }));
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Invitar al portal' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Este correo ya da acceso al portal a Ana Portal');
  });

  it('CP-4459 — un acceso activo sin correo de ingreso lo dice y se puede invitar de nuevo', async () => {
    apiClient.mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: null });
    setup();
    expect(await screen.findByText(/sin correo con el que ingresar/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invitar al portal' })).toBeTruthy();
  });

  it('CP-4459 — «Reactivar acceso» llama a su ruta; en solo lectura no hay acciones', async () => {
    apiClient
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: false, loginEmail: 'vera@ejemplo.test' })
      .mockResolvedValueOnce({ personId: 'p-1', isActive: true })
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE' });
    const user = userEvent.setup();
    const { unmount } = setup();
    await user.click(await screen.findByRole('button', { name: 'Reactivar acceso' }));
    await screen.findByText('Tiene acceso al portal activo.');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/enable', { method: 'POST' });
    unmount();

    apiClient.mockReset().mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE' });
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <ConfirmProvider>
          <PersonPortalAccess personId="p-1" readOnly />
        </ConfirmProvider>
      </NextIntlClientProvider>,
    );
    await screen.findByText('Tiene acceso al portal activo.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('CP-4583 — un acceso sin verificar lo marca «Correo sin verificar» y «Reenviar verificación» llama a la API y avisa a quién salió', async () => {
    apiClient
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE', emailVerificationPending: true })
      .mockResolvedValueOnce({ emailQueued: true })
      .mockResolvedValueOnce({ ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE', emailVerificationPending: true });
    const user = userEvent.setup();
    setup();
    expect(await screen.findByText('Correo sin verificar')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reenviar verificación' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/verification/resend', { method: 'POST' }));
    expect(toast.success).toHaveBeenCalledWith('Verificación enviada a vera@ejemplo.test.');
  });

  it('CP-4583 — si el correo no puede salir lo dice y si la API falla muestra el error', async () => {
    const verified = { ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE', emailVerificationPending: true };
    apiClient.mockResolvedValueOnce(verified).mockResolvedValueOnce({ emailQueued: false }).mockResolvedValueOnce(verified);
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Reenviar verificación' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No se pudo mandar el correo de verificación')));
    apiClient.mockRejectedValueOnce(new ApiRequestError(429, 'EMAIL_VERIFICATION_LIMIT', 'x'));
    await user.click(screen.getByRole('button', { name: 'Reenviar verificación' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('demasiadas veces hoy');
  });

  it('CP-4585 — con una revisión abierta muestra el aviso con las dos decisiones y al decidir recarga el estado', async () => {
    const review = { id: 'r1', personId: 'p-1', personName: 'Vera Portal', kinds: ['inquilino'], status: 'Pending', detectedAt: '2026-12-02T10:00:00.000Z' };
    const active = { ...VIEW, hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE', review };
    apiClient.mockResolvedValueOnce(active).mockResolvedValueOnce({ id: 'r1', status: 'Kept' }).mockResolvedValueOnce({ ...active, review: { ...review, status: 'Kept' } });
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Mantener acceso' }));
    expect(await screen.findByText(/Se decidió mantener el acceso/)).toBeTruthy();
    expect(apiClient).toHaveBeenCalledWith('/portal-access-reviews/r1/keep', { method: 'POST' });
  });
});
