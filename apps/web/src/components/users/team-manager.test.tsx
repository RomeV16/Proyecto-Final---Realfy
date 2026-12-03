// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, toast, auth, refreshUser } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  refreshUser: vi.fn().mockResolvedValue(undefined),
  toast: { success: vi.fn(), error: vi.fn() },
  auth: { user: { id: 'me', role: 'Admin' } },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: auth.user, refreshUser }),
  useOptionalAuth: () => ({ user: auth.user, refreshUser }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { TeamManager } from './team-manager';

const member = (over: Record<string, unknown>) => ({
  id: 'u1',
  email: 'ana@example.test',
  firstName: 'Ana',
  lastName: 'Prueba',
  role: 'Admin',
  status: 'active',
  lastLoginAt: '2026-09-01T15:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  invitationExpiresAt: null,
  invitationExpired: false,
  ...over,
});

const ME = member({ id: 'me', email: 'yo@example.test', firstName: 'Yo', lastName: 'Mismo' });
const VENTAS = member({ id: 'u2', email: 'beto@example.test', firstName: 'Beto', lastName: 'Ventas', role: 'Ventas' });
const BAJA = member({ id: 'u3', email: 'carla@example.test', firstName: 'Carla', lastName: 'Baja', role: 'Lectura', status: 'inactive', lastLoginAt: null });
const INVITED = member({
  id: 'i1',
  email: 'nuevo@example.test',
  firstName: null,
  lastName: null,
  role: 'Gerente',
  status: 'invited',
  lastLoginAt: null,
  invitationExpiresAt: '2026-12-31T00:00:00.000Z',
});
const EXPIRED = member({ ...INVITED, id: 'i2', email: 'vencida@example.test', invitationExpired: true });

const LINK = {
  id: 'x1',
  email: 'nuevo@example.test',
  expiresAt: '2026-12-31T15:00:00.000Z',
  token: 'tok',
  link: 'https://app.example.test/activar#t=tok',
  emailQueued: false,
};

let team: unknown[];
function mockApi(handlers: Record<string, () => unknown> = {}) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    const key = `${init?.method ?? 'GET'} ${path}`;
    if (handlers[key]) return Promise.resolve().then(handlers[key]);
    if (key === 'GET /users') return Promise.resolve(team);
    return Promise.resolve({});
  });
}

async function setup() {
  const user = userEvent.setup();
  renderEs(
    <ConfirmProvider>
      <TeamManager />
    </ConfirmProvider>,
  );
  await screen.findByRole('table');
  return { user, table: () => within(screen.getByRole('table')) };
}

