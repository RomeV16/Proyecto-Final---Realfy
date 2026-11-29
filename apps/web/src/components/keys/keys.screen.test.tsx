// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery } from '../index-data/test-utils';
import type { KeyMovement, KeyOut, KeySet } from '@/lib/sales';

const { apiClient, auth, toastError } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' }, toastError: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() } }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { KeysOutList } from './keys-out-list';
import { PropertyKeysCard } from './property-keys-card';

const PROPERTY_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '55555555-5555-4555-8555-555555555555';

const movement = (over: Partial<KeyMovement> = {}): KeyMovement => ({
  id: 'mv-1',
  holder: 'Empleado',
  holderName: null,
  holderPerson: null,
  holderUser: { id: USER_ID, firstName: 'Vera', lastName: 'Vendedora' },
  reason: 'Visita con interesado',
  outAt: '2026-11-05T00:00:00.000Z',
  expectedReturnAt: '2026-11-08T00:00:00.000Z',
  returnedAt: null,
  notes: null,
  ...over,
});

const keySet = (over: Partial<KeySet> = {}): KeySet => ({
  id: 'k1',
  label: 'Principal',
  copies: 2,
  holder: 'Oficina',
  holderName: null,
  holderPerson: null,
  holderUser: null,
  location: 'Caja fuerte, gancho 4',
  isActive: true,
  overdue: false,
  daysOverdue: 0,
  openMovement: null,
  movements: [],
  ...over,
});

const writes = () => apiClient.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET');
const lastWrite = () => {
  const [path, init] = writes().at(-1)!;
  return { path: path as string, method: init.method as string, body: JSON.parse(init.body) };
};
const dialog = () => within(screen.getByRole('dialog'));

function setupCard(sets: KeySet[], role = 'Admin', staff = [{ id: USER_ID, firstName: 'Vera', lastName: 'Vendedora', status: 'active', email: 'v@x.test', role: 'Ventas' }]) {
  auth.role = role;
  apiClient.mockReset();
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (path === '/users') return staff;
    if (path === `/properties/${PROPERTY_ID}/keys` && !init?.method) return { items: sets };
    return {};
  });
  renderEsWithQuery(<PropertyKeysCard propertyId={PROPERTY_ID} />);
}

beforeEach(() => {
  apiClient.mockReset();
});

