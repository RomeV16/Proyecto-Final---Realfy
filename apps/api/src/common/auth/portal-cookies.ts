import type { Request, Response } from 'express';
import { COOKIE_DOMAIN, COOKIE_OPTS_ACCESS, COOKIE_OPTS_REFRESH } from '../../modules/auth/auth-cookies';

/** Cookies de la sesión del portal: nombres propios para no pisar las del personal (`access_token`, `refresh_token`). */
export const PORTAL_ACCESS_COOKIE = 'portal_access_token';
export const PORTAL_REFRESH_COOKIE = 'portal_refresh_token';

/** Mismas opciones (dominio padre, `HttpOnly`, `Secure` en producción, `SameSite=Lax`) que la sesión del personal. */
export function setPortalSessionCookies(res: Response, tokens: { accessToken: string; refreshToken: string }): void {
  res.cookie(PORTAL_ACCESS_COOKIE, tokens.accessToken, COOKIE_OPTS_ACCESS);
  res.cookie(PORTAL_REFRESH_COOKIE, tokens.refreshToken, COOKIE_OPTS_REFRESH);
}

/** Con las mismas opciones de dominio con que se crearon: si no, el navegador conserva la cookie. */
export function clearPortalSessionCookies(res: Response): void {
  res.clearCookie(PORTAL_ACCESS_COOKIE, { path: '/', domain: COOKIE_DOMAIN });
  res.clearCookie(PORTAL_REFRESH_COOKIE, { path: '/', domain: COOKIE_DOMAIN });
}

export function portalCookie(req: Pick<Request, 'cookies'>, name: string): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}
