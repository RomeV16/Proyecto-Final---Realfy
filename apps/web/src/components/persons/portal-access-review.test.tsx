// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, role, success } = vi.hoisted(() => ({ apiClient: vi.fn(), role: { current: 'Admin' }, success: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: (...a: unknown[]) => success(...a), error: vi.fn() } }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: role.current } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: role.current } }),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { PortalAccessReviewList, PortalAccessReviewNotice } from './portal-access-review';

const REVIEW = { id: 'r1', personId: 'p1', personName: 'Vera Portal', kinds: ['inquilino' as const], status: 'Pending' as const, detectedAt: '2026-12-02T10:00:00.000Z' };

function wrap(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>{node}</ConfirmProvider>
    </NextIntlClientProvider>,
  );
}

describe('Revisión del acceso al portal', () => {
  beforeEach(() => {
    apiClient.mockReset();
    success.mockReset();
    role.current = 'Admin';
  });

  it('CP-4586 — el listado muestra a quién revisar con enlace a su ficha y «Mantener acceso» llama a la API y recarga', async () => {
    apiClient.mockResolvedValueOnce({ items: [REVIEW] }).mockResolvedValueOnce({ id: 'r1', status: 'Kept' }).mockResolvedValueOnce({ items: [] });
    const user = userEvent.setup();
    wrap(<PortalAccessReviewList />);
    expect(await screen.findByRole('link', { name: 'Vera Portal' })).toHaveAttribute('href', '/persons/p1');
    expect(screen.getByText(/sigue con acceso al portal de inquilinos sin nada vivo/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mantener acceso' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/portal-access-reviews/r1/keep', { method: 'POST' }));
    expect(success).toHaveBeenCalledWith('Se mantiene el acceso de Vera Portal.');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Vera Portal' })).toBeNull());
  });

  it('CP-4587 — «Quitar acceso» pide confirmación antes de llamar a la API', async () => {
    apiClient.mockResolvedValueOnce({ items: [REVIEW] }).mockResolvedValueOnce({ id: 'r1', status: 'Revoked' }).mockResolvedValueOnce({ items: [] });
    const user = userEvent.setup();
    wrap(<PortalAccessReviewList />);
    await user.click(await screen.findByRole('button', { name: 'Quitar acceso' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('No se borra nada');
    expect(apiClient).toHaveBeenCalledTimes(1);
    const buttons = screen.getAllByRole('button', { name: 'Quitar acceso' });
    await user.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/portal-access-reviews/r1/revoke', { method: 'POST' }));
    expect(success).toHaveBeenCalledWith('Se quitó el acceso de Vera Portal.');
  });

  it('CP-4588 — un rol sin permiso no ve nada ni pide nada, y sin pendientes no muestra la sección', async () => {
    role.current = 'Ventas';
    const denied = wrap(<PortalAccessReviewList />);
    await waitFor(() => expect(denied.container.textContent).toBe(''));
    expect(apiClient).not.toHaveBeenCalled();
    denied.unmount();
    role.current = 'Admin';
    apiClient.mockResolvedValueOnce({ items: [] });
    const empty = wrap(<PortalAccessReviewList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(empty.container.textContent).toBe('');
  });

  it('CP-4586 — si la lista falla no muestra nada; si la decisión falla muestra el error y deja decidir de nuevo', async () => {
    apiClient.mockRejectedValueOnce(new Error('red'));
    const failed = wrap(<PortalAccessReviewList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(failed.container.textContent).toBe('');
    failed.unmount();

    apiClient.mockReset();
    apiClient.mockRejectedValueOnce(new ApiRequestError(404, 'PORTAL_REVIEW_NOT_FOUND', 'x'));
    const user = userEvent.setup();
    const onDone = vi.fn();
    wrap(<PortalAccessReviewNotice review={REVIEW} onDone={onDone} />);
    await user.click(screen.getByRole('button', { name: 'Mantener acceso' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Esta revisión ya se resolvió');
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Mantener acceso' })).toBeEnabled();
  });

  it('CP-4585 — en el panel de la persona una revisión pendiente ofrece las dos decisiones y una mantenida solo lo recuerda', () => {
    const pending = wrap(<PortalAccessReviewNotice review={{ ...REVIEW, kinds: ['inquilino', 'titular'] }} onDone={vi.fn()} />);
    expect(screen.getByText(/Sigue con acceso al portal de inquilinos, portal de titulares/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar acceso' })).toBeInTheDocument();
    pending.unmount();
    wrap(<PortalAccessReviewNotice review={{ ...REVIEW, status: 'Kept' }} onDone={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Se decidió mantener el acceso');
    expect(screen.queryByRole('button', { name: 'Quitar acceso' })).toBeNull();
  });
});
