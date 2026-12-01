// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { localeToApplyAfterLogin, pathInLocale, savedLocaleOf, writeLocaleCookie } from './locale-preference';

describe('preferencia de idioma (CP-3481)', () => {
  beforeEach(() => {
    document.cookie = 'NEXT_LOCALE=; path=/; max-age=0';
    window.history.replaceState(null, '', '/es/auth/login');
  });

  it('deja el idioma elegido en la cookie del navegador', () => {
    writeLocaleCookie('en');
    expect(document.cookie).toContain('NEXT_LOCALE=en');
  });

  it('solo reconoce los idiomas que tiene la aplicación', () => {
    expect(savedLocaleOf({ locale: 'en' })).toBe('en');
    expect(savedLocaleOf({ locale: 'fr' })).toBeNull();
    expect(savedLocaleOf({})).toBeNull();
    expect(savedLocaleOf(null)).toBeNull();
  });

  it('cambia el prefijo de idioma de una dirección interna sin perder la ruta ni la consulta', () => {
    expect(pathInLocale('/es/contracts?x=1', 'en')).toBe('/en/contracts?x=1');
    expect(pathInLocale('/en/dashboard', 'es')).toBe('/es/dashboard');
    expect(pathInLocale('/contracts', 'en')).toBe('/en/contracts');
    expect(pathInLocale('/es', 'en')).toBe('/en');
    expect(pathInLocale('/es?x=1', 'en')).toBe('/en?x=1');
    expect(pathInLocale('/espacios', 'en')).toBe('/en/espacios');
  });

  it('al ingresar lleva al idioma guardado si difiere del de la pantalla, y deja la cookie', () => {
    expect(localeToApplyAfterLogin({ locale: 'en' })).toBe('en');
    expect(document.cookie).toContain('NEXT_LOCALE=en');
  });

  it('al ingresar no hace nada si el idioma guardado es el de la pantalla o la cuenta no tiene uno', () => {
    expect(localeToApplyAfterLogin({ locale: 'es' })).toBeNull();
    expect(localeToApplyAfterLogin({})).toBeNull();
    expect(localeToApplyAfterLogin(undefined)).toBeNull();
  });
});
