import createMiddleware from 'next-intl/middleware';
import { NextRequest, NextResponse } from 'next/server';
import { routing } from './i18n/routing';
import { CSP_NONCE_HEADER, buildCsp, cspHeaderName, cspMode, generateNonce } from './lib/csp';
import { REQUEST_PATH_HEADER, micrositeRewritePath, slugForHost } from './lib/microsite-host';

const intlMiddleware = createMiddleware(routing);

// Paths that don't require authentication
const publicPaths = [
  '/auth/login',
  '/auth/register',
  '/auth/accept-invitation',
  '/activar',
  '/auth/password-reset',
  '/portal/auth/login',
  '/portal/auth/set-password',
  '/portal/auth/forgot-password',
  '/docs',
  '/producto',
  '/casos',
  '/nosotros',
  '/contacto',
];

// Only strip a leading segment if it matches a configured locale (or a
// BCP-47-style regional variant like `es-AR`). A naive `[a-z]{2}` would
// chew the first two letters off any path (e.g. `/producto` → `oducto`).
const LOCALE_PREFIX_RE = new RegExp(
  `^/(?:${routing.locales.join('|')})(?:-[A-Z]{2})?(?=/|$)`,
);

function stripLocale(pathname: string): string {
  return pathname.replace(LOCALE_PREFIX_RE, '') || '/';
}

function isPublicPath(pathname: string): boolean {
  const pathWithoutLocale = stripLocale(pathname);
  // Marketing home is the bare locale root — treat as public
  if (pathWithoutLocale === '/') return true;
  // Portal público de una inmobiliaria (`/p/[slug]/...`) — sin login. El
  // chequeo exige el `/` final o el fin de la ruta para no confundirse con
  // rutas de staff que también arrancan con "p", como `/pagos`.
  if (pathWithoutLocale === '/p' || pathWithoutLocale.startsWith('/p/')) return true;
  return publicPaths.some((p) => pathWithoutLocale.startsWith(p));
}

function isPortalPath(pathname: string): boolean {
  return stripLocale(pathname).startsWith('/portal');
}

/** Devuelve la respuesta de idioma con la ruta pedida agregada a los encabezados que ve la aplicación. */
function withRequestPath(response: NextResponse, request: NextRequest): NextResponse {
  if (response.headers.get('location') || response.headers.get('x-middleware-rewrite')) return response;
  const headers = new Headers(request.headers);
  headers.set(REQUEST_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const next = NextResponse.next({ request: { headers } });
  response.headers.forEach((value, key) => {
    if (!key.startsWith('x-middleware-')) next.headers.append(key, value);
  });
  response.cookies.getAll().forEach((cookie) => next.cookies.set(cookie));
  return next;
}

/** Suma encabezados al pedido que ve la aplicación, en cualquier tipo de respuesta (siguiente, reescritura). */
function forwardRequestHeaders(response: NextResponse, request: NextRequest, extra: Record<string, string>): void {
  // Next conserva solo los encabezados listados: sin una lista previa hay que repetir los del pedido.
  const current = response.headers.get('x-middleware-override-headers');
  const names = new Set<string>();
  if (current) {
    current.split(',').forEach((n) => names.add(n));
  } else {
    request.headers.forEach((value, key) => {
      names.add(key);
      response.headers.set(`x-middleware-request-${key}`, value);
    });
  }
  for (const [key, value] of Object.entries(extra)) {
    names.add(key);
    response.headers.set(`x-middleware-request-${key}`, value);
  }
  response.headers.set('x-middleware-override-headers', [...names].join(','));
}

function handle(request: NextRequest): NextResponse {
  // Dominio propio de un micrositio: todo el sitio es el portal público de esa inmobiliaria,
  // sin idioma ni `/p/<slug>` en la dirección, y sin acceso al panel ni a la autenticación.
  const micrositeSlug = slugForHost(request.headers.get('x-forwarded-host') ?? request.headers.get('host'));
  if (micrositeSlug) {
    const target = micrositeRewritePath(
      request.nextUrl.pathname,
      micrositeSlug,
      routing.locales,
      routing.defaultLocale,
    );
    if (!target) return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = target;
    return NextResponse.rewrite(url);
  }

  // Run next-intl middleware first (locale detection + redirect)
  const response = intlMiddleware(request);
  const { pathname } = request.nextUrl;

  // Skip auth check for public paths
  if (isPublicPath(pathname)) {
    return stripLocale(pathname).startsWith('/p/') ? withRequestPath(response, request) : response;
  }

  // Determine the locale from the URL (only match configured locales) or default
  const LOCALE_CAPTURE_RE = new RegExp(
    `^/((?:${routing.locales.join('|')})(?:-[A-Z]{2})?)(?=/|$)`,
  );
  const locale = pathname.match(LOCALE_CAPTURE_RE)?.[1] || routing.defaultLocale;

  // Portal: la sesión son cookies `HttpOnly`. La de acceso vive 15 minutos y la de renovación 7 días: con cualquiera de las
  // dos se deja pasar y el cliente renueva en su primer pedido (un 401 dispara `/portal/auth/refresh`). `portalSession` es
  // la marca de la versión anterior: se acepta hasta que el cliente la canjee por las cookies y la borre; se retira el 2027-03-01.
  if (isPortalPath(pathname)) {
    const hasPortalSession = Boolean(
      request.cookies.get('portal_access_token')?.value ||
        request.cookies.get('portal_refresh_token')?.value ||
        request.cookies.get('portalSession')?.value,
    );

    if (!hasPortalSession) {
      const loginUrl = new URL(`/${locale}/portal/auth/login`, request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return NextResponse.redirect(loginUrl);
    }

    return response;
  }

  // Staff route: check access_token cookie
  const token =
    request.cookies.get('access_token')?.value ||
    request.cookies.get('accessToken')?.value ||
    request.headers.get('authorization')?.replace('Bearer ', '');

  // La cookie de acceso vive 15 minutos y la de renovación 7 días: con la de renovación vigente se deja pasar,
  // y el cliente renueva la sesión en su primer pedido (un 401 dispara `/auth/refresh`). Solo se redirige al
  // ingreso cuando no queda ninguna de las dos.
  const hasRefresh = Boolean(request.cookies.get('refresh_token')?.value);

  if (!token && !hasRefresh) {
    const loginUrl = new URL(`/${locale}/auth/login`, request.url);
    loginUrl.searchParams.set('redirect', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

/**
 * Agrega la política de seguridad de contenido (hoy solo en modo de reporte) con un nonce por pedido.
 * El nonce viaja en el encabezado del pedido para que Next lo ponga en sus propios scripts.
 */
export default function middleware(request: NextRequest): NextResponse {
  const name = cspHeaderName(cspMode(process.env));
  const response = handle(request);
  if (!name) return response;

  const nonce = generateNonce();
  const policy = buildCsp(nonce, process.env);
  response.headers.set(name, policy);
  // Una redirección no renderiza nada: no hace falta el nonce.
  if (!response.headers.get('location')) {
    forwardRequestHeaders(response, request, { [CSP_NONCE_HEADER]: nonce, [name.toLowerCase()]: policy });
  }
  return response;
}

export const config = {
  // Match all pathnames except for
  // - API routes, Next.js internals, static assets
  matcher: '/((?!api|trpc|csp-report|_next|_vercel|.*\\..*).*)',
};
