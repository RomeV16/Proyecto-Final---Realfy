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
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Gerente' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Gerente' } }),
}));

import { RentDifferences, type RentDifferenceReview } from './rent-differences';

const LEGACY: RentDifferenceReview = {
  period: '2026-12',
  liquidacionId: 'liq-dec',
  emitted: '100000.00',
  provisionalRent: '104550',
  officialRent: '105060',
  generatedThen: '100000.00',
  expectedNow: '105060.00',
  lateAdjustments: [{ id: 'adj-prov', adjustmentDate: '2026-12-01T00:00:00.000Z', newAmount: '104550' }],
  alreadyCollected: [{ kind: 'charge', id: 'pc-1', liquidacionId: null, documentPeriod: null, amount: '4550.00', status: 'Imputado', description: 'diferencia' }],
  possible: [],
  collectedBefore: '4550.00',
  suggested: '1510.50',
  coveredByOld: false,
};
/** Un mes sin nada del mecanismo anterior: el diálogo trae la sugerencia. */
const CLEAN: RentDifferenceReview = { ...LEGACY, period: '2027-01', lateAdjustments: [], alreadyCollected: [], collectedBefore: '0.00', generatedThen: '104550.00' };

const WORDS = {
  es: { open: 'Convertir en un cargo', amount: /^Importe/, reason: 'Motivo', submit: 'Crear el cargo' },
  en: { open: 'Turn into a charge', amount: /^Amount/, reason: 'Reason', submit: 'Create the charge' },
} as const;

const charges = () => apiClient.mock.calls.filter(([path]) => String(path).endsWith('/charge'));
const sentBody = () => JSON.parse((charges()[0][1] as { body: string }).body);

beforeEach(() => {
  apiClient.mockReset();
});

async function openDialog(locale: TestLocale, review: RentDifferenceReview, currency = 'ARS') {
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (path === '/contracts/c-1/adjustments?pendingTrueUp=true') return [];
    if (path === '/liquidaciones/rent-differences/review?contractId=c-1') return [review];
    if (init?.method === 'POST') return [];
    throw new Error(`inesperado: ${path}`);
  });
  const user = userEvent.setup({ delay: null });
  renderLocale(<RentDifferences contractId="c-1" currency={currency} />, locale);
  await user.click(await screen.findByRole('button', { name: WORDS[locale].open }));
  return user;
}

async function writeAndSubmit(locale: TestLocale, text: string, currency = 'ARS') {
  const user = await openDialog(locale, LEGACY, currency);
  const w = WORDS[locale];
  await user.type(screen.getByLabelText(w.reason), 'Revisado con la inmobiliaria');
  await user.type(screen.getByLabelText(w.amount), text);
  const submit = screen.getByRole('button', { name: w.submit });
  if (!(submit as HTMLButtonElement).disabled) await user.click(submit);
  return submit as HTMLButtonElement;
}

describe('CP-3157 convertir una diferencia de alquiler en cargo: el importe se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      await writeAndSubmit(locale, typed);
      await waitFor(() => expect(charges()).toHaveLength(1));
      expect(sentBody().amount).toBe(sent);
    });
  }

  it('es: «65.5» es ambiguo: el botón queda inhabilitado y no se envía', async () => {
    const submit = await writeAndSubmit('es', AMBIGUOUS.es);
    expect(submit).toBeDisabled();
    expect(charges()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50 y «65,5» no se envía', async () => {
    await writeAndSubmit('en', '65.5');
    await waitFor(() => expect(charges()).toHaveLength(1));
    expect(sentBody().amount).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    const submit = await writeAndSubmit('en', AMBIGUOUS.en);
    expect(submit).toBeDisabled();
    expect(charges()).toHaveLength(0);
  });

  it('un crédito (negativo) y un importe con el símbolo de su moneda se aceptan; el de otra moneda no', async () => {
    await writeAndSubmit('es', '-$ 300,00');
    await waitFor(() => expect(charges()).toHaveLength(1));
    expect(sentBody().amount).toBe('-300.00');
  });

  it('el símbolo de otra moneda se rechaza y no se envía', async () => {
    const submit = await writeAndSubmit('es', 'US$ 300,00');
    expect(submit).toBeDisabled();
    expect(charges()).toHaveLength(0);
  });

  it('cero no es un importe', async () => {
    const submit = await writeAndSubmit('es', '0,00');
    expect(submit).toBeDisabled();
    expect(charges()).toHaveLength(0);
  });
});

describe('CP-3158 la diferencia sugerida se precarga como se escribe y vuelve igual', () => {
  it.each([
    { locale: 'es' as const, shown: '1510,5' },
    { locale: 'en' as const, shown: '1510.5' },
  ])('$locale: la sugerencia aparece como «$shown» y, sin tocarla, se envía 1510.50', async ({ locale, shown }) => {
    const user = await openDialog(locale, CLEAN);
    const w = WORDS[locale];
    expect(screen.getByLabelText(w.amount)).toHaveValue(shown);
    await user.type(screen.getByLabelText(w.reason), 'Revisado');
    await user.click(screen.getByRole('button', { name: w.submit }));
    await waitFor(() => expect(charges()).toHaveLength(1));
    expect(sentBody()).toEqual({ contractId: 'c-1', period: '2027-01', reason: 'Revisado', amount: '1510.50' });
  });

  it('si hay algo «probablemente ya cobrado» el diálogo viene sin importe y sigue vacío', async () => {
    await openDialog('es', LEGACY);
    expect(screen.getByLabelText(WORDS.es.amount)).toHaveValue('');
  });
});
