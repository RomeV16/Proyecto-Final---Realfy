/**
 * Cuántos proxies delante de la API son de confianza (`trust proxy` de Express). Con 1, `req.ip` es la dirección
 * que agregó el proxy de la plataforma, y lo que el cliente escribe en `X-Forwarded-For` no cuenta. Si delante hay
 * otro salto (una CDN), se sube con `TRUST_PROXY_HOPS`; cómo comprobar el valor está en docs/despliegue.md.
 *
 * Un valor inválido no arranca la API: confiar de más deja que un cliente elija la IP que queda en el registro de
 * accesos y con la que cuenta el limitador de pedidos.
 */
const MAX_HOPS = 5;

export function trustProxyHops(env: Record<string, string | undefined>): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (raw === undefined || raw === '') return 1;
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_HOPS) {
    throw new Error(`TRUST_PROXY_HOPS tiene que ser un entero de 0 a ${MAX_HOPS}`);
  }
  return Number(raw);
}