describe('TeamManager', () => {
  beforeEach(() => {
    apiClient.mockReset();
    toast.success.mockReset();
    toast.error.mockReset();
    refreshUser.mockClear();
    auth.user = { id: 'me', role: 'Admin' };
    team = [ME, VENTAS, BAJA, INVITED, EXPIRED];
    mockApi();
  });

  it('lista al equipo con su estado', async () => {
    const { table } = await setup();
    expect(await table().findByText('Beto Ventas')).toBeInTheDocument();
    expect(table().getAllByText('Activo')).toHaveLength(2);
    expect(table().getByText('Desactivado')).toBeInTheDocument();
    expect(table().getByText('Invitado')).toBeInTheDocument();
    expect(table().getByText('Invitación vencida')).toBeInTheDocument();
    expect(table().getAllByText('Pendiente de aceptar')).toHaveLength(2);
    expect(table().getByText('Todavía no ingresó')).toBeInTheDocument();
    expect(table().getAllByText(/^Vence el .*2026/)).toHaveLength(2);
  });

  it('CP-3544 — la columna Roles muestra un distintivo por cada rol, en orden de prioridad', async () => {
    team = [ME, member({ id: 'u9', email: 'mix@example.test', firstName: 'Mix', lastName: 'Roles', role: 'Liquidaciones', roles: ['Ventas', 'Liquidaciones'] })];
    mockApi();
    const { table } = await setup();
    const row = (await table().findByText('Mix Roles')).closest('tr')!;
    const chips = within(row).getAllByTestId('role-chip').map((c) => c.textContent);
    expect(chips).toEqual(['Liquidaciones', 'Ventas']);
    expect(screen.getByRole('columnheader', { name: 'Roles' })).toBeInTheDocument();
  });

  it('CP-3008 — una invitación vencida porque el correo ya tiene cuenta (aceptó otra) lo dice', async () => {
    team = [ME, member({ ...INVITED, id: 'i3', email: 'ya-tiene@example.test', invitationExpired: true, invitationExpiredReason: 'EMAIL_REGISTERED' })];
    mockApi();
    const { table } = await setup();
    expect(await table().findByText('Vencida: el correo ya tiene una cuenta')).toBeInTheDocument();
  });

  it('no ofrece darse de baja a uno mismo', async () => {
    const { table } = await setup();
    const row = table().getByText('Yo Mismo').closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Cambiar roles' })).toBeInTheDocument();
  });

  it('invita: valida, crea y muestra el enlace para compartir', async () => {
    mockApi({ 'POST /users/invite': () => LINK });
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Invitar usuario' }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    expect(within(dialog).getByText('Este campo es obligatorio')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Correo electrónico/), 'no-es-correo');
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    expect(within(dialog).getByText('Ingresá un correo electrónico válido')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Correo electrónico/));
    await user.type(within(dialog).getByLabelText(/^Correo electrónico/), 'nuevo@example.test');
    // Ventas viene marcado de entrada: se cambia por Gerente y Soporte (CP-3544).
    await user.click(within(dialog).getByRole('checkbox', { name: /^Ventas/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^Gerente/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^Soporte/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));

    const share = await screen.findByRole('dialog', {}, { timeout: 3000 });
    await waitFor(() => expect(within(share).getByText('Enlace de invitación')).toBeInTheDocument());
    const call = apiClient.mock.calls.find(([p]) => p === '/users/invite')!;
    expect(JSON.parse(call[1].body)).toEqual({ email: 'nuevo@example.test', roles: ['Gerente', 'Soporte'] });
    expect(within(share).getByLabelText('Enlace')).toHaveValue(LINK.link);
    expect(within(share).getByText(/no envía correos/)).toBeInTheDocument();
    expect(within(share).getByText(/Sirve una sola vez y vence el/)).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Invitación creada');
  });

  it('«Copiar enlace» de una invitación pendiente rota el enlace sin mandar correo y lo muestra una sola vez; copia y avisa si el portapapeles falla', async () => {
    mockApi({ 'POST /users/invitations/i1/link': () => LINK });
    const { user, table } = await setup();
    const row = table().getByText('nuevo@example.test').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Copiar enlace' }));
    const share = await screen.findByRole('dialog');
    expect(await within(share).findByText(/reemplaza al anterior/)).toBeInTheDocument();
    expect(within(share).getByLabelText('Enlace')).toHaveValue(LINK.link);
    expect(apiClient.mock.calls.some(([p]) => p === '/users/i1/invitation/resend')).toBe(false);

    await user.click(within(share).getByRole('button', { name: 'Copiar enlace' }));
    expect(await navigator.clipboard.readText()).toBe(LINK.link);
    expect(toast.success).toHaveBeenCalledWith('Enlace copiado');

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(within(share).getByRole('button', { name: 'Copiar enlace' }));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No se pudo copiar'));

    await user.click(within(share).getByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reenviar con el correo en camino no muestra el enlace (la API no lo manda): solo avisa; sin correo, lo muestra', async () => {
    const { token: _t, link: _l, ...WITHOUT } = LINK;
    mockApi({ 'POST /users/invitations/i1/resend': () => ({ ...WITHOUT, emailQueued: true }) });
    const { user, table } = await setup();
    const row = table().getByText('nuevo@example.test').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Reenviar invitación' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invitación enviada por correo a nuevo@example.test'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mockApi({ 'POST /users/invitations/i1/resend': () => LINK });
    await user.click(within(row).getByRole('button', { name: 'Reenviar invitación' }));
    const share = await screen.findByRole('dialog');
    expect(within(share).getByLabelText('Enlace')).toHaveValue(LINK.link);
    expect(within(share).getByText(/no envía correos/)).toBeInTheDocument();
  });

  it('crear una invitación cuyo correo salió no muestra el enlace: avisa por correo', async () => {
    const { token: _t, link: _l, ...WITHOUT } = LINK;
    mockApi({ 'POST /users/invite': () => ({ ...WITHOUT, emailQueued: true }) });
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Invitar usuario' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Correo electrónico/), 'nuevo@example.test');
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invitación enviada por correo a nuevo@example.test'));
    expect(screen.queryByLabelText('Enlace')).not.toBeInTheDocument();
  });

  it('muestra los errores de invitar según el código', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Invitar usuario' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Correo electrónico/), 'beto@example.test');

    apiClient.mockRejectedValueOnce(new ApiRequestError(400, 'USER_ALREADY_EXISTS', 'x'));
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    expect(await within(dialog).findByText(/Ya hay un usuario con este correo/)).toBeInTheDocument();

    apiClient.mockRejectedValueOnce(new ApiRequestError(409, 'INVITATION_ALREADY_PENDING', 'x'));
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    expect(await within(dialog).findByText(/invitación pendiente para este correo/)).toBeInTheDocument();

    apiClient.mockRejectedValueOnce(new Error('boom'));
    await user.click(within(dialog).getByRole('button', { name: 'Crear invitación' }));
    expect(await within(dialog).findByText('No se pudo crear la invitación')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('genera el enlace para cambiar la contraseña de un usuario activo', async () => {
    mockApi({
      'POST /users/u2/password-reset-link': () => ({ ...LINK, email: 'beto@example.test', link: 'https://app.example.test/auth/password-reset?token=r' }),
    });
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Enlace para cambiar contraseña' }));
    const share = await screen.findByRole('dialog');
    expect(await within(share).findByText('Enlace para cambiar la contraseña')).toBeInTheDocument();
    expect(within(share).getByLabelText('Enlace')).toHaveValue('https://app.example.test/auth/password-reset?token=r');
    const inactiveRow = table().getByText('Carla Baja').closest('tr')!;
    expect(within(inactiveRow).queryByRole('button', { name: 'Enlace para cambiar contraseña' })).not.toBeInTheDocument();
  });

  it('cambia el rol', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Cambiar roles' }));
    const dialog = screen.getByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Guardar roles' });
    expect(save).toBeDisabled();
    expect(within(dialog).getByRole('group', { name: 'Roles de Beto Ventas' })).toBeInTheDocument();
    // Suma Liquidaciones a Ventas (CP-3544): los dos quedan marcados y el pedido lleva la lista.
    await user.click(within(dialog).getByRole('checkbox', { name: /^Liquidaciones/ }));
    await user.click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Roles actualizados'));
    const call = apiClient.mock.calls.find(([p]) => p === '/users/u2/roles')!;
    expect(call[1].method).toBe('PATCH');
    expect(JSON.parse(call[1].body)).toEqual({ roles: ['Liquidaciones', 'Ventas'] });
  });

  it('explica por qué no se pudo cambiar el rol', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Yo Mismo').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Cambiar roles' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /^Gerente/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^Administrador/ }));
    apiClient.mockRejectedValueOnce(new ApiRequestError(409, 'LAST_ADMIN', 'x'));
    await user.click(within(dialog).getByRole('button', { name: 'Guardar roles' }));
    await user.click(await screen.findByRole('button', { name: 'Quitarme Administrador' }));
    expect(await within(dialog).findByText(/al menos un administrador activo/)).toBeInTheDocument();
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it('CP-3550 — quitarse Admin a uno mismo pide confirmación, y al guardar se vuelve a leer la sesión', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Yo Mismo').closest('tr')!;
    const openDialog = async () => {
      await user.click(within(row).getByRole('button', { name: 'Cambiar roles' }));
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('checkbox', { name: /^Gerente/ }));
      await user.click(within(dialog).getByRole('checkbox', { name: /^Administrador/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Guardar roles' }));
    };
    // Cancelar: no manda nada.
    await openDialog();
    const confirmText = await screen.findByText(/Solo otro Administrador puede devolvértelo/);
    await user.click(within(confirmText.closest('[role="dialog"]') as HTMLElement).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([p]) => p === '/users/me/roles')).toBe(false);
    // Confirmar: manda la lista y refresca la sesión.
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar roles' }));
    await user.click(await screen.findByRole('button', { name: 'Quitarme Administrador' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Roles actualizados'));
    expect(apiClient.mock.calls.find(([p]) => p === '/users/me/roles')![1].method).toBe('PATCH');
    expect(refreshUser).toHaveBeenCalledTimes(1);
  });

  it('CP-3550 — cambiar los roles de otro no pide confirmación ni refresca la sesión', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Cambiar roles' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /^Administrador/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Guardar roles' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Roles actualizados'));
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it('desactiva con confirmación y reactiva', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Desactivar' }));
    const confirmDialog = screen.getByRole('dialog');
    expect(within(confirmDialog).getByText(/Beto Ventas no va a poder ingresar/)).toBeInTheDocument();

    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([p]) => p === '/users/u2/deactivate')).toBe(false);

    await user.click(within(row).getByRole('button', { name: 'Desactivar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Desactivar' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Usuario desactivado'));
    expect(apiClient.mock.calls.find(([p]) => p === '/users/u2/deactivate')![1].method).toBe('POST');

    const inactive = table().getByText('Carla Baja').closest('tr')!;
    await user.click(within(inactive).getByRole('button', { name: 'Activar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reactivar' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Usuario reactivado'));
    expect(apiClient.mock.calls.some(([p]) => p === '/users/u3/reactivate')).toBe(true);
  });

  it('avisa el motivo cuando una acción falla', async () => {
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Desactivar' }));
    apiClient.mockRejectedValueOnce(new ApiRequestError(409, 'LAST_ADMIN', 'x'));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText(/al menos un administrador activo/)).toBeInTheDocument();

    apiClient.mockRejectedValueOnce(new Error('boom'));
    await user.click(within(row).getByRole('button', { name: 'Enlace para cambiar contraseña' }));
    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(screen.queryByText(/al menos un administrador activo/)).not.toBeInTheDocument();
  });

  it('el Gerente ve el equipo en solo lectura', async () => {
    auth.user = { id: 'g1', role: 'Gerente' };
    const { table } = await setup();
    expect(screen.queryByRole('button', { name: 'Invitar usuario' })).not.toBeInTheDocument();
    expect(table().queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Solo un administrador puede invitar o modificar usuarios.')).toBeInTheDocument();
    expect(table().getByText('Beto Ventas')).toBeInTheDocument();
  });

  it.each(['Ventas', 'Lectura'])('%s no ve el equipo ni lo pide', async (role) => {
    auth.user = { id: 'x', role };
    renderEs(
      <ConfirmProvider>
        <TeamManager />
      </ConfirmProvider>,
    );
    expect(screen.getByText('Solo un administrador puede invitar o modificar usuarios.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('si no se pudo cargar, muestra el error en lugar de la tabla', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(500, 'INTERNAL_ERROR', 'x'));
    renderEs(
      <ConfirmProvider>
        <TeamManager />
      </ConfirmProvider>,
    );
    expect(await screen.findByText(/El servidor tuvo un problema/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('CP-3661 — revoca una invitación pendiente con confirmación y la saca de la lista', async () => {
    const { user, table } = await setup();
    const row = table().getAllByText('nuevo@example.test')[0].closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Revocar invitación' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/El enlace de nuevo@example.test deja de servir/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Revocar' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invitación revocada'));
    expect(apiClient.mock.calls.find(([p]) => p === '/users/invitations/i1/revoke')![1].method).toBe('POST');
  });

  it('CP-4576 — una cuenta sin verificar lleva la marca «Correo sin verificar» y «Reenviar verificación» llama a la API y avisa a qué correo salió', async () => {
    team = [ME, member({ ...VENTAS, emailVerificationPending: true }), BAJA];
    mockApi({ 'POST /users/u2/verification/resend': () => ({ emailQueued: true }) });
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    expect(within(row).getByText('Correo sin verificar')).toBeInTheDocument();
    expect(table().getAllByText('Correo sin verificar')).toHaveLength(1);
    await user.click(within(row).getByRole('button', { name: 'Reenviar verificación' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Verificación enviada a beto@example.test.'));
    expect(apiClient.mock.calls.find(([p]) => p === '/users/u2/verification/resend')![1].method).toBe('POST');
    // Una cuenta verificada no ofrece reenviar.
    expect(within(table().getByText('Carla Baja').closest('tr')!).queryByRole('button', { name: 'Reenviar verificación' })).toBeNull();
  });

  it('CP-4576 — si el correo no pudo salir, «Reenviar verificación» lo dice y no muestra ningún enlace', async () => {
    team = [ME, member({ ...VENTAS, emailVerificationPending: true })];
    mockApi({ 'POST /users/u2/verification/resend': () => ({ emailQueued: false }) });
    const { user, table } = await setup();
    await user.click(within(table().getByText('Beto Ventas').closest('tr')!).getByRole('button', { name: 'Reenviar verificación' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No se pudo mandar el correo de verificación')));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('CP-3661 — cancelar la confirmación no revoca', async () => {
    const { user, table } = await setup();
    const row = table().getAllByText('nuevo@example.test')[0].closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Revocar invitación' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([p]) => p === '/users/invitations/i1/revoke')).toBe(false);
  });

  it('«Editar» abre el diálogo del usuario; con un cambio de correo pendiente lo muestra en la fila y en el diálogo', async () => {
    team = [ME, member({ id: 'u2', email: 'beto@example.test', firstName: 'Beto', lastName: 'Ventas', pendingEmail: 'nuevo@example.test' }), INVITED];
    mockApi();
    const { user, table } = await setup();
    const row = table().getByText('Beto Ventas').closest('tr')!;
    expect(within(row).getByText('Pendiente: nuevo@example.test')).toBeInTheDocument();
    expect(within(table().getByText('nuevo@example.test', { selector: 'td' }).closest('tr')!).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Editar' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Cambio de correo pendiente a nuevo@example.test')).toBeInTheDocument();
  });

  it('si el correo del cambio no pudo salir, muestra el enlace para compartir', async () => {
    mockApi({
      'POST /users/u2/email-change': () => ({ newEmail: 'nuevo@example.test', expiresAt: '2026-12-31T15:00:00.000Z', emailQueued: false, link: 'https://app.example.test/activar#t=zz' }),
    });
    const { user, table } = await setup();
    await user.click(within(table().getByText('Beto Ventas').closest('tr')!).getByRole('button', { name: 'Editar' }));
    await user.type(within(screen.getByRole('dialog')).getByLabelText(/^Correo nuevo/), 'nuevo@example.test');
    await user.click(screen.getByRole('button', { name: 'Enviar enlace de confirmación' }));
    const share = await screen.findByRole('dialog');
    expect(await within(share).findByText('Enlace para confirmar el correo nuevo')).toBeInTheDocument();
    expect(within(share).getByLabelText('Enlace')).toHaveValue('https://app.example.test/activar#t=zz');
    expect(within(share).getByText(/Compartí este enlace con nuevo@example.test/)).toBeInTheDocument();
  });

  it('un usuario desactivado también se puede editar; sin permiso de gestión no hay botón', async () => {
    const { user, table } = await setup();
    await user.click(within(table().getByText('Carla Baja').closest('tr')!).getByRole('button', { name: 'Editar' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
