// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AMBIGUOUS, AMOUNT_CASES, renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Liquidaciones', firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Liquidaciones', firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones/l-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));

import { LiquidacionDetail } from './liquidacion-detail';

const WORDS = {
  es: { add: 'Agregar concepto', edit: 'Editar', save: 'Guardar', amount: /^Importe/, description: 'Descripción', type: 'Tipo de concepto' },
  en: { add: 'Add line item', edit: 'Edit', save: 'Save', amount: /^Amount/, description: 'Description', type: 'Line item type' },
} as const;

function liquidacion(currency = 'ARS') {
  return {
    id: 'l-1',
    status: 'Borrador',
    period: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-10T12:00:00.000Z',
    total: '116000.5',
    currency,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-02T12:00:00.000Z',
    contract: { id: 'c-1', property: { id: 'p-1', title: 'Depto de prueba' } },
    lineItems: [
      { id: 'li-1', type: 'Alquiler', description: 'Alquiler de noviembre', amount: '100000' },
      { id: 'li-2', type: 'Extra', description: 'Expensas', amount: '16000.5' },
    ],
    payments: [],
  };
}

const writes = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method);
const bodyOf = (index: number) => JSON.parse((writes()[index][1] as { body: string }).body);

async function mount(locale: TestLocale, currency = 'ARS') {
  apiClient.mockReset();
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) return Promise.resolve({});
    if (path === '/liquidaciones/l-1') return Promise.resolve(liquidacion(currency));
    if (path === '/financial-accounts') return Promise.resolve({ items: [] });
    return Promise.resolve({});
  });
  renderLocale(<LiquidacionDetail liquidacionId="l-1" />, locale);
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup({ delay: null });
}

async function addItem(locale: TestLocale, text: string, currency = 'ARS') {
  const user = await mount(locale, currency);
  const w = WORDS[locale];
  await user.click(screen.getByRole('button', { name: w.add }));
  const dialog = await screen.findByRole('dialog');
  await user.selectOptions(within(dialog).getByLabelText(w.type), 'Extra');
  await user.type(within(dialog).getByLabelText(w.description), 'Cochera');
  await user.type(within(dialog).getByLabelText(w.amount), text);
  await user.click(within(dialog).getByRole('button', { name: w.save }));
  return dialog;
}

beforeEach(() => apiClient.mockReset());

describe('CP-3153 renglón manual de la liquidación: el importe se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      await addItem(locale, typed);
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(bodyOf(0)).toEqual({ type: 'Extra', description: 'Cochera', amount: sent });
    });
  }

  it('es: «65.5» es ambiguo y no se envía; el aviso es uno solo', async () => {
    const dialog = await addItem('es', AMBIGUOUS.es);
    expect(await within(dialog).findByText(/Usá coma para los decimales y punto para los miles/)).toBeInTheDocument();
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
    expect(writes()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50 y «65,5» no se envía', async () => {
    await addItem('en', '65.5');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(bodyOf(0).amount).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    await addItem('en', AMBIGUOUS.en);
    expect(await screen.findByText(/Use a dot for decimals and a comma for thousands/)).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it.each(['es', 'en'] as const)('%s: un importe con símbolo de otra moneda se rechaza y no se envía', async (locale) => {
    const dialog = await addItem(locale, locale === 'es' ? 'US$ 1.500,00' : 'US$1,500.00');
    expect((await within(dialog).findAllByText(/(símbolo de otra moneda|symbol of another currency)/)).length).toBeGreaterThan(0);
    expect(writes()).toHaveLength(0);
  });

  it('el símbolo de la moneda de la liquidación se acepta (pesos en español: «$ 1.500,00»)', async () => {
    await addItem('es', '$ 1.500,00');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(bodyOf(0).amount).toBe('1500.00');
  });
});

describe('CP-3154 renglón manual: ida y vuelta de un valor guardado', () => {
  it.each([
    { locale: 'es' as const, shown: '16000,5' },
    { locale: 'en' as const, shown: '16000.5' },
  ])('$locale: se edita como se escribe y, guardado sin tocar, no cambia el valor', async ({ locale, shown }) => {
    const user = await mount(locale);
    const w = WORDS[locale];
    await user.click(screen.getAllByRole('button', { name: w.edit })[1]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(w.amount)).toHaveValue(shown);
    await user.click(within(dialog).getByRole('button', { name: w.save }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/line-items/li-2', expect.objectContaining({ method: 'PATCH' }));
    expect(bodyOf(0)).toEqual({ type: 'Extra', description: 'Expensas', amount: '16000.50' });
  });
});
