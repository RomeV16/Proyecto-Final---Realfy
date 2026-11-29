// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '@realfy/shared';

vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => ({ user: null }), useAuth: () => ({ user: null }) }));

import { ACTION_ROLES, can, type Action } from './permissions';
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

/**
 * Pantalla de la web -> ruta de la API que carga sus datos principales (la primera que pide al abrirla).
 * El menú y la guardia de ruta solo pueden mostrarla a roles que la API deja leer.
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
  '/boletas/recibidas': 'bills-intake/bills-intake.controller.ts#BillsIntakeController.list',
  '/configuracion/usuarios': 'users/users.controller.ts#UsersController.findAll',
  '/configuracion/auditoria': 'audit-logs/audit-logs.controller.ts#AuditLogsController.findAll',
  '/configuracion/plantillas-de-correo': 'email-templates/email-templates.controller.ts#EmailTemplatesController.findAll',
  '/configuracion/plantillas': 'contract-templates/contract-templates.controller.ts#ContractTemplatesController.findAll',
  '/delinquency': 'penalties/penalties.controller.ts#PenaltiesController.getDelinquentTenants',
  '/import': 'import-export/import-export.controller.ts#ImportExportController.upload',
};

describe('pantallas por rol frente a los @Roles de la API', () => {
  it.each(Object.entries(SCREEN_API))('CP-2195 — %s solo se muestra a roles que la API deja entrar', (href, key) => {
    const action = requiredAction(href);
    expect(action, `la ruta ${href} no tiene acción`).not.toBeNull();
    const allowed = apiRoles(key);
    for (const role of ROLES) {
      if (can(role, action as Action)) {
        expect(allowed, `${role} ve ${href} pero la API le responde 403`).toContain(role);
      }
    }
  });

  it('Pagos solo lo ven los roles que pueden leer cobros', () => {
    const expected = ROLES.filter((r) => apiRoles(SCREEN_API['/pagos']).includes(r));
    expect(ROLES.filter((r) => canOpenRoute(r, '/pagos'))).toEqual(expected);
    expect(canOpenRoute('Ventas', '/pagos')).toBe(false);
    expect(canOpenRoute('Soporte', '/pagos')).toBe(false);
    expect(canOpenRoute('Marketing', '/pagos')).toBe(false);
  });

  it('el asistente de importación solo se abre para quien la API deja cargar archivos', () => {
    for (const role of ROLES) {
      expect(canOpenRoute(role, '/import')).toBe(apiRoles(SCREEN_API['/import']).includes(role));
    }
  });

  it('cada ítem del menú con acción tiene su pantalla comprobada o es una pantalla de datos propios', () => {
    // Ítems con acción que no cargan una lista propia de la API (se apoyan en varias rutas o en la política de lectura).
    const exempt = new Set([
      '/pipeline', '/boletas', '/cargos', '/configuracion/permisos', '/vencimientos',
    ]);
    for (const item of navItems.filter((i) => i.action)) {
      expect(
        item.href in SCREEN_API || exempt.has(item.href),
        `el ítem ${item.key} (${item.href}) no está en la tabla de pantallas`,
      ).toBe(true);
    }
  });

  it('un ítem sin acción solo existe si la API deja entrar a todos los roles del personal', () => {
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
    for (const item of navItems.filter((i) => !i.action && i.href !== '/dashboard' && i.href !== '/invoices')) {
      expect(item.href in open, `el ítem ${item.key} (${item.href}) no tiene su ruta de la API en la tabla`).toBe(true);
      expect(apiRoles(open[item.href]).sort()).toEqual([...ROLES].sort());
    }
  });

  it('todas las acciones de la guardia existen en la matriz y la ruta más específica gana', () => {
    for (const route of ROUTE_ACTIONS) expect(ACTION_ROLES).toHaveProperty(route.action);
    expect(requiredAction('/boletas/recibidas')).toBe('billDocuments.view');
    expect(requiredAction('/boletas')).toBe('serviceBills.manage');
    expect(requiredAction('/boletas/2026-11')).toBe('serviceBills.manage');
    expect(requiredAction('/properties')).toBeNull();
    expect(canOpenRoute(undefined, '/pagos')).toBe(true);
  });
});
