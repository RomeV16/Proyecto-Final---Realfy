// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '@/components/index-data/test-utils';

const { auth, nav } = vi.hoisted(() => ({ auth: { role: 'Ventas' as string | null }, nav: { path: '/pagos' } }));

vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: auth.role ? { role: auth.role } : null }),
  useOptionalAuth: () => ({ user: auth.role ? { role: auth.role } : null }),
}));
vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  usePathname: () => nav.path,
}));

import { RouteGuard } from './route-guard';

function open(path: string, role: string | null) {
  nav.path = path;
  auth.role = role;
  return renderEs(
    <RouteGuard>
      <p>Contenido de la pantalla</p>
    </RouteGuard>,
  );
}

describe('RouteGuard', () => {
  beforeEach(() => {
    nav.path = '/pagos';
    auth.role = 'Ventas';
  });

  it.each([
    ['/pagos', 'Ventas'],
    ['/pagos', 'Soporte'],
    ['/pagos', 'Marketing'],
    ['/import', 'Ventas'],
    ['/import', 'Lectura'],
    ['/configuracion/auditoria', 'Ventas'],
    ['/configuracion/plantillas-de-correo', 'Ventas'],
    ['/configuracion/usuarios', 'Ventas'],
  ])('CP-2196 — %s no se abre con el rol %s: ve el aviso de falta de permiso', (path, role) => {
    open(path, role);
    expect(screen.getByText('No tenés permiso para ver esta pantalla')).toBeInTheDocument();
    expect(screen.queryByText('Contenido de la pantalla')).not.toBeInTheDocument();
  });

  it.each([
    ['/pagos', 'Admin'],
    ['/pagos', 'Liquidaciones'],
    ['/pagos', 'Lectura'],
    ['/import', 'Gerente'],
    ['/configuracion/auditoria', 'Gerente'],
    ['/configuracion/plantillas-de-correo', 'Marketing'],
    ['/properties', 'Lectura'],
    ['/leads/abc', 'Ventas'],
  ])('%s se abre con el rol %s', (path, role) => {
    open(path, role);
    expect(screen.getByText('Contenido de la pantalla')).toBeInTheDocument();
  });

  it('sin sesión cargada no bloquea: lo decide el ingreso', () => {
    open('/pagos', null);
    expect(screen.getByText('Contenido de la pantalla')).toBeInTheDocument();
  });
});
