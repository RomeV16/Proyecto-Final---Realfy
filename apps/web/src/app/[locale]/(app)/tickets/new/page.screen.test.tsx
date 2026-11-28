// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, push } = vi.hoisted(() => ({ apiClient: vi.fn(), push: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/tickets/new',
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import NewTicketPage from './page';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

function mockApi() {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return Promise.resolve({ id: 't-9' });
    if (path.startsWith('/properties')) {
      return Promise.resolve({ items: [{ id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa', city: 'Ciudad Prueba' }] });
    }
    if (path === '/ticket-categories') return Promise.resolve([{ id: 'c-1', name: 'Plomería' }]);
    return Promise.resolve({});
  });
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByPlaceholderText('Ej: Pérdida de agua en baño'), 'Gotera de prueba');
  await user.selectOptions(screen.getByLabelText(/Propiedad/), 'p-1');
  await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
}

describe('NewTicketPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
  });

  it('CP-1469: el ticket nace interno: la casilla "Visible para el inquilino" viene desmarcada', async () => {
    mockApi();
    renderEs(<NewTicketPage />);
    const box = await screen.findByRole('checkbox', { name: /Visible para el inquilino/ });
    expect(box).not.toBeChecked();
    const user = userEvent.setup();
    await fillAndSubmit(user);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ propertyId: 'p-1', title: 'Gotera de prueba', priority: 'Media', visibleToTenant: false }),
        }),
      ),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t-9'));
  });

  it('CP-1469: marcar la casilla manda el ticket como visible para el inquilino', async () => {
    mockApi();
    renderEs(<NewTicketPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('checkbox', { name: /Visible para el inquilino/ }));
    await fillAndSubmit(user);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets',
        expect.objectContaining({ body: expect.stringContaining('"visibleToTenant":true') }),
      ),
    );
  });

  it('pide título y propiedad antes de enviar', async () => {
    mockApi();
    renderEs(<NewTicketPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Crear ticket' }));
    expect(screen.getByText('Escribí un título para el ticket.')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Ej: Pérdida de agua en baño'), 'Algo');
    await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
    expect(screen.getByText('Elegí una propiedad para el ticket.')).toBeInTheDocument();
  });
});
