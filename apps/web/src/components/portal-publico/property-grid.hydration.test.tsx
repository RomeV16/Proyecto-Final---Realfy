// @vitest-environment jsdom
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/messages/en.json';
import es from '@/i18n/messages/es.json';
import { PublicPropertyGrid } from './property-grid';

const items = [
  { id: 'p-1', title: 'Casa en venta', type: 'Casa', operationType: 'Venta', price: '150000', currency: 'USD', mediaCount: 0 },
];

afterEach(() => {
  document.documentElement.lang = '';
  document.body.innerHTML = '';
});

describe('CP-4953: la grilla del micrositio hidrata sin diferencias y muestra la moneda de la venta', () => {
  for (const [locale, messages, price] of [['es', es, /US\$\s150\.000/], ['en', en, /US\$150,000/]] as const) {
    it(locale, async () => {
      const tree = (
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="America/Argentina/Cordoba">
          <PublicPropertyGrid items={items} locale={locale} slug="agencia" filtered={false} />
        </NextIntlClientProvider>
      );
      // En el servidor no hay documento del que tomar el idioma; en el navegador sí.
      vi.stubGlobal('document', undefined);
      const html = renderToString(tree);
      vi.unstubAllGlobals();

      document.documentElement.lang = locale;
      const container = document.body.appendChild(document.createElement('div'));
      container.innerHTML = html;
      const errors: unknown[] = [];
      await act(async () => {
        hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error) });
      });

      expect(errors).toEqual([]);
      expect(container.textContent).toMatch(price);
    });
  }
});
