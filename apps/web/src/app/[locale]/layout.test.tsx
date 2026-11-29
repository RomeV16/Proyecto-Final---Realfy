// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', async () => {
  const messages = {
    es: (await import('@/i18n/messages/es.json')).default,
    en: (await import('@/i18n/messages/en.json')).default,
  } as unknown as Record<string, Record<string, Record<string, string>>>;
  return {
    getMessages: async () => ({}),
    setRequestLocale: () => {},
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => (key: string) =>
      messages[locale][namespace][key],
  };
});
vi.mock('@/components/transition/login-to-panel', () => ({ LoginToPanel: () => null }));

import { generateMetadata } from './layout';

describe('CP-1561: la descripción del sitio va en el idioma de la página', () => {
  it('español e inglés', async () => {
    const es = await generateMetadata({ params: Promise.resolve({ locale: 'es' }) });
    expect(es.title).toBe('Realfy');
    expect(es.description).toBe('Administración de alquileres para inmobiliarias: contratos, liquidaciones, cobranza y rendiciones.');

    const en = await generateMetadata({ params: Promise.resolve({ locale: 'en' }) });
    expect(en.description).toBe('Rental management for agencies: contracts, settlements, collections, and remittances.');
  });

  it('un idioma que no existe no genera metadatos', async () => {
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'fr' }) })).toEqual({});
  });
});
