import { navItems } from '@/components/layout/nav-items';
import { can, type Action, type Roles } from '@/lib/permissions';

/**
 * Pantallas que no están en el menú pero tienen su propia restricción: las subpáginas de Configuración.
 * Los permisos son los de `ACTION_ROLES`, que siguen los `@Roles` de la API.
 */
const EXTRA_ROUTES: readonly { href: string; action: Action }[] = [
  // El alta de contratos pide los mismos roles que `POST /contracts`; la edición (`/contracts/:id/edit`) lo comprueba en su pantalla.
  { href: '/contracts/new', action: 'contracts.manage' },
  { href: '/configuracion/valores-por-defecto', action: 'operationalDefaults.manage' },
  { href: '/configuracion/indices', action: 'settings.manage' },
  { href: '/configuracion/plantillas', action: 'settings.manage' },
  { href: '/configuracion/pipeline', action: 'settings.manage' },
  { href: '/configuracion/scoring', action: 'scoring.configure' },
  { href: '/configuracion/mensajeria', action: 'messaging.manage' },
  { href: '/configuracion/bandeja', action: 'inbox.configure' },
  { href: '/configuracion/tickets', action: 'tickets.categories' },
  { href: '/configuracion/importaciones', action: 'imports.manage' },
  { href: '/configuracion/fiscal', action: 'fiscal.configure' },
  // El alta de proveedor: la API la deja a Admin, Gerente y Ventas; el listado y la ficha son de todo el personal.
  { href: '/providers/new', action: 'providers.manage' },
];

/** Cada ruta protegida con la acción que la habilita: el menú más las subpáginas de Configuración. */
export const ROUTE_ACTIONS: readonly { href: string; action: Action }[] = [
  ...navItems.flatMap((item) => (item.action ? [{ href: item.href, action: item.action }] : [])),
  ...EXTRA_ROUTES,
];

/** La acción que exige la ruta (la entrada más específica que la contiene), o null si es libre para el personal. */
export function requiredAction(pathname: string): Action | null {
  // La edición de un contrato lleva su id en la ruta: pide lo mismo que `PATCH /contracts/:id`.
  if (/^\/contracts\/[^/]+\/edit\/?$/.test(pathname)) return 'contracts.manage';
  let best: { href: string; action: Action } | null = null;
  for (const route of ROUTE_ACTIONS) {
    const matches = pathname === route.href || pathname.startsWith(`${route.href}/`);
    if (matches && (!best || route.href.length > best.href.length)) best = route;
  }
  return best ? best.action : null;
}

/**
 * `false` si la ruta exige una acción que ninguno de los roles tiene. Sin roles (sesión sin cargar) no se bloquea.
 */
export function canOpenRoute(roles: Roles, pathname: string): boolean {
  if (!roles || roles.length === 0) return true;
  const action = requiredAction(pathname);
  return action === null || can(roles, action);
}
