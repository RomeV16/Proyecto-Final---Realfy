// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { CommissionConfig } from './commission-config';

const EXISTING = {
  id: 'cc-1',
  contractId: 'c-1',
  type: 'Mixed',
  percentage: '7.50',
  fixedAmount: '15000.00',
  adminFee: '0.00',
  repairMgmtFeePct: '10.00',
  notes: null,
};

function serve(existing: unknown) {
  apiClient.mockImplementation(async (_path: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') return { ...EXISTING, ...JSON.parse(init.body!) };
    return existing;
  });
}

const posts = () => apiClient.mock.calls.filter(([, init]) => init?.method === 'POST');
const lastPost = () => JSON.parse(posts().at(-1)![1].body);

beforeEach(() => apiClient.mockReset());

const LABELS = {
  es: { fixed: /Monto fijo|Importe fijo/, save: /Guardar/, type: /Tipo/, pct: /^Porcentaje/ },
  en: { fixed: /Fixed amount/, save: /Save/, type: /Type/, pct: /^Percentage/ },
};

async function open(locale: TestLocale, existing: unknown = EXISTING) {
  serve(existing);
  const user = userEvent.setup({ delay: null });
  renderLocale(<CommissionConfig contractId="c-1" />, locale);
  const fixed = await screen.findByLabelText(LABELS[locale].fixed);
  return { user, fixed };
}

describe('CP-2940 comisión del contrato: importes según el idioma', () => {
  it('es: «1.500» en el monto fijo viaja como 1500 (sin pasar por coma flotante)', async () => {
    const { user, fixed } = await open('es');
    await user.clear(fixed);
    await user.type(fixed, '1.500');
    await user.click(screen.getByRole('button', { name: LABELS.es.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(lastPost().fixedAmount).toBe('1500.00');
  });

  it('es: «1.234,56» y el porcentaje «7,5»', async () => {
    const { user, fixed } = await open('es');
    await user.clear(fixed);
    await user.type(fixed, '1.234,56');
    const pct = screen.getByLabelText(LABELS.es.pct);
    await user.clear(pct);
    await user.type(pct, '7,5');
    await user.click(screen.getByRole('button', { name: LABELS.es.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(lastPost()).toMatchObject({ fixedAmount: '1234.56', percentage: '7.5' });
  });

  it('es: «65.5» en el porcentaje es ambiguo: se explica y no se envía', async () => {
    const { user } = await open('es');
    const pct = screen.getByLabelText(LABELS.es.pct);
    await user.clear(pct);
    await user.type(pct, '65.5');
    await user.click(screen.getByRole('button', { name: LABELS.es.save }));
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(0);
  });

  it('en: «1,500» viaja como 1500 y «65.5» como 65.5', async () => {
    const { user, fixed } = await open('en');
    await user.clear(fixed);
    await user.type(fixed, '1,500');
    const pct = screen.getByLabelText(LABELS.en.pct);
    await user.clear(pct);
    await user.type(pct, '65.5');
    await user.click(screen.getByRole('button', { name: LABELS.en.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(lastPost()).toMatchObject({ fixedAmount: '1500.00', percentage: '65.5' });
  });

  it('ida y vuelta: lo guardado se muestra en el idioma y guardar sin tocar no lo cambia', async () => {
    const { user, fixed } = await open('es');
    expect(fixed).toHaveValue('15000');
    expect(screen.getByLabelText(LABELS.es.pct)).toHaveValue('7,5');
    await user.click(screen.getByRole('button', { name: LABELS.es.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(lastPost()).toMatchObject({ fixedAmount: '15000.00', percentage: '7.5', repairMgmtFeePct: '10' });
  });
});
