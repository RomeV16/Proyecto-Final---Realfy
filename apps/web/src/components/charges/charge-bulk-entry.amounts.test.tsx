// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AMBIGUOUS, AMOUNT_CASES, renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { ChargeBulkEntry } from './charge-bulk-entry';

const CONTRACT_ID = '11111111-1111-4111-8111-111111111111';
const CONTRACTS = [{ id: CONTRACT_ID, propertyId: '22222222-2222-4222-8222-222222222222', label: 'Depto Sintético' }];

const WORDS = {
  es: { grid: 'Cargos a cargar', description: 'Descripción', amount: 'Importe', contract: 'Contrato', save: 'Guardar 1 cargo', add: 'Agregar fila' },
  en: { grid: 'Charges to load', description: 'Description', amount: 'Amount', contract: 'Contract', save: 'Save 1 charge', add: 'Add row' },
} as const;

const posts = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');
const rowsSent = () => JSON.parse((posts()[0][1] as { body: string }).body).rows as Record<string, unknown>[];

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockResolvedValue({ created: 1, failed: 0, results: [{ index: 0, status: 'created' }] });
});

async function open(locale: TestLocale) {
  const user = userEvent.setup({ delay: null });
  renderLocale(<ChargeBulkEntry contracts={CONTRACTS} onSaved={() => {}} />, locale);
  await screen.findByRole('grid', { name: WORDS[locale].grid });
  await user.click(screen.getByRole('button', { name: WORDS[locale].add }));
  return user;
}

async function typeRow(locale: TestLocale, amount: string) {
  const user = await open(locale);
  const w = WORDS[locale];
  await user.selectOptions(screen.getByLabelText(`${w.contract} 1`), CONTRACT_ID);
  await user.type(screen.getByLabelText(`${w.description} 1`), 'Canilla');
  await user.type(screen.getByLabelText(`${w.amount} 1`), amount);
  return user;
}

describe('CP-3156 carga masiva de cargos: el importe de cada fila se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      const user = await typeRow(locale, typed);
      await user.click(screen.getByRole('button', { name: WORDS[locale].save }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(rowsSent()[0].amount).toBe(sent);
    });
  }

  it('es: «65.5» es ambiguo, la celda lo explica y no se envía nada', async () => {
    const user = await typeRow('es', AMBIGUOUS.es);
    await user.click(screen.getByRole('button', { name: WORDS.es.save }));
    expect(screen.getByLabelText('Importe 1')).toHaveAccessibleDescription(/Usá coma para los decimales y punto para los miles/);
    expect(posts()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50', async () => {
    const user = await typeRow('en', '65.5');
    await user.click(screen.getByRole('button', { name: WORDS.en.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(rowsSent()[0].amount).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    const user = await typeRow('en', AMBIGUOUS.en);
    await user.click(screen.getByRole('button', { name: WORDS.en.save }));
    expect(screen.getByLabelText('Amount 1')).toHaveAccessibleDescription(/Use a dot for decimals and a comma for thousands/);
    expect(posts()).toHaveLength(0);
  });

  it('un importe negativo se acepta (los créditos los valida la API según el rol) y el cero se rechaza', async () => {
    const user = await typeRow('es', '-3.000,50');
    await user.click(screen.getByRole('button', { name: WORDS.es.save }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(rowsSent()[0].amount).toBe('-3000.50');
  });

  it('cero no es un importe: la celda lo marca y no se envía', async () => {
    const user = await typeRow('es', '0,00');
    await user.click(screen.getByRole('button', { name: WORDS.es.save }));
    expect(screen.getByLabelText('Importe 1')).toHaveAccessibleDescription(/distinto de cero/);
    expect(posts()).toHaveLength(0);
  });

  it('pegar desde una planilla: «1.500,00» en español y «1,500.00» en inglés son 1500.00', async () => {
    for (const [locale, pasted] of [['es', 'Canilla\t1.500,00'], ['en', 'Faucet\t1,500.00']] as const) {
      apiClient.mockClear();
      const user = await open(locale);
      const w = WORDS[locale];
      await user.click(screen.getByLabelText(`${w.description} 1`));
      await user.paste(pasted);
      await user.selectOptions(screen.getByLabelText(`${w.contract} 1`), CONTRACT_ID);
      await user.click(screen.getByRole('button', { name: w.save }));
      await waitFor(() => expect(posts()).toHaveLength(1));
      expect(rowsSent()[0].amount).toBe('1500.00');
      cleanup();
    }
  });

  it('pegar un importe con el punto ambiguo no lo reinterpreta: la celda lo marca', async () => {
    const user = await open('es');
    await user.click(screen.getByLabelText('Descripción 1'));
    await user.paste('Canilla\t65.5');
    expect(screen.getByLabelText('Importe 1')).toHaveAccessibleDescription(/Usá coma para los decimales/);
  });
});
