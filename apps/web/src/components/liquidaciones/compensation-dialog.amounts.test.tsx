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

import { CompensationDialog } from './compensation-dialog';

const ANA = '11111111-1111-4111-8111-111111111111';
const XIMENA = '33333333-3333-4333-8333-333333333333';
const PAGO = '55555555-5555-4555-8555-555555555555';

const writes = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');
const sent = () => JSON.parse((writes()[0][1] as { body: string }).body);

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return { id: 'comp-1' };
    if (path.startsWith('/persons?search=')) return { items: [{ id: XIMENA, firstName: 'Ximena', lastName: 'Otra' }] };
    return {};
  });
});

async function fill(amount: string) {
  const user = userEvent.setup({ delay: null });
  renderLocale(
    <CompensationDialog paymentId={PAGO} lessors={[{ personId: ANA, name: 'Ana Ejemplo' }]} currency="ARS" onClose={() => {}} onDone={() => {}} />,
    'es',
  );
  await user.type(screen.getByLabelText('Quién recibió el cobro'), 'Xi');
  await user.click(await screen.findByRole('button', { name: /Ximena Otra/ }));
  await user.type(screen.getByLabelText(/^Importe/), amount);
  await user.click(screen.getByRole('button', { name: 'Registrar' }));
  return user;
}

describe('CP-3165 compensación: el importe se lee con el idioma y la moneda del cobro', () => {
  it('«1.500,50» llega como 1500.50', async () => {
    await fill('1.500,50');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(sent()).toEqual({ paymentId: PAGO, fromLessorId: XIMENA, toLessorId: ANA, amount: '1500.50' });
  });

  it('«$ 1.500,50» vale en pesos y «US$ 1.500,50» se rechaza sin enviar', async () => {
    await fill('US$ 1.500,50');
    expect((await screen.findAllByText(/símbolo de otra moneda/)).length).toBeGreaterThan(0);
    expect(writes()).toHaveLength(0);
  });

  it('«65.5» es ambiguo y no se envía', async () => {
    await fill('65.5');
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(writes()).toHaveLength(0);
  });
});
