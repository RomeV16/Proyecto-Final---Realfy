// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AMBIGUOUS, AMOUNT_CASES, renderLocale, two, type TestLocale } from '@/components/ui/amount-test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { MovementForm } from './movement-form';

const CAJA = '11111111-1111-4111-8111-111111111111';
const ACCOUNTS = [
  { id: CAJA, kind: 'Caja', name: 'Caja ARS', currency: 'ARS', ownerPersonId: null, isActive: true, owner: null, balance: '0.00' },
];

const posts = () => apiClient.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'POST');

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockResolvedValue({ items: [], total: 0 });
});

async function typeAndSave(locale: TestLocale, text: string) {
  const user = userEvent.setup({ delay: null });
  renderLocale(<MovementForm accounts={ACCOUNTS as never} onClose={() => {}} onSaved={() => {}} />, locale);
  await user.type(screen.getByLabelText(/^(Importe|Amount)/), text);
  await user.click(screen.getByRole('button', { name: locale === 'es' ? 'Guardar' : 'Save' }));
  return user;
}

describe('CP-2930 movimiento de caja: el importe se lee según el idioma', () => {
  for (const locale of ['es', 'en'] as const) {
    it.each(AMOUNT_CASES[locale])(`${locale}: «$typed» viaja como $sent`, async ({ typed, sent }) => {
      await typeAndSave(locale, typed);
      await waitFor(() => expect(posts()).toHaveLength(1));
      const body = JSON.parse((posts()[0][1] as { body: string }).body);
      expect(two(body.amount)).toBe(sent);
    });
  }

  it('es: «65.5» es ambiguo, se explica con un ejemplo y no se envía', async () => {
    await typeAndSave('es', AMBIGUOUS.es);
    expect(await screen.findByText(/Usá coma para los decimales y punto para los miles/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('en: «65.5» se envía como 65.50', async () => {
    await typeAndSave('en', '65.5');
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(two(JSON.parse((posts()[0][1] as { body: string }).body).amount)).toBe('65.50');
  });

  it('en: «65,5» es ambiguo y no se envía', async () => {
    await typeAndSave('en', AMBIGUOUS.en);
    expect(await screen.findByText(/Use a dot for decimals and a comma for thousands/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('avisa al salir del campo, sin esperar al envío', async () => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<MovementForm accounts={ACCOUNTS as never} onClose={() => {}} onSaved={() => {}} />, 'es');
    await user.type(screen.getByLabelText(/^Importe/), '65.5');
    await user.tab();
    expect(await screen.findByText(/Usá coma para los decimales y punto para los miles/)).toBeInTheDocument();
  });

  it('CP-3048 — en una cuenta en pesos, pegar «US$ 1.500,00» muestra el error y no envía; «$ 1.500,00» sí', async () => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<MovementForm accounts={ACCOUNTS as never} onClose={() => {}} onSaved={() => {}} />, 'es');
    await user.type(screen.getByLabelText(/^Importe/), 'US$ 1.500,00');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect((await screen.findAllByText(/símbolo de otra moneda/)).length).toBeGreaterThan(0);
    expect(posts()).toHaveLength(0);
    await user.clear(screen.getByLabelText(/^Importe/));
    await user.type(screen.getByLabelText(/^Importe/), '$ 1.500,00');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse((posts()[0][1] as { body: string }).body).amount).toBe('1500.00');
  });
});
