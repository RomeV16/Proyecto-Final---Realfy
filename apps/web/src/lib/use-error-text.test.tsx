// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { ApiRequestError } from '@/lib/api-client';
import { useErrorText } from './use-error-text';

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="es" messages={es}>
    {children}
  </NextIntlClientProvider>
);

describe('useErrorText', () => {
  it('CP-2167 — traduce por código y deja el texto de la API solo para lo que no tiene traducción', () => {
    const { result } = renderHook(() => useErrorText(), { wrapper });
    expect(result.current(new ApiRequestError(409, 'KEY_SET_OUT', 'Return the keys before deactivating the set'), 'x')).toBe(
      'El juego de llaves está afuera: registrá su devolución antes de darlo de baja.',
    );
    expect(result.current(new ApiRequestError(400, 'OTRO_CODIGO', 'Mensaje de la API'), 'x')).toBe('Mensaje de la API');
    expect(result.current(new ApiRequestError(500, 'OTRO_CODIGO', ''), 'respaldo')).toBe('respaldo');
    expect(result.current(new Error('red'), 'respaldo')).toBe('respaldo');
    // Con `apiMessage: false` el texto de la API nunca se muestra.
    expect(result.current(new ApiRequestError(400, 'UNMAPPED_TEST_CODE', 'Only image files are allowed'), 'respaldo', { apiMessage: false })).toBe('respaldo');
  });

  it('CP-3494 — en inglés muestra el texto del código en inglés, no el mensaje del servidor', () => {
    const inEnglish = ({ children }: { children: ReactNode }) => (
      <NextIntlClientProvider locale="en" messages={en}>
        {children}
      </NextIntlClientProvider>
    );
    const { result } = renderHook(() => useErrorText(), { wrapper: inEnglish });
    expect(result.current(new ApiRequestError(404, 'LIQUIDACION_NOT_FOUND', 'La liquidación ya no existe.'), 'x')).toBe('The settlement no longer exists.');
    expect(result.current(new ApiRequestError(409, 'RENT_LINES_CHANGED', 'El borrador cambió desde que lo abriste.'), 'x')).toMatch(/^The draft changed/);
    expect(result.current(new ApiRequestError(401, 'INVALID_CREDENTIALS', 'Invalid email or password'), 'x')).toBe('Incorrect email or password.');
  });
});
