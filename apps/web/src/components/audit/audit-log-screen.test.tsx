// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery } from '@/components/index-data/test-utils';

const { apiClient, auth, access } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  access: { audit: true },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('@/lib/read-access', () => ({ useReadAccess: () => ({ audit: access.audit }) }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/configuracion/auditoria',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

import { AuditLogScreen } from './audit-log-screen';

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  action: 'UPDATE',
  entity: 'Contract',
  entityId: `ent-${id}`,
  createdAt: '2026-11-20T15:30:00.000Z',
  changes: { before: { rent: 100, city: 'Córdoba' }, after: { rent: 120, city: 'Córdoba' } },
  user: { id: 'u2', email: 'carla@correo.test', firstName: 'Carla', lastName: 'Ejemplo' },
  ...over,
});

function page(items: unknown[], over: Record<string, unknown> = {}) {
  return { items, total: items.length, page: 1, limit: 20, totalPages: 1, ...over };
}

function mockApi(items: unknown[] = [entry('a'), entry('b', { action: 'CREATE', entity: 'Lead', user: null, changes: { firstName: 'Ana', dni: null } })]) {
  apiClient.mockImplementation((path: string) => {
    if (path === '/audit-logs/entities') return Promise.resolve(['Contract', 'Lead']);
    if (path === '/users') return Promise.resolve([{ id: 'u2', firstName: 'Carla', lastName: 'Ejemplo' }]);
    if (path.startsWith('/audit-logs')) return Promise.resolve(page(items));
    return Promise.resolve({});
  });
}

const listCalls = () => apiClient.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith('/audit-logs?'));

/** La opción de un filtro de selección múltiple. */
const chip = (group: string, name: string | RegExp) => within(screen.getByRole('group', { name: group })).getByRole('button', { name });

describe('AuditLogScreen', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
    access.audit = true;
    window.history.replaceState(null, '', '/es/configuracion/auditoria');
  });

  it('CP-2215 — lista los registros con acción, entidad, persona y fecha', async () => {
    mockApi();
    renderEsWithQuery(<AuditLogScreen />);
    const list = await screen.findByRole('list', { name: 'Registro de auditoría' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Actualización')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Contrato')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Carla Ejemplo')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Creación')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Proceso automático')).toBeInTheDocument();
    expect(listCalls()[0]).toBe('/audit-logs?page=1&limit=20');
  });

  it('CP-2215 — el detalle muestra qué cambió, antes y después, sin los campos que no cambiaron', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEsWithQuery(<AuditLogScreen />);
    const [first] = await screen.findAllByRole('button', { name: 'Ver detalles' });
    await user.click(first);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /rent 100 120/ })).toBeInTheDocument();
    expect(within(table).queryByText('city')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ocultar detalles' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('los datos sueltos de una alta se listan con su valor y lo enmascarado queda vacío', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEsWithQuery(<AuditLogScreen />);
    const buttons = await screen.findAllByRole('button', { name: 'Ver detalles' });
    await user.click(buttons[1]);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /firstName Ana/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /dni —/ })).toBeInTheDocument();
  });

  it('CP-2216 — los filtros por entidad, acción, persona y fechas se mandan al servidor y se pueden limpiar', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEsWithQuery(<AuditLogScreen />);
    await screen.findByRole('list', { name: 'Registro de auditoría' });
    await screen.findByRole('button', { name: 'Contrato' });
    await user.click(chip('Entidad', 'Contrato'));
    await waitFor(() => expect(listCalls().at(-1)).toContain('entity=Contract'));
    await user.click(chip('Entidad', 'Contrato'));
    await user.click(chip('Entidad', 'Interesado'));
    await waitFor(() => expect(listCalls().at(-1)).toContain('entity=Lead'));
    await user.click(chip('Acción', 'Eliminación'));
    await waitFor(() => expect(listCalls().at(-1)).toContain('action=DELETE'));
    await screen.findByRole('button', { name: 'Carla Ejemplo' });
    await user.click(chip('Persona', 'Carla Ejemplo'));
    await waitFor(() => expect(listCalls().at(-1)).toContain('userId=u2'));
    await user.type(screen.getByLabelText('Desde'), '2026-11-01');
    await user.type(screen.getByLabelText('Hasta'), '2026-11-30');
    await waitFor(() => expect(listCalls().at(-1)).toContain('from=2026-11-01'));
    expect(listCalls().at(-1)).toContain('to=2026-11-30');
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(listCalls().at(-1)).toBe('/audit-logs?page=1&limit=20'));
  });

  it('pagina en el servidor', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path === '/audit-logs/entities' || path === '/users') return Promise.resolve([]);
      return Promise.resolve(page([entry('a')], { total: 45, totalPages: 3 }));
    });
    const user = userEvent.setup();
    renderEsWithQuery(<AuditLogScreen />);
    await screen.findByRole('list', { name: 'Registro de auditoría' });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(listCalls().at(-1)).toContain('page=2'));
  });

  it('si falla la carga avisa y reintenta; sin registros lo dice', async () => {
    let fail = true;
    apiClient.mockImplementation((path: string) => {
      if (path === '/audit-logs/entities' || path === '/users') return Promise.resolve([]);
      return fail ? Promise.reject(new Error('x')) : Promise.resolve(page([]));
    });
    renderEsWithQuery(<AuditLogScreen />);
    expect(await screen.findByText('No se pudo cargar el registro de auditoría')).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No hay registros de auditoría')).toBeInTheDocument();
  });

  it('sin resultados con filtros lo dice como filtrado', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path === '/audit-logs/entities' || path === '/users') return Promise.resolve([]);
      return Promise.resolve(page([]));
    });
    const user = userEvent.setup();
    renderEsWithQuery(<AuditLogScreen />);
    await screen.findByText('No hay registros de auditoría');
    await user.click(chip('Acción', 'Creación'));
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
  });

  it.each(['Ventas', 'Soporte', 'Marketing', 'Lectura'])('%s ve el aviso de falta de permiso y no consulta nada', async (role) => {
    auth.role = role;
    mockApi();
    renderEsWithQuery(<AuditLogScreen />);
    expect(await screen.findByText('No tenés permiso para ver la auditoría')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('si la política de lectura no deja leer la auditoría a ese rol, tampoco la ve', async () => {
    auth.role = 'Gerente';
    access.audit = false;
    mockApi();
    renderEsWithQuery(<AuditLogScreen />);
    expect(await screen.findByText('No tenés permiso para ver la auditoría')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('si fallan los filtros la lista sigue funcionando', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path === '/audit-logs/entities' || path === '/users') return Promise.reject(new Error('x'));
      return Promise.resolve(page([entry('a')]));
    });
    renderEsWithQuery(<AuditLogScreen />);
    expect(await screen.findByRole('list', { name: 'Registro de auditoría' })).toBeInTheDocument();
  });
});
