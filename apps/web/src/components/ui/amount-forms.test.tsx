// @vitest-environment jsdom
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IndexType } from '@realfy/shared';
import { AMBIGUOUS, renderLocale, type TestLocale } from './amount-test-utils';

const { apiClient, toast } = vi.hoisted(() => ({ apiClient: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast }));

import { AmountInput } from './amount-input';
import { FieldsDialog } from './fields-dialog';
import { CaseActionDialog } from '@/components/collections/case-action-dialog';
import { IndexValueDialog } from '@/components/index-data/index-value-dialog';
import { MONEY_POSITIVE } from '@/lib/amount-input';

const SEPARATOR_MESSAGE: Record<TestLocale, RegExp> = {
  es: /Usá coma para los decimales y punto para los miles/,
  en: /Use a dot for decimals and a comma for thousands/,
};
const ONE_THOUSAND_FIVE_HUNDRED: Record<TestLocale, string> = { es: '1.500', en: '1,500' };
const THOUSANDS_AND_CENTS: Record<TestLocale, string> = { es: '1.234,56', en: '1,234.56' };
const CENTS: Record<TestLocale, string> = { es: '65,5', en: '65.5' };

beforeEach(() => {
  apiClient.mockReset();
  apiClient.mockResolvedValue({});
  toast.success.mockReset();
});

describe('CP-2961 AmountInput: valida al salir del campo, con un ejemplo en el idioma', () => {
  function Harness({ initial = '' }: { initial?: string }) {
    const [value, setValue] = useState(initial);
    return <AmountInput aria-label="Importe" spec={MONEY_POSITIVE} value={value} onChange={setValue} />;
  }

  it.each(['es', 'en'] as const)('%s: no avisa mientras escribe y avisa al salir si es ambiguo', async (locale) => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<Harness />, locale);
    await user.type(screen.getByLabelText('Importe'), AMBIGUOUS[locale]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.tab();
    expect(await screen.findByText(SEPARATOR_MESSAGE[locale])).toBeInTheDocument();
    expect(screen.getByLabelText('Importe')).toHaveAttribute('aria-invalid', 'true');
  });

  it.each(['es', 'en'] as const)('%s: un importe bien escrito no avisa', async (locale) => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<Harness />, locale);
    await user.type(screen.getByLabelText('Importe'), THOUSANDS_AND_CENTS[locale]);
    await user.tab();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sin texto no avisa (lo obligatorio lo marca el formulario)', async () => {
    const user = userEvent.setup({ delay: null });
    renderLocale(<Harness />, 'es');
    await user.click(screen.getByLabelText('Importe'));
    await user.tab();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('CP-2962 diálogo de campos (ventas, servicios, boletas): el importe y el porcentaje se leen según el idioma', () => {
  function open(locale: TestLocale, initial: Record<string, string> = {}) {
    const request = vi.fn().mockResolvedValue({});
    renderLocale(
      <FieldsDialog
        title="Título"
        fields={[
          { name: 'amount', label: 'Importe', kind: 'amount', required: true },
          { name: 'pct', label: 'Porcentaje', kind: 'amount', spec: { maxDecimals: 2, maxIntegerDigits: 3 } },
          { name: 'qty', label: 'Cantidad', kind: 'number' },
        ]}
        initial={initial}
        submitLabel="Enviar"
        successMessage="Hecho"
        errorFallback="Falló"
        request={request}
        onClose={() => {}}
        onDone={() => {}}
      />,
      locale,
    );
    return request;
  }

  it.each(['es', 'en'] as const)('%s: «1.500» / «1,500» llega a la API como 1500.00', async (locale) => {
    const user = userEvent.setup({ delay: null });
    const request = open(locale);
    await user.type(screen.getByLabelText(/Importe/), ONE_THOUSAND_FIVE_HUNDRED[locale]);
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0][0]).toMatchObject({ amount: '1500.00' });
  });

  it.each(['es', 'en'] as const)('%s: «1.234,56» / «1,234.56» llega como 1234.56 y el porcentaje con punto', async (locale) => {
    const user = userEvent.setup({ delay: null });
    const request = open(locale);
    await user.type(screen.getByLabelText(/Importe/), THOUSANDS_AND_CENTS[locale]);
    await user.type(screen.getByLabelText(/Porcentaje/), CENTS[locale]);
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0][0]).toMatchObject({ amount: '1234.56', pct: '65.5' });
  });

  it.each(['es', 'en'] as const)('%s: el valor ambiguo se rechaza con su motivo y no se envía', async (locale) => {
    const user = userEvent.setup({ delay: null });
    const request = open(locale);
    await user.type(screen.getByLabelText(/Importe/), AMBIGUOUS[locale]);
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findAllByText(SEPARATOR_MESSAGE[locale])).length).toBeGreaterThan(0);
    expect(request).not.toHaveBeenCalled();
  });

  it('un entero no admite decimales', async () => {
    const user = userEvent.setup({ delay: null });
    const request = open('es');
    await user.type(screen.getByLabelText(/Importe/), '10');
    await user.type(screen.getByLabelText(/Cantidad/), '2,5');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Tiene que ser un número entero, sin decimales.')).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['es', '1500,5'],
    ['en', '1500.5'],
  ] as const)('%s: lo guardado se muestra en el idioma y guardar sin tocar no lo cambia', async (locale, shown) => {
    const user = userEvent.setup({ delay: null });
    const request = open(locale, { amount: '1500.50', pct: '12.5' });
    expect(screen.getByLabelText(/Importe/)).toHaveValue(shown);
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0][0]).toMatchObject({ amount: '1500.50', pct: '12.5' });
  });
});

