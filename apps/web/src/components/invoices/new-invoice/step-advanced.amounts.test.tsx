// @vitest-environment jsdom
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';
import { StepAdvanced } from './step-advanced';
import { tributosTotal, type AdvancedStepData } from './invoice-wizard-state';

const START: AdvancedStepData = {
  periodoDesde: '',
  periodoHasta: '',
  fchServDesde: '2026-11-01',
  fchServHasta: '2026-11-30',
  fchVtoPago: '2026-11-30',
  tributos: [{ id: '99', desc: 'IIBB', baseImp: '', alic: '3', importe: '' }],
  opcionales: [],
  cbtesAsoc: [],
};

let latest: AdvancedStepData = START;

function Harness() {
  const [value, setValue] = useState(START);
  latest = value;
  return (
    <StepAdvanced
      value={value}
      onChange={(v) => {
        latest = v;
        setValue(v);
      }}
      onBack={() => {}}
      onPreview={() => {}}
      concepto={2}
      cbteFch="2026-11-15"
      requiresAssoc={false}
    />
  );
}

async function typeTributo(locale: TestLocale, text: string) {
  const user = userEvent.setup({ delay: null });
  renderLocale(<Harness />, locale);
  const field = locale === 'es' ? 'Importe' : 'Amount';
  await user.type(document.getElementById('trib-imp-0') as HTMLElement, text);
  await user.tab();
  return field;
}

const preview = (locale: TestLocale) => screen.getByRole('button', { name: locale === 'es' ? /Previsualizar/ : /Preview/ });

describe('CP-3047 tributos de la factura: el importe se lee según el idioma', () => {
  it('es: «1.500,50» es válido y suma 1500.50 al total de tributos', async () => {
    await typeTributo('es', '1.500,50');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tributosTotal(latest.tributos, 'es')).toBe('1500.50');
  });

  it('en: «1,500.50» es válido y suma 1500.50', async () => {
    await typeTributo('en', '1,500.50');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tributosTotal(latest.tributos, 'en')).toBe('1500.50');
  });

  it('es: «65.5» es ambiguo, se explica y no deja pasar a la vista previa; no suma', async () => {
    await typeTributo('es', '65.5');
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(preview('es')).toBeDisabled();
    expect(tributosTotal(latest.tributos, 'es')).toBe('0.00');
  });
});
