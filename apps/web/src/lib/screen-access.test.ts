// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '@realfy/shared';

vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => ({ user: null }), useAuth: () => ({ user: null }) }));

import { ACTION_ROLES } from './permissions';
import { navItems } from '@/components/layout/nav-items';
import { ROUTE_ACTIONS, canOpenRoute, requiredAction } from './route-access';

/** Roles por ruta de la API, tal como los registra la prueba `role-groups.spec.ts` (null: cualquier usuario del personal). */
const GOLDEN = JSON.parse(
  readFileSync(join(process.cwd(), '../api/test/unit/fixtures/route-roles.golden.json'), 'utf8'),
) as Record<string, string[] | null>;

const ROLES = Object.values(UserRole) as string[];

/** Roles que la API deja entrar a una ruta; la clave es `archivo#Clase.método` sin la carpeta. */
function apiRoles(key: string): string[] {
  const full = Object.keys(GOLDEN).find((k) => k.endsWith(`/${key}`));
  if (!full) throw new Error(`La ruta ${key} no está en el registro de roles de la API`);
  return GOLDEN[full] ?? ROLES;
}

/** Roles a los que la web les abre la pantalla (menú y guardia de ruta). */
const webRoles = (href: string) => ROLES.filter((role) => canOpenRoute(role, href));

/**
 * Pantalla de la web -> ruta de la API que carga sus datos principales (la primera que pide al abrirla).
 * El menú y la guardia de ruta solo pueden mostrarla a roles que la API deja leer, y no deben ocultarla a quien la
 * API sí deja leer, salvo las excepciones de abajo.
 */
const SCREEN_API: Record<string, string> = {
  '/pagos': 'payments/payments.controller.ts#PaymentsController.list',
  '/caja': 'cash/cash.controller.ts#FinancialAccountsController.list',
  '/cobranza': 'collections/collections.controller.ts#CollectionsController.list',
  '/honorarios': 'fees/fees.controller.ts#FeesController.findAll',
  '/locadores': 'owner-accounts/owner-accounts.controller.ts#OwnersController.balances',
  '/estados-de-cuenta': 'owner-accounts/owner-accounts.controller.ts#OwnerStatementsController.list',
  '/bandeja': 'inbox/inbox.controller.ts#InboxController.list',
  '/mensajeria': 'messaging/messaging.controller.ts#OutboxController.list',
  '/ventas': 'sales/sales.controller.ts#SalesController.findAll',
  '/llaves': 'keys/keys.controller.ts#KeysController.out',
  '/reports': 'reports/reports.controller.ts#ReportsController.getReport',
  '/calidad-de-datos': 'data-quality/data-quality.controller.ts#DataQualityController.summary',
  '/ajustes': 'index-data/adjustments.controller.ts#AdjustmentsController.previewBatch',
  '/boletas': 'services/service-bills.controller.ts#ServiceBillsController.findAll',
  '/boletas/recibidas': 'bills-intake/bills-intake.controller.ts#BillsIntakeController.list',
  '/cargos': 'charges/charges.controller.ts#ChargesController.findAll',
  '/pipeline': 'pipelines/pipelines.controller.ts#PipelinesController.findAll',
  '/invoices': 'invoices/invoices.controller.ts#InvoicesController.findAll',
  '/configuracion/fiscal': 'invoices/invoices.controller.ts#InvoicesController.listIssuers',
  '/configuracion/usuarios': 'users/users.controller.ts#UsersController.findAll',
  '/configuracion/permisos': 'tenants/tenants.controller.ts#TenantsController.getReadPolicy',
  '/configuracion/auditoria': 'audit-logs/audit-logs.controller.ts#AuditLogsController.findAll',
  '/configuracion/plantillas-de-correo': 'email-templates/email-templates.controller.ts#EmailTemplatesController.findAll',
  '/configuracion/plantillas': 'contract-templates/contract-templates.controller.ts#ContractTemplatesController.findAll',
  '/delinquency': 'penalties/penalties.controller.ts#PenaltiesController.getDelinquentTenants',
  '/import': 'import-export/import-export.controller.ts#ImportExportController.upload',
  '/providers/new': 'providers/providers.controller.ts#ProvidersController.create',
};

