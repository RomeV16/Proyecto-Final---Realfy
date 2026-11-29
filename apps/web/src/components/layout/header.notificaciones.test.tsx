// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba', email: 'ana@example.test' } as unknown },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => {
  const value = () => ({ user: auth.user, logout: vi.fn() });
  return { useAuth: value, useOptionalAuth: value };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { NOTIFICATIONS_CHANGED } from '@/hooks/use-unread-notifications';
import { Header } from './header';

beforeEach(() => {
  apiClient.mockReset();
  auth.user = { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba', email: 'ana@example.test' };
});

describe('Header — contador de avisos sin leer (CP-2027)', () => {
  it('la campana muestra cuántos avisos sin leer hay, con el total del servidor', async () => {
    apiClient.mockResolvedValue({ count: 7 });
    renderEs(<Header onMenuToggle={() => {}} />);
    const badge = await screen.findByRole('status', { name: '7 avisos sin leer' });
    expect(badge).toHaveTextContent('7');
    expect(apiClient).toHaveBeenCalledWith('/notifications/unread-count');
  });

  it('un solo aviso se nombra en singular y más de 99 se abrevia', async () => {
    apiClient.mockResolvedValue({ count: 1 });
    const { unmount } = renderEs(<Header onMenuToggle={() => {}} />);
    expect(await screen.findByRole('status', { name: '1 aviso sin leer' })).toBeInTheDocument();
    unmount();

    apiClient.mockResolvedValue({ count: 250 });
    renderEs(<Header onMenuToggle={() => {}} />);
    expect(await screen.findByText('99+')).toBeInTheDocument();
  });

  it('sin avisos pendientes no muestra el contador', async () => {
    apiClient.mockResolvedValue({ count: 0 });
    renderEs(<Header onMenuToggle={() => {}} />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('si la lectura falla no inventa un contador', async () => {
    apiClient.mockRejectedValue(new Error('sin red'));
    renderEs(<Header onMenuToggle={() => {}} />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('se actualiza cuando la pantalla de avisos marca algo como leído', async () => {
    apiClient.mockResolvedValue({ count: 3 });
    renderEs(<Header onMenuToggle={() => {}} />);
    await screen.findByRole('status', { name: '3 avisos sin leer' });

    apiClient.mockResolvedValue({ count: 0 });
    await act(async () => {
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });

  it('sin sesión no pide nada', () => {
    auth.user = null;
    renderEs(<Header onMenuToggle={() => {}} />);
    expect(apiClient).not.toHaveBeenCalled();
  });
});
