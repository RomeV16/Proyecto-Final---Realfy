/** Dominio de los micrositios públicos de las inmobiliarias (contenido de terceros) cuando no se configura otro. */
export const DEFAULT_MICROSITE_BASE_DOMAIN = 'sitios.realfy.app';

/**
 * Las cookies de sesión (personal y portal) no pueden compartirse con los micrositios: son contenido de terceros servido
 * por la misma web, y una cookie con `Domain=.realfy.app` llegaría a `<slug>.sitios.realfy.app`. Se rechaza al arrancar
 * un `COOKIE_DOMAIN` igual al dominio de los micrositios o a cualquiera de sus padres (`.realfy.app`). Vacío es lo seguro:
 * la cookie queda atada al host que la puso.
 */
export function assertSafeCookieDomain(env: Record<string, string | undefined> = process.env): void {
  const raw = env.COOKIE_DOMAIN?.trim();
  if (!raw) return;
  const domain = raw.replace(/^\.+/, '').toLowerCase();
  const bases = [env.MICROSITE_BASE_DOMAIN, DEFAULT_MICROSITE_BASE_DOMAIN]
    .map((b) => b?.trim().replace(/^\.+/, '').toLowerCase())
    .filter((b): b is string => !!b);
  const shared = bases.find((base) => base === domain || base.endsWith(`.${domain}`));
  if (shared) {
    throw new Error(
      `COOKIE_DOMAIN="${raw}" compartiría las cookies de sesión con los micrositios (${shared}). ` +
        'Dejá COOKIE_DOMAIN vacío (cookies del host) o usá un dominio que no sea el de los micrositios ni uno de sus padres.',
    );
  }
}