/** Pantallas que la web le muestra a un rol al que la API le responde 403 en su dato principal: hoy ninguna. */
const WEB_SHOWS_MORE: Record<string, { roles: string[]; reason: string }> = {};

/**
 * Pantallas que la web le oculta a un rol al que la API sí le deja leer el dato principal, porque la pantalla es
 * una herramienta de carga o administración y no una consulta.
 */
const WEB_HIDES_MORE: Record<string, { roles: string[]; reason: string }> = {
  '/configuracion/fiscal': {
    roles: ['Ventas', 'Soporte', 'Lectura'],
    reason: 'es la administración fiscal (emisores, puntos de venta, certificado, libros; fiscal.configure); la API deja leer los emisores a cualquiera',
  },
  '/boletas': {
    roles: ['Ventas', 'Soporte', 'Marketing', 'Lectura'],
    reason: 'es la planilla mensual de carga de boletas (serviceBills.manage); la API deja leer el listado a cualquiera',
  },
  '/cargos': {
    roles: ['Ventas', 'Soporte', 'Marketing', 'Lectura'],
    reason: 'es el centro de carga de gastos (charges.manage); la API deja leer los cargos a cualquiera',
  },
  '/pipeline': {
    roles: ['Liquidaciones', 'Soporte', 'Marketing', 'Lectura'],
    reason: 'es el tablero para mover interesados (pipeline.access); los embudos en sí los lee cualquiera',
  },
  '/configuracion/plantillas-de-correo': {
    roles: ['Ventas'],
    reason: 'es la administración de plantillas (alta, edición, baja); Ventas solo lee las activas para enviar desde la ficha',
  },
};

