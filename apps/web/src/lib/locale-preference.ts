import { isUiLocale, type UiLocale } from '@realfy/shared';
import { currentLocale } from '@/i18n/locale-path';
import { routing } from '@/i18n/routing';

/** Cookie con la que next-intl recuerda el idioma elegido en este navegador. */
export const LOCALE_COOKIE = 'NEXT_LOCALE';
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Deja el idioma elegido en la cookie del navegador: rige cuando no hay sesión. */
export function writeLocaleCookie(locale: UiLocale): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}

/** Idioma guardado en la cuenta si es uno de los que tiene la aplicación; si no, null. */
export function savedLocaleOf(account: { locale?: unknown } | null | undefined): UiLocale | null {
  const value = account?.locale;
  return isUiLocale(value) ? value : null;
}

/** La misma dirección interna en otro idioma: `/es/contracts?x=1` en `en` es `/en/contracts?x=1`. */
export function pathInLocale(path: string, locale: UiLocale): string {
  const re = new RegExp(`^/(?:${routing.locales.join('|')})(?=/|\\?|#|$)`);
  const rest = path.replace(re, '');
  const normalized = rest === '' || rest.startsWith('?') || rest.startsWith('#') ? `/${rest}` : rest;
  return `/${locale}${normalized === '/' ? '' : normalized}`;
}

/**
 * Idioma al que hay que llevar a la persona que acaba de ingresar: el guardado en su cuenta, si es distinto del de la
 * pantalla de ingreso. Deja también la cookie para el resto de la sesión en este navegador.
 */
export function localeToApplyAfterLogin(account: { locale?: unknown } | null | undefined): UiLocale | null {
  const saved = savedLocaleOf(account);
  if (!saved) return null;
  writeLocaleCookie(saved);
  return saved === currentLocale() ? null : saved;
}
