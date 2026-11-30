// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AMBIGUOUS, AMOUNT_CASES, renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { PaymentForm } from './payment-form';

const posts = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');
const sentBody = () => JSON.parse((posts()[0][1] as { body: string }).body);

const WORDS = {
  es: { amount: /^Monto/, method: /^Método/, submit: 'Registrar pago' },
  en: { amount: /^Amount/, method: /^Payment method/, submit: 'Record payment' },
} as const;

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return {};
    if (path === '/financial-accounts') return { items: [], totals: [], custodyInAgencyBalance: false };
    throw new Error(`inesperado: ${path}`);
  });
});

async function fill(locale: TestLocale, text: string, remaining: string | number = '250000.30', currency = 'ARS') {
  const user = userEvent.setup({ delay: null });
  renderLocale(<PaymentForm liquidacionId="l-1" remainingBalance={remaining} currency={currency} onSuccess={() => {}} onClose={() => {}} />, locale);
  const w = WORDS[locale];
  if (text !== null) {
    await user.clear(screen.getByLabelText(w.amount));
    await user.type(screen.getByLabelText(w.amount), text);
  }
  await user.selectOptions(screen.getByLabelText(w.method), 'Efectivo');
  await user.click(screen.getByRole('button', { name: w.submit }));
  return user;
}

describe('CP-3150 registrar cobro: el monto se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      await fill(locale, typed);
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(sentBody().amount).toBe(sent);
    });
  }

  it('es: «65.5» es ambiguo, se explica y no se envía', async () => {
    await fill('es', AMBIGUOUS.es);
    expect(await screen.findByText(/Usá coma para los decimales y punto para los miles/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50', async () => {
    await fill('en', '65.5');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    await fill('en', AMBIGUOUS.en);
    expect(await screen.findByText(/Use a dot for decimals and a comma for thousands/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('un solo aviso: el del envío marca el campo y el propio no se repite', async () => {
    await fill('es', AMBIGUOUS.es);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
  });
});

describe('CP-3151 registrar cobro: ida y vuelta del saldo propuesto', () => {
  it.each([
    { locale: 'es' as const, shown: '150000,2' },
    { locale: 'en' as const, shown: '150000.2' },
  ])('$locale: el saldo de la API se muestra como se escribe y, sin tocarlo, se envía igual', async ({ locale, shown }) => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<PaymentForm liquidacionId="l-1" remainingBalance="150000.20" currency="ARS" onSuccess={() => {}} onClose={() => {}} />, locale);
    const w = WORDS[locale];
    expect(screen.getByLabelText(w.amount)).toHaveValue(shown);
    await user.selectOptions(screen.getByLabelText(w.method), 'Efectivo');
    await user.click(screen.getByRole('button', { name: w.submit }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('150000.20');
  });
});

describe('CP-3152 registrar cobro: el símbolo es el de la moneda de la liquidación', () => {
  it('es, en pesos: «$ 1.500,00» se acepta y «US$ 1.500,00» se rechaza sin enviar', async () => {
    await fill('es', 'US$ 1.500,00');
    expect(await screen.findByText(/símbolo de otra moneda/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('es, en pesos: «$ 1.500,00» viaja como 1500.00', async () => {
    await fill('es', '$ 1.500,00');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('1500.00');
  });

  it('es, en dólares: «US$ 1.500,00» se acepta y «$ 1.500,00» se rechaza', async () => {
    await fill('es', 'US$ 1.500,00', '250000.30', 'USD');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sentBody().amount).toBe('1500.00');
  });

  it('es, en dólares: «$ 1.500,00» se rechaza', async () => {
    await fill('es', '$ 1.500,00', '250000.30', 'USD');
    expect(await screen.findByText(/símbolo de otra moneda/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('en, en pesos: «US$1,500.00» se rechaza (en inglés la moneda no cambia: los pesos siguen siendo «$»)', async () => {
    await fill('en', 'US$1,500.00');
    expect(await screen.findByText(/symbol of another currency/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });
});