describe('CP-2963 acción del caso de cobranza: el importe pactado se lee según el idioma', () => {
  function open(locale: TestLocale) {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderLocale(
      <CaseActionDialog
        title="Acuerdo"
        submitLabel="Guardar acuerdo"
        fields={[{ name: 'amount', label: 'Importe pactado', kind: 'amount' }]}
        onSubmit={onSubmit}
        onClose={() => {}}
      />,
      locale,
    );
    return onSubmit;
  }

  it.each([
    ['es', '1.500', '1500.00'],
    ['es', '1.234,56', '1234.56'],
    ['en', '1,500', '1500.00'],
    ['en', '1,234.56', '1234.56'],
  ] as const)('%s: «%s» se manda como %s', async (locale, typed, sent) => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = open(locale);
    await user.type(screen.getByLabelText(/Importe pactado/), typed);
    await user.click(screen.getByRole('button', { name: 'Guardar acuerdo' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ amount: sent }));
  });

  it('es: «65.5» se rechaza y no se manda', async () => {
    const user = userEvent.setup({ delay: null });
    const onSubmit = open('es');
    await user.type(screen.getByLabelText(/Importe pactado/), '65.5');
    await user.click(screen.getByRole('button', { name: 'Guardar acuerdo' }));
    expect((await screen.findAllByText(SEPARATOR_MESSAGE.es)).length).toBeGreaterThan(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('CP-2964 valor de un índice: se lee según el idioma', () => {
  function open(locale: TestLocale, value = '') {
    renderLocale(
      <IndexValueDialog draft={{ indexType: IndexType.IPC, period: '2026-09', value, editing: false }} onClose={() => {}} onSaved={() => {}} />,
      locale,
    );
  }
  const bodyOfPost = () => JSON.parse((apiClient.mock.calls.find(([, init]) => init?.method === 'POST')![1] as { body: string }).body);

  it.each(['es', 'en'] as const)('%s: guarda 1.9 y acepta el %% al final', async (locale) => {
    const user = userEvent.setup({ delay: null });
    open(locale);
    await user.type(screen.getByLabelText(locale === 'es' ? 'Variación mensual (%)' : 'Monthly change (%)'), locale === 'es' ? '1,9%' : '1.9%');
    await user.click(screen.getByRole('button', { name: locale === 'es' ? 'Guardar' : 'Save' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(bodyOfPost()).toMatchObject({ value: '1.9' });
  });

  it('es: «1.9» es ambiguo y no se guarda; el valor guardado se muestra con coma', async () => {
    const user = userEvent.setup({ delay: null });
    open('es', '1.9');
    expect(screen.getByLabelText('Variación mensual (%)')).toHaveValue('1,9');
    const input = screen.getByLabelText('Variación mensual (%)');
    await user.clear(input);
    await user.type(input, '1.9');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(SEPARATOR_MESSAGE.es)).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });
});