describe('Llaves de la propiedad', () => {
  it('muestra cada juego: en la oficina con su lugar y fuera con quién las tiene, desde cuándo y el atraso', async () => {
    setupCard([
      keySet(),
      keySet({
        id: 'k2',
        label: 'Cochera',
        copies: 1,
        holder: 'Empleado',
        holderUser: { id: USER_ID, firstName: 'Vera', lastName: 'Vendedora' },
        overdue: true,
        daysOverdue: 3,
        openMovement: movement(),
        movements: [movement(), movement({ id: 'mv-0', returnedAt: '2026-11-01T00:00:00.000Z', reason: null, holder: 'Tercero', holderUser: null, holderName: 'Plomero' })],
      }),
    ]);
    expect(await screen.findByText('Principal')).toBeInTheDocument();
    expect(screen.getByText('En la oficina')).toBeInTheDocument();
    expect(screen.getByText('Guardadas en: Caja fuerte, gancho 4')).toBeInTheDocument();
    expect(screen.getByText('2 copias')).toBeInTheDocument();
    expect(screen.getByText('Integrante del equipo: Vera Vendedora')).toBeInTheDocument();
    expect(screen.getByText('Atrasadas 3 días')).toBeInTheDocument();
    expect(screen.getByText('Historial (2)')).toBeInTheDocument();
    expect(screen.getByText(/sigue afuera/)).toBeInTheDocument();
    expect(screen.getByText(/Plomero/)).toBeInTheDocument();
  });

  it('sin juegos avisa y ofrece cargar uno', async () => {
    setupCard([]);
    expect(await screen.findByText('Todavía no hay llaves cargadas para esta propiedad.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar juego de llaves' }));
    await screen.findByRole('dialog');
    await userEvent.type(dialog().getByLabelText(/^Nombre del juego/), 'Baulera');
    await userEvent.selectOptions(dialog().getByLabelText(/^Quién las tiene/), 'Propietario');
    await userEvent.type(dialog().getByLabelText(/^Nombre de quien las tiene/), 'Luis Locador');
    await userEvent.click(dialog().getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(lastWrite()).toMatchObject({
        path: `/properties/${PROPERTY_ID}/keys`,
        method: 'POST',
        body: { label: 'Baulera', copies: 1, holder: 'Propietario', holderName: 'Luis Locador', location: null },
      }),
    );
  });

  it('un juego en la oficina sale a un empleado con motivo y fecha de vuelta', async () => {
    setupCard([keySet()]);
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar salida' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(dialog().getByLabelText(/^Integrante del equipo/)).toBeInTheDocument());
    await userEvent.selectOptions(dialog().getByLabelText(/^Integrante del equipo/), USER_ID);
    await userEvent.type(dialog().getByLabelText(/^Para qué/), 'Visita');
    await userEvent.type(dialog().getByLabelText(/^Fecha en que deberían volver/), '2026-11-12');
    await userEvent.click(dialog().getByRole('button', { name: 'Registrar salida' }));
    await waitFor(() =>
      expect(lastWrite()).toMatchObject({
        path: '/keys/k1/check-out',
        method: 'POST',
        body: { holder: 'Empleado', holderUserId: USER_ID, reason: 'Visita', expectedReturnAt: '2026-11-12' },
      }),
    );
  });

  it('a un tercero se le anota el nombre; sin personal cargado el empleado también', async () => {
    setupCard([keySet()], 'Ventas', []);
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar salida' }));
    await screen.findByRole('dialog');
    await userEvent.type(dialog().getByLabelText(/^Nombre de quien las tiene/), 'Escribana Gómez');
    await userEvent.selectOptions(dialog().getByLabelText(/^Quién las tiene/), 'Tercero');
    await userEvent.click(dialog().getByRole('button', { name: 'Registrar salida' }));
    await waitFor(() => expect(lastWrite().body).toMatchObject({ holder: 'Tercero', holderName: 'Escribana Gómez', expectedReturnAt: null }));
  });

  it('la devolución cierra la salida y puede anotar dónde queda guardado', async () => {
    setupCard([keySet({ holder: 'Empleado', openMovement: movement() })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Registrar devolución' }));
    await screen.findByRole('dialog');
    await userEvent.type(dialog().getByLabelText(/^Dónde se guardan/), 'Gancho 5');
    await userEvent.click(dialog().getByRole('button', { name: 'Registrar devolución' }));
    await waitFor(() => expect(lastWrite()).toMatchObject({ path: '/keys/k1/check-in', method: 'POST', body: { location: 'Gancho 5' } }));
  });

  it('CP-2166 — las copias de un juego son un entero: «2,5» se rechaza y «3» se manda como 3', async () => {
    setupCard([keySet()]);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    await screen.findByRole('dialog');
    await userEvent.clear(dialog().getByLabelText(/^Copias/));
    await userEvent.type(dialog().getByLabelText(/^Copias/), '2,5');
    await userEvent.click(dialog().getByRole('button', { name: 'Guardar' }));
    expect(await dialog().findByText('Tiene que ser un número entero, sin decimales.')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
    await userEvent.clear(dialog().getByLabelText(/^Copias/));
    await userEvent.type(dialog().getByLabelText(/^Copias/), '3');
    await userEvent.click(dialog().getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(lastWrite()).toMatchObject({ path: '/keys/k1', method: 'PATCH', body: { copies: 3 } }));
  });

  it('CP-2137 — la fecha de salida propuesta es el día de Buenos Aires: de noche no es mañana', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T01:30:00Z'));
    try {
      setupCard([keySet()]);
      await userEvent.click(await screen.findByRole('button', { name: 'Registrar salida' }));
      await screen.findByRole('dialog');
      expect(dialog().getByLabelText(/^Fecha de salida/)).toHaveValue('2026-11-29');
    } finally {
      vi.useRealTimers();
    }
  });

  it('CP-2133 — edita el nombre, las copias y el lugar de un juego', async () => {
    setupCard([keySet()]);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    await screen.findByRole('dialog');
    await userEvent.clear(dialog().getByLabelText(/^Nombre del juego/));
    await userEvent.type(dialog().getByLabelText(/^Nombre del juego/), 'Cochera');
    await userEvent.clear(dialog().getByLabelText(/^Copias/));
    await userEvent.type(dialog().getByLabelText(/^Copias/), '3');
    await userEvent.clear(dialog().getByLabelText(/^Dónde se guardan/));
    await userEvent.click(dialog().getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(lastWrite()).toMatchObject({ path: '/keys/k1', method: 'PATCH', body: { label: 'Cochera', copies: 3, location: null } }),
    );
  });

  it('CP-2134 — da de baja un juego con confirmación y lo reactiva', async () => {
    setupCard([keySet()]);
    await userEvent.click(await screen.findByRole('button', { name: 'Dar de baja' }));
    expect(await screen.findByText(/¿Dar de baja el juego «Principal»\?/)).toBeInTheDocument();
    await userEvent.click(dialog().getByRole('button', { name: 'Cancelar' }));
    expect(writes()).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Dar de baja' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    await waitFor(() => expect(lastWrite()).toMatchObject({ path: '/keys/k1', method: 'PATCH', body: { isActive: false } }));

    setupCard([keySet({ isActive: false })]);
    await userEvent.click(await screen.findByRole('button', { name: 'Reactivar' }));
    await waitFor(() => expect(lastWrite()).toMatchObject({ path: '/keys/k1', method: 'PATCH', body: { isActive: true } }));
  });

  it('CP-2168 — un juego que está afuera no ofrece Dar de baja', async () => {
    setupCard([keySet({ holder: 'Empleado', openMovement: movement() })]);
    await screen.findByText('Principal');
    expect(screen.queryByRole('button', { name: 'Dar de baja' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument();
  });

  it('CP-2168 — si la API igual rechaza la baja (KEY_SET_OUT) el aviso sale en español', async () => {
    setupCard([keySet()]);
    apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'PATCH') {
        const { ApiRequestError } = await import('@/lib/api-client');
        throw new ApiRequestError(409, 'KEY_SET_OUT', 'Return the keys before deactivating the set');
      }
      if (path === `/properties/${PROPERTY_ID}/keys`) return { items: [keySet()] };
      return {};
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Dar de baja' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dar de baja' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('El juego de llaves está afuera: registrá su devolución antes de darlo de baja.'));
  });

  it('CP-2134 — Lectura no ve editar ni dar de baja', async () => {
    setupCard([keySet()], 'Lectura');
    await screen.findByText('Principal');
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dar de baja' })).not.toBeInTheDocument();
  });

  it('un juego dado de baja no ofrece movimientos y Lectura no puede cargar nada', async () => {
    setupCard([keySet({ isActive: false })], 'Lectura');
    expect(await screen.findByText('Dado de baja')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Registrar salida' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar juego de llaves' })).not.toBeInTheDocument();
  });

  it('Liquidaciones no ve las llaves', () => {
    setupCard([keySet()], 'Liquidaciones');
    expect(screen.queryByText('Principal')).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });
});

