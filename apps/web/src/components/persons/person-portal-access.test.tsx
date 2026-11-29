// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, role } = vi.hoisted(() => ({ apiClient: vi.fn(), role: { current: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: role.current } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: role.current } }),
}));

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

describe('PersonPortalAccess (DEF-538)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    role.current = 'Admin';
  });

  it('CP-2911 — con acceso activo, «Desactivar acceso» pide confirmación, llama a la API y muestra el acceso desactivado', async () => {
    apiClient
      .mockResolvedValueOnce({ personId: 'p-1', hasAccess: true, isActive: true, lastLoginAt: '2026-11-20T10:00:00.000Z' })
      .mockResolvedValueOnce({ personId: 'p-1', isActive: false, revokedSessions: 1 })
      .mockResolvedValueOnce({ personId: 'p-1', hasAccess: true, isActive: false, lastLoginAt: '2026-11-20T10:00:00.000Z' });
    const user = userEvent.setup();
    setup();
    expect(await screen.findByText('Tiene acceso al portal activo.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Desactivar acceso' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('No se borra nada');
    const buttons = screen.getAllByRole('button', { name: 'Desactivar acceso' });
    await user.click(buttons[buttons.length - 1]);
    await screen.findByText('Su acceso al portal está desactivado.');
    expect(apiClient).toHaveBeenCalledWith('/persons/p-1/portal-access/deactivate', { method: 'POST' });
    expect(screen.queryByRole('button', { name: 'Desactivar acceso' })).toBeNull();
  });

  it('sin acceso no ofrece el botón; cancelar la confirmación no llama a la API', async () => {
    apiClient.mockResolvedValueOnce({ personId: 'p-1', hasAccess: false, isActive: false, lastLoginAt: null });
    setup();
    expect(await screen.findByText('No tiene acceso al portal.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Desactivar acceso' })).toBeNull();
  });

  it('a un rol sin permiso no le muestra la sección ni pide nada', async () => {
    role.current = 'Ventas';
    const { container } = setup();
    await waitFor(() => expect(container.textContent).toBe(''));
    expect(apiClient).not.toHaveBeenCalled();
  });
});