describe('pantallas por rol frente a los @Roles de la API', () => {
  it.each(Object.entries(SCREEN_API))('CP-2195 — %s: la web no muestra más que la API', (href, key) => {
    const allowed = apiRoles(key);
    const extra = webRoles(href).filter((role) => !allowed.includes(role));
    expect([...extra].sort(), `${href}: la web la muestra pero la API responde 403`).toEqual(
      [...(WEB_SHOWS_MORE[href]?.roles ?? [])].sort(),
    );
  });

  it.each(Object.entries(SCREEN_API))('CP-2218 — %s: la web no oculta lo que la API deja leer', (href, key) => {
    const shown = webRoles(href);
    const hidden = apiRoles(key).filter((role) => !shown.includes(role));
    expect([...hidden].sort(), `${href}: la API deja leer a roles a los que la web les oculta la pantalla`).toEqual(
      [...(WEB_HIDES_MORE[href]?.roles ?? [])].sort(),
    );
  });

  it('cada excepción tiene su justificación y su pantalla está en la tabla', () => {
    for (const [href, e] of [...Object.entries(WEB_SHOWS_MORE), ...Object.entries(WEB_HIDES_MORE)]) {
      expect(SCREEN_API, `la excepción de ${href} no corresponde a una pantalla de la tabla`).toHaveProperty([href]);
      expect(e.reason.length).toBeGreaterThan(20);
    }
  });

  it('CP-2195 — Pagos solo lo ven los roles que pueden leer cobros', () => {
    const expected = ROLES.filter((r) => apiRoles(SCREEN_API['/pagos']).includes(r));
    expect(webRoles('/pagos')).toEqual(expected);
    expect(canOpenRoute('Ventas', '/pagos')).toBe(false);
    expect(canOpenRoute('Soporte', '/pagos')).toBe(false);
    expect(canOpenRoute('Marketing', '/pagos')).toBe(false);
  });

  it('CP-2479 — el alta de proveedor solo se abre para quien la API deja crearlo; el listado y la ficha, para todo el personal', () => {
    expect(requiredAction('/providers/new')).toBe('providers.manage');
    expect(webRoles('/providers/new')).toEqual(['Admin', 'Gerente', 'Ventas']);
    expect(canOpenRoute('Lectura', '/providers/new')).toBe(false);
    expect(canOpenRoute('Lectura', '/providers')).toBe(true);
    expect(canOpenRoute('Lectura', '/providers/9c3f')).toBe(true);
  });

  it('CP-2693 — el alta y la edición de contratos solo se abren para quien la API deja crear y corregir', () => {
    const create = apiRoles('contracts/contracts.controller.ts#ContractsController.create');
    const update = apiRoles('contracts/contracts.controller.ts#ContractsController.update');
    expect(requiredAction('/contracts/new')).toBe('contracts.manage');
    expect(requiredAction('/contracts/9c3f/edit')).toBe('contracts.manage');
    expect(requiredAction('/contracts/9c3f')).toBeNull();
    expect(webRoles('/contracts/new')).toEqual(ROLES.filter((r) => create.includes(r)));
    expect(webRoles('/contracts/9c3f/edit')).toEqual(ROLES.filter((r) => update.includes(r)));
    expect(canOpenRoute('Lectura', '/contracts/9c3f/edit')).toBe(false);
    expect(canOpenRoute('Lectura', '/contracts/9c3f')).toBe(true);
  });

  it('el asistente de importación solo se abre para quien la API deja cargar archivos', () => {
    expect(webRoles('/import')).toEqual(ROLES.filter((r) => apiRoles(SCREEN_API['/import']).includes(r)));
  });

  it('un ítem del menú con acción o sin ella tiene su pantalla en la tabla o es de datos abiertos a todos', () => {
    // Pantallas de datos abiertos a todos los roles del personal: la web las muestra a todos y la API las deja leer.
    const open: Record<string, string> = {
      '/contracts': 'contracts/contracts.controller.ts#ContractsController.findAll',
      '/leads': 'leads/leads.controller.ts#LeadsController.findAll',
      '/liquidaciones': 'liquidaciones/liquidaciones.controller.ts#LiquidacionesController.findAll',
      '/tickets': 'tickets/tickets.controller.ts#TicketsController.findAll',
      '/providers': 'providers/providers.controller.ts#ProvidersController.findAll',
      '/properties': 'properties/properties.controller.ts#PropertiesController.findAll',
      '/persons': 'persons/persons.controller.ts#PersonsController.findAll',
      '/notifications': 'notifications/notifications.controller.ts#NotificationsController.findAll',
      '/publicaciones': 'listings/listings.controller.ts#ListingsController.overview',
      '/vencimientos': 'follow-ups/follow-ups.controller.ts#FollowUpsController.list',
      '/renditions': 'renditions/renditions.controller.ts#RenditionsController.findAll',
    };
    for (const item of navItems) {
      if (item.href === '/dashboard') continue;
      const known = item.href in SCREEN_API || item.href in open;
      expect(known, `el ítem ${item.key} (${item.href}) no está en las tablas de pantallas`).toBe(true);
      if (item.href in open) {
        expect(apiRoles(open[item.href]).sort()).toEqual([...ROLES].sort());
        expect(webRoles(item.href)).toEqual(ROLES);
      }
    }
  });

  it('todas las acciones de la guardia existen en la matriz y la ruta más específica gana', () => {
    for (const route of ROUTE_ACTIONS) expect(ACTION_ROLES).toHaveProperty(route.action);
    expect(requiredAction('/boletas/recibidas')).toBe('billDocuments.view');
    expect(requiredAction('/boletas')).toBe('serviceBills.manage');
    expect(requiredAction('/boletas/2026-11')).toBe('serviceBills.manage');
    expect(requiredAction('/configuracion/fiscal')).toBe('fiscal.configure');
    expect(requiredAction('/properties')).toBeNull();
    expect(canOpenRoute(undefined, '/pagos')).toBe(true);
  });
});
