// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AMBIGUOUS, AMOUNT_CASES, renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Liquidaciones' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { ChargeQuickAdd } from './charge-quick-add';

const CONTRACT_ID = '11111111-1111-4111-8111-111111111111';
const WORDS = {
  es: { amount: 'Importe', description: 'Descripción', save: 'Guardar' },
  en: { amount: 'Amount', description: 'Description', save: 'Save' },
} as const;

const posts = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');
const sentBody = () => JSON.parse((posts()[0][1] as { body: string }).body);

beforeEach(() => {
  auth.role = 'Liquidaciones';
  apiClient.mockReset();
  apiClient.mockImplementation(async (_path: string, init?: { method?: string }) => (init?.method === 'POST' ? { items: [{ requiresUpfront: false }] } : { items: [] }));
});

async function fill(locale: TestLocale, text: string) {
  const user = userEvent.setup({ delay: null });
  renderLocale(<ChargeQuickAdd contractId={CONTRACT_ID} onClose={() => {}} onSaved={() => {}} />, locale);
  const w = WORDS[locale];
  await user.type(screen.getByLabelText(w.description), 'Techo');
  await user.type(screen.getByLabelText(w.amount), text);
  await user.click(screen.getByRole('button', { name: w.save }));
  return user;
}

describe('CP-3155 alta rápida de un cargo: el importe se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      await fill(locale, typed);
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(sentBody().amount).toBe(sent);
    });
  }

  it('es: «65.5» es ambiguo y no se envía', async () => {
    await fill('es', AMBIGUOUS.es);
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50 y «65,5» no se envía', async () => {
    await fill('en', '65.5');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    await fill('en', AMBIGUOUS.en);
    expect((await screen.findAllByText(/Use a dot for decimals and a comma for thousands/)).length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(0);
  });

  it('un crédito negativo sigue pidiendo motivo: «-1.500,50» es una nota de crédito al inquilino y viaja con su motivo', async () => {
    auth.role = 'Admin';
    const user = await fill('es', '-1.500,50');
    await user.type(await screen.findByLabelText(/Motivo del crédito/), 'Nota de crédito por un mes sin agua');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts().length).toBeGreaterThan(1));
    expect(JSON.parse((posts().at(-1)![1] as { body: string }).body)).toMatchObject({ amount: '-1500.50', creditReason: 'Nota de crédito por un mes sin agua' });
  });

  it('cero no es un importe y no se envía', async () => {
    await fill('es', '0,00');
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(posts()).toHaveLength(0);
  });

  it('el símbolo de la moneda del cargo se acepta y el de otra moneda se rechaza', async () => {
    await fill('es', 'US$ 1.500,00');
    expect((await screen.findAllByText(/símbolo de otra moneda/)).length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(0);
  });

  it('«$ 1.500,00» en un cargo en pesos viaja como 1500.00', async () => {
    await fill('es', '$ 1.500,00');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('1500.00');
  });
});
