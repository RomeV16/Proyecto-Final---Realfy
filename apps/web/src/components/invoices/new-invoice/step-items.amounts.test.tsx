// @vitest-environment jsdom
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderLocale, type TestLocale } from '@/components/ui/amount-test-utils';
import { StepItems } from './step-items';
import type { ItemsStepData } from './invoice-wizard-state';

const nb = (s: string | null) => (s ?? '').replaceAll('\u00a0', ' ');

function Harness({ initial }: { initial: ItemsStepData }) {
  const [value, setValue] = useState(initial);
  return (
    <StepItems value={value} onChange={setValue} onNext={() => {}} onBack={() => {}} alicuotaOptions={[]} letra="B" />
  );
}

const START: ItemsStepData = {
  items: [{ descripcion: 'Honorarios', cantidad: '2', precioUnitario: '', alicuotaIvaId: 3 }],
  monId: 'PES',
  monCotiz: '1',
};

async function typePrice(locale: TestLocale, text: string) {
  const user = userEvent.setup({ delay: null });
  renderLocale(<Harness initial={START} />, locale);
  await user.type(screen.getByLabelText(locale === 'es' ? 'Precio unitario' : 'Unit price'), text);
  await user.tab();
  return user;
}

const next = (locale: TestLocale) => screen.getByRole('button', { name: locale === 'es' ? /Siguiente/ : /Next/ });

describe('CP-2950 factura: el precio unitario se lee según el idioma', () => {
  it('es: «1.500,00» son mil quinientos (2 x 1.500 = 3.000,00)', async () => {
    await typePrice('es', '1.500,00');
    expect(nb(document.body.textContent)).toContain('Subtotal: $ 3.000,00');
    expect(next('es')).toBeEnabled();
  });

  it('es: «1.500» en el precio es ambiguo (¿1,5 o 1500?) y no deja seguir', async () => {
    await typePrice('es', '1.500');
    expect((await screen.findAllByText(/Es ambiguo/)).length).toBeGreaterThan(0);
    expect(next('es')).toBeDisabled();
  });

  it('es: «1.234,56»', async () => {
    await typePrice('es', '1.234,56');
    expect(nb(document.body.textContent)).toContain('Subtotal: $ 2.469,12');
  });

  it('es: «65.5» es ambiguo, se explica y no deja seguir', async () => {
    await typePrice('es', '65.5');
    expect(await screen.findByText(/Usá coma para los decimales y punto para los miles/)).toBeInTheDocument();
    expect(next('es')).toBeDisabled();
  });

  it('en: «1,500.00» son mil quinientos', async () => {
    await typePrice('en', '1,500.00');
    expect(nb(document.body.textContent)).toMatch(/Subtotal: \$ 3[.,]000[.,]00/);
    expect(next('en')).toBeEnabled();
  });

  it('en: «65.5» es 65.50 y «65,5» es ambiguo', async () => {
    await typePrice('en', '65.5');
    expect(next('en')).toBeEnabled();
  });

  it('en: «65,5» se rechaza', async () => {
    await typePrice('en', '65,5');
    expect(await screen.findByText(/Use a dot for decimals and a comma for thousands/)).toBeInTheDocument();
    expect(next('en')).toBeDisabled();
  });
});
