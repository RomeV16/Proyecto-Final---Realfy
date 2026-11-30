// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ replace }),
  usePathname: () => '/contracts',
}));

import { LanguageSwitcher } from './language-switcher';

function renderIn(locale: 'es' | 'en', onSave?: (l: 'es' | 'en') => Promise<unknown>) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      <LanguageSwitcher onSave={onSave} />
    </NextIntlClientProvider>,
  );
}

describe('selector de idioma (CP-3480)', () => {
  beforeEach(() => {
    replace.mockReset();
    document.cookie = 'NEXT_LOCALE=; path=/; max-age=0';
  });

  it('marca el idioma activo y nombra cada opción en el idioma de la pantalla', () => {
    renderIn('es');
    expect(screen.getByRole('group', { name: 'Idioma' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Español' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Inglés' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('en inglés, los nombres y la etiqueta están en inglés', () => {
    renderIn('en');
    expect(screen.getByRole('group', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Spanish' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('al elegir otro idioma lo guarda en la cuenta y en la cookie y recarga la misma ruta en él', async () => {
    const onSave = vi.fn().mockResolvedValue({});
    renderIn('es', onSave);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Inglés' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/contracts', { locale: 'en' }));
    expect(onSave).toHaveBeenCalledWith('en');
    expect(document.cookie).toContain('NEXT_LOCALE=en');
  });

  it('si la cuenta no se pudo actualizar, el idioma se aplica igual con la cookie', async () => {
    renderIn('es', vi.fn().mockRejectedValue(new Error('sin red')));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Inglés' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/contracts', { locale: 'en' }));
    expect(document.cookie).toContain('NEXT_LOCALE=en');
  });

  it('sin sesión no guarda nada en la cuenta y elegir el idioma activo no hace nada', async () => {
    renderIn('es');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Español' }));
    expect(replace).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Inglés' }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  });
});
