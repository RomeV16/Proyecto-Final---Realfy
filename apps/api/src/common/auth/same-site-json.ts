import { ForbiddenException, UnsupportedMediaTypeException } from '@nestjs/common';

type HeaderRequest = { headers: Record<string, string | string[] | undefined>; is?: (type: string) => string | false | null };

/**
 * Defensa contra el CSRF de inicio de sesión en los POST públicos que abren una sesión: un formulario de otro sitio no
 * puede mandar JSON sin un preflight de CORS (que el API solo concede a los orígenes de la lista) ni elegir el
 * encabezado `Content-Type`. Se exige `application/json` y, si el navegador dice de dónde viene el pedido, que no sea de
 * otro sitio (`Sec-Fetch-Site: cross-site`) ni de un origen fuera de `CORS_ORIGINS`. Sin esos encabezados (curl, otro
 * servidor) el pedido pasa: no es un navegador atado a la sesión de nadie.
 */
export function assertSameSiteJson(req: HeaderRequest, corsOrigins: string | undefined = process.env.CORS_ORIGINS): void {
  const contentType = (headerOf(req, 'content-type') ?? '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    throw new UnsupportedMediaTypeException({ error: 'JSON_REQUIRED', message: 'Content-Type must be application/json' });
  }
  assertSameSite(req, corsOrigins);
}

function headerOf(req: HeaderRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Solo la parte de origen: para los pedidos con la sesión en una cookie (también multipart), donde exigir JSON no
 * alcanza. Rechaza el que el navegador marca de otro sitio o que viene de un origen fuera de `CORS_ORIGINS`.
 * Con `requireSignal` (escrituras con la sesión en una cookie) también rechaza el pedido que no trae `Origin` ni
 * `Sec-Fetch-Site`: un navegador moderno manda al menos uno en toda escritura, así que su ausencia no es de un navegador.
 */
export function assertSameSite(
  req: HeaderRequest,
  corsOrigins: string | undefined = process.env.CORS_ORIGINS,
  requireSignal = false,
): void {
  const header = (name: string) => headerOf(req, name);
  const origin = header('origin');
  if (requireSignal && !origin && !header('sec-fetch-site')) {
    throw new ForbiddenException({ error: 'CROSS_SITE_REQUEST', message: 'This request does not say where it comes from' });
  }
  const allowed = corsOrigins ? corsOrigins.split(',').map((o) => o.trim()) : ['http://localhost:3000'];
  if (header('sec-fetch-site') === 'cross-site' || (origin && !allowed.includes(origin))) {
    throw new ForbiddenException({ error: 'CROSS_SITE_REQUEST', message: 'This request comes from another site' });
  }
}
