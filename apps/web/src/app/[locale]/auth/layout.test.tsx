// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next-intl/server', async () => {
  const messages = {
    es: (await import('@/i18n/messages/es.json')).default,
    en: (await import('@/i18n/messages/en.json')).default,
  } as Record<string, unknown>;
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => {
      const tree = namespace.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages[locale]);
      return (key: string) => String((tree as Record<string, unknown>)[key]);
    },
  };
});

// El selector de idioma tiene su propia prueba y necesita el proveedor de next-intl.
vi.mock('@/components/layout/language-switcher', () => ({ LanguageSwitcher: () => <span data-testid="selector-idioma" /> }));

import AuthLayout, { generateMetadata } from './layout';

const params = (locale: string) => Promise.resolve({ locale });

describe('CP-1560: el marco del acceso y su título siguen el idioma', () => {
  it('el título de la pestaña va en cada idioma', async () => {
    expect(await generateMetadata({ params: params('es') })).toEqual({ title: 'Acceso · Realfy' });
    expect(await generateMetadata({ params: params('en') })).toEqual({ title: 'Sign in · Realfy' });
  });

  it('el pie y las frases del costado se traducen', async () => {
    const es = await AuthLayout({ children: <p>formulario</p>, params: params('es') });
    const { unmount } = render(es);
    expect(screen.getByText('formulario')).toBeInTheDocument();
    expect(screen.getByTestId('selector-idioma')).toBeInTheDocument();
    expect(screen.getByText(/Administración inmobiliaria/)).toBeInTheDocument();
    expect(screen.getByText('La administración de alquileres de tu inmobiliaria.')).toBeInTheDocument();
    unmount();

    const en = await AuthLayout({ children: <p>form</p>, params: params('en') });
    render(en);
    expect(screen.getByText(/Property management/)).toBeInTheDocument();
    expect(screen.getByText("Your agency's rental management.")).toBeInTheDocument();
    expect(screen.queryByText(/inmobiliaria/i)).not.toBeInTheDocument();
  });
});

describe('CP-4871: la imagen del acceso se sirve desde la propia web', () => {
  it('no depende de un origen externo que la política de contenido bloquearía', async () => {
    const { container } = render(await AuthLayout({ children: null, params: params('es') }));
    const sources = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src') ?? '');
    expect(sources.length).toBeGreaterThan(0);
    for (const src of sources) expect(src).toMatch(/^\/(?!\/)/);
  });
});
