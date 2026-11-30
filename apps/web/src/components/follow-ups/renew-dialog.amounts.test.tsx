// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { RenewDialog } from './renew-dialog';

const writes = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');
const sent = () => JSON.parse((writes()[0][1] as { body: string }).body);

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return {};
    if (path === '/tenants/me/operational-defaults') return { fees: {} };
    return {};
  });
});

async function open() {
  const user = userEvent.setup({ delay: null });
  renderLocale(
    <RenewDialog contractId="c1" effectiveEnd="2026-12-15" currentRent="150000" currency="ARS" guarantors={[]} onClose={() => {}} onSaved={() => {}} />,
    'es',
  );
  return user;
}

describe('CP-3164 renovación: el alquiler y el honorario se leen con el idioma y la moneda de cada campo', () => {
  it('«1.500,50» de alquiler y «100,50» de honorario en dólares llegan como 1500.50 y 100.50', async () => {
    const user = await open();
    const rent = screen.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.type(rent, '1.500,50');
    await user.type(screen.getByLabelText('Honorarios de renovación'), '100,50');
    await user.selectOptions(screen.getByLabelText('Moneda'), 'USD');
    await user.click(screen.getByRole('button', { name: 'Renovar' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent()).toMatchObject({ rent: '1500.50', fee: { amount: '100.50', currency: 'USD' } });
  });

  it('el alquiler se escribe en la moneda del contrato: «$ 1.500,50» vale y «US$ 1.500,50» se rechaza', async () => {
    const user = await open();
    const rent = screen.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.type(rent, 'US$ 1.500,50');
    await user.click(screen.getByRole('button', { name: 'Renovar' }));
    expect((await screen.findAllByText(/símbolo de otra moneda/)).length).toBeGreaterThan(0);
    expect(writes()).toHaveLength(0);
    await user.clear(rent);
    await user.type(rent, '$ 1.500,50');
    await user.click(screen.getByRole('button', { name: 'Renovar' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent().rent).toBe('1500.50');
  });

  it('«65.5» es ambiguo y no se envía', async () => {
    const user = await open();
    const rent = screen.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.type(rent, '65.5');
    await user.click(screen.getByRole('button', { name: 'Renovar' }));
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(writes()).toHaveLength(0);
  });
});
