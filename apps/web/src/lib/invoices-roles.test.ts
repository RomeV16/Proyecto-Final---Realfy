import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null }), useOptionalAuth: () => ({ user: null }) }));
vi.mock('@/lib/read-access', () => ({ useReadAccess: () => null }));

import { ACTION_ROLES, type Action } from './permissions';
import { navItems } from '@/components/layout/nav-items';

/**
 * Los roles que acepta cada ruta de facturación del controlador (el archivo dorado de roles por ruta de la API) contra
 * los roles con los que la web muestra el menú, las pantallas y las pestañas. Si una ruta cambia de roles y la web no,
 * o al revés, falla acá: un rol no ve lo que la API le va a responder con un 403, y no se le oculta lo que sí puede usar.
 */
const GOLDEN = JSON.parse(
  readFileSync(join(__dirname, '../../../api/test/unit/fixtures/route-roles.golden.json'), 'utf8'),
) as Record<string, string[] | null>;

function rolesOf(handler: string): string[] {
  const key = Object.keys(GOLDEN).find((k) => k.endsWith(`#InvoicesController.${handler}`));
  if (!key) throw new Error(`La ruta ${handler} no está en el archivo dorado de roles`);
  const roles = GOLDEN[key];
  if (!roles) throw new Error(`La ruta ${handler} no declara roles`);
  return [...roles].sort();
}
const webRoles = (action: Action) => [...ACTION_ROLES[action]].map(String).sort();

describe('CP-1932: roles de la facturación: web y API dicen lo mismo', () => {
  it('ver comprobantes (menú Facturas, listado, detalle y PDF) = GET /invoices, /invoices/:id y su PDF', () => {
    expect(webRoles('invoices.view')).toEqual(rolesOf('findAll'));
    expect(webRoles('invoices.view')).toEqual(rolesOf('findOne'));
    expect(webRoles('invoices.view')).toEqual(rolesOf('getPdf'));
    // y lo que el asistente y las pantallas leen para mostrarse
    expect(webRoles('invoices.view')).toEqual(rolesOf('getEnvironment'));
  });

  it('el menú Facturas lo ve quien puede listar comprobantes, no Marketing', () => {
    const item = navItems.find((i) => i.key === 'invoices');
    expect(item?.action).toBe('invoices.view');
    expect(webRoles(item!.action!)).not.toContain('Marketing');
  });

  it('emitir, previsualizar, acreditar y anular = los mismos roles de la API', () => {
    for (const handler of ['previewEmit', 'emitInvoice', 'emitNotaCredito', 'voidComprobante']) {
      expect(webRoles('invoices.emit'), handler).toEqual(rolesOf(handler));
    }
  });

  it('la configuración fiscal (emisores, puntos de venta y Libro IVA) = las rutas que modifican y descargan', () => {
    const handlers = [
      'createIssuer',
      'updateIssuer',
      'deleteIssuer',
      'verifyDelegation',
      'syncPdv',
      'createPdv',
      'deletePdv',
      'listLibroIva',
      'generateLibroIva',
      'downloadLibroIva',
    ];
    for (const handler of handlers) expect(webRoles('fiscal.configure'), handler).toEqual(rolesOf(handler));
  });

  it('lo que la pantalla fiscal lee lo puede leer todo rol que la ve', () => {
    for (const handler of ['listIssuers', 'listPdv', 'getEnvironment']) {
      const allowed = rolesOf(handler);
      for (const role of webRoles('fiscal.configure')) expect(allowed, `${handler} para ${role}`).toContain(role);
    }
  });

  it('el certificado (ver, subir, cambiar de ambiente) es solo del Admin, como en la API', () => {
    for (const handler of ['getCertificate', 'uploadCertificate', 'deleteCertificate', 'setCertificateEnvironment', 'presentLibroIva']) {
      expect(webRoles('fiscal.certificate'), handler).toEqual(rolesOf(handler));
    }
    expect(webRoles('fiscal.certificate')).toEqual(['Admin']);
    // la pestaña del certificado nunca se muestra a quien no ve la pantalla fiscal
    for (const role of webRoles('fiscal.certificate')) expect(webRoles('fiscal.configure')).toContain(role);
  });
});
