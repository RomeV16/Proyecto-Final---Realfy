// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { EntityCard, EntityRow } from './entity-card';

function renderIn(locale: 'es' | 'en', ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe('CP-1558: el enlace de una tarjeta sin rótulo propio se nombra en el idioma activo', () => {
  it('tarjeta: español e inglés', () => {
    const { unmount } = renderIn('es', <EntityCard href="/properties/1">contenido</EntityCard>);
    expect(screen.getByRole('link', { name: 'Ver detalle' })).toHaveAttribute('href', '/properties/1');
    unmount();
    renderIn('en', <EntityCard href="/properties/1">content</EntityCard>);
    expect(screen.getByRole('link', { name: 'View details' })).toBeInTheDocument();
  });

  it('fila: español e inglés', () => {
    const { unmount } = renderIn('es', <EntityRow href="/persons/1" title="Ana" />);
    expect(screen.getByRole('link', { name: 'Ver detalle' })).toBeInTheDocument();
    unmount();
    renderIn('en', <EntityRow href="/persons/1" title="Ana" />);
    expect(screen.getByRole('link', { name: 'View details' })).toBeInTheDocument();
  });

  it('un rótulo propio tiene prioridad sobre el genérico', () => {
    renderIn('en', <EntityCard href="/properties/1" label="Open Av. Santa Fe 123">contenido</EntityCard>);
    expect(screen.getByRole('link', { name: 'Open Av. Santa Fe 123' })).toBeInTheDocument();
  });
});
