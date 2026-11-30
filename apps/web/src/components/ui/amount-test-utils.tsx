import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';

export type TestLocale = 'es' | 'en';

/** Dibuja la pantalla en el idioma pedido (para probar cómo se leen los importes en cada uno). */
export function renderLocale(ui: ReactElement, locale: TestLocale) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      <ConfirmProvider>{ui}</ConfirmProvider>
    </NextIntlClientProvider>,
  );
}

/** Entradas que toda pantalla de importes tiene que leer igual, por idioma: texto escrito → decimal que viaja a la API. */
export const AMOUNT_CASES: Record<TestLocale, { typed: string; sent: string }[]> = {
  es: [
    { typed: '1.500', sent: '1500.00' },
    { typed: '1.234,56', sent: '1234.56' },
  ],
  en: [
    { typed: '1,500', sent: '1500.00' },
    { typed: '1,234.56', sent: '1234.56' },
  ],
};

/** Lo que la pantalla rechaza sin mandar nada: «65.5» en español, «65,5» en inglés. */
export const AMBIGUOUS: Record<TestLocale, string> = { es: '65.5', en: '65,5' };

/** Compara un importe como texto con cantidad fija de decimales (la API no distingue `1500` de `1500.00`). */
export const two = (value: unknown) => (typeof value === 'string' && /^-?\d+$/.test(value) ? `${value}.00` : value);