const out = (over: Partial<KeyOut> = {}): KeyOut => ({
  ...movement(),
  overdue: false,
  daysOverdue: 0,
  keySet: { id: 'k2', label: 'Cochera', copies: 1, propertyId: PROPERTY_ID, property: { id: PROPERTY_ID, title: 'Depto Sintético', street: 'Calle Ficticia', number: '100' } },
  ...over,
});

function setupOut(items: KeyOut[], role = 'Admin') {
  auth.role = role;
  apiClient.mockReset();
  apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (path.startsWith('/keys/out')) return { items, total: items.length, page: 1, limit: 50, totalPages: 1 };
    if (path === '/users') return [];
    if (init?.method) return {};
    throw new Error(`ruta inesperada ${path}`);
  });
  renderEsWithQuery(<KeysOutList />);
}

describe('Llaves fuera', () => {
  it('lista las salidas con quién las tiene y marca las atrasadas', async () => {
    setupOut([out({ overdue: true, daysOverdue: 3 }), out({ id: 'mv-2', holderUser: null, holderName: 'Plomero', holder: 'Tercero', reason: null, expectedReturnAt: null })]);
    const staff = within(await screen.findByRole('region', { name: /Equipo/ }));
    expect(staff.getByText('Vera Vendedora')).toBeInTheDocument();
    expect(staff.getByText('Atrasadas 3 días')).toBeInTheDocument();
    expect(staff.getByText('Visita con interesado')).toBeInTheDocument();
    expect(staff.getByText('Juego Cochera · 1 copia')).toBeInTheDocument();
    expect(staff.getByRole('link', { name: 'Depto Sintético · Calle Ficticia 100' })).toHaveAttribute('href', `/properties/${PROPERTY_ID}`);
    const others = within(screen.getByRole('region', { name: /Terceros/ }));
    expect(others.getByText('Plomero')).toBeInTheDocument();
    expect(others.getByText('Sin fecha')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: /Inquilinos/ })).getByText('Nadie tiene llaves')).toBeInTheDocument();
    expect(screen.getByText('2 juegos fuera')).toBeInTheDocument();
    expect(screen.getByText(/1 atrasado/)).toBeInTheDocument();
  });

  it('sin llaves fuera explica dónde se registran las salidas', async () => {
    setupOut([]);
    expect(await screen.findByText('No hay llaves fuera')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a propiedades' })).toHaveAttribute('href', '/properties');
    await userEvent.click(screen.getByRole('button', { name: 'Solo atrasadas' }));
    expect(await screen.findByText('No hay llaves atrasadas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver todas' }));
    expect(await screen.findByText('No hay llaves fuera')).toBeInTheDocument();
  });

  it('los filtros viajan a la API', async () => {
    setupOut([out()]);
    await screen.findByText('Vera Vendedora');
    await userEvent.click(screen.getByRole('button', { name: 'Solo atrasadas' }));
    await waitFor(() => {
      const last = apiClient.mock.calls.filter(([path]) => String(path).startsWith('/keys/out')).at(-1)![0] as string;
      expect(last).toContain('overdue=true');
    });
    expect(screen.getByRole('button', { name: 'Solo atrasadas' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('registra la devolución desde la lista', async () => {
    setupOut([out()]);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Registrar devolución' }))[0]);
    await screen.findByRole('dialog');
    await userEvent.click(dialog().getByRole('button', { name: 'Registrar devolución' }));
    await waitFor(() => expect(lastWrite()).toMatchObject({ path: '/keys/k2/check-in', method: 'POST' }));
  });

  it('Lectura ve la lista sin el botón de devolución; sin permiso avisa', async () => {
    setupOut([out()], 'Lectura');
    await screen.findByText('Vera Vendedora');
    expect(screen.queryByRole('button', { name: 'Registrar devolución' })).not.toBeInTheDocument();
  });

  it('Liquidaciones no entra', () => {
    setupOut([], 'Liquidaciones');
    expect(screen.getByText('No tenés permiso para ver las llaves.')).toBeInTheDocument();
  });
});
