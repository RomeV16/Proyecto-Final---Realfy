import { ForbiddenException, UnsupportedMediaTypeException } from '@nestjs/common';

/**
 * Defensa contra el CSRF de inicio de sesión en los POST públicos que abren una sesión: un formulario de otro sitio no
 * puede mandar JSON sin un preflight de CORS (que el API solo concede a los orígenes de la lista) ni elegir el
 * encabezado `Content-Type`. Se exige `application/json` y, si el navegador dice de dónde viene el pedido, que no sea de
 * otro sitio (`Sec-Fetch-Site: cross-site`) ni de un origen fuera de `CORS_ORIGINS`. Sin esos encabezados (curl, otro
 * servidor) el pedido pasa: no es un navegador atado a la sesión de nadie.
 */
export function assertSameSiteJson(
  req: { headers: Record<string, string | string[] | undefined>; is?: (type: string) => string | false | null },
  corsOrigins: string | undefined = process.env.CORS_ORIGINS,
): void {
  const header = (name: string) => {
    const value = req.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const contentType = (header('content-type') ?? '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    throw new UnsupportedMediaTypeException({ error: 'JSON_REQUIRED', message: 'Content-Type must be application/json' });
  }
  const origin = header('origin');
  const allowed = corsOrigins ? corsOrigins.split(',').map((o) => o.trim()) : ['http://localhost:3000'];
  if (header('sec-fetch-site') === 'cross-site' || (origin && !allowed.includes(origin))) {
    throw new ForbiddenException({ error: 'CROSS_SITE_REQUEST', message: 'This request comes from another site' });
  }
}
