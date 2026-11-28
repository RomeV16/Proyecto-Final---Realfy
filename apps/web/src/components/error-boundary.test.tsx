// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { ErrorBoundary } from './error-boundary';

let broken = true;
function Piece() {
  if (broken) throw new Error('falló el cálculo');
  return <p>Todo bien</p>;
}

function renderIn(locale: 'es' | 'en', fallback?: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      <ErrorBoundary fallback={fallback}>
        <Piece />
      </ErrorBoundary>
    </NextIntlClientProvider>,
  );
}

describe('CP-1556: la pantalla de error sigue el idioma activo', () => {
  beforeEach(() => {
    broken = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('en español explica qué pasó y ofrece reintentar', async () => {
    renderIn('es');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('No pudimos mostrar esta pantalla')).toBeInTheDocument();
    expect(screen.getByText('Probá de nuevo. Si sigue pasando, recargá la página.')).toBeInTheDocument();
    expect(screen.getByText('falló el cálculo')).toBeInTheDocument();

    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(screen.getByText('Todo bien')).toBeInTheDocument();
  });

  it('en inglés usa los mismos textos traducidos', async () => {
    renderIn('en');
    expect(screen.getByText("We couldn't show this screen")).toBeInTheDocument();
    expect(screen.getByText('Try again. If it keeps happening, reload the page.')).toBeInTheDocument();

    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText('Todo bien')).toBeInTheDocument();
  });

  it('con un reemplazo propio no muestra la pantalla de error', () => {
    renderIn('en', <p>Reemplazo</p>);
    expect(screen.getByText('Reemplazo')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sin proveedor de mensajes cae a la pantalla fija en los dos idiomas y también reintenta', async () => {
    render(
      <ErrorBoundary>
        <Piece />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/No pudimos mostrar esta pantalla · We couldn't show this screen/)).toBeInTheDocument();

    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar · Retry' }));
    expect(screen.getByText('Todo bien')).toBeInTheDocument();
  });
});
