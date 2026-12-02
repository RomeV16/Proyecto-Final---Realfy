// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery as renderEs } from '../index-data/test-utils';

const { apiClient, apiBlob, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  apiBlob: vi.fn(),
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
  apiBlob: (...args: unknown[]) => apiBlob(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/properties',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('../import/export-buttons', () => ({ ExportButtons: () => <div>Exportar</div> }));

import { ApiRequestError } from '@/lib/api-client';
import { PropertyList, pickOperation } from './property-list';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

const items = [
  {
    id: 'p-1',
    title: 'Depto de prueba',
    type: 'Departamento',
    street: 'Calle Falsa',
    city: 'Ciudad Prueba',
    province: 'Provincia Prueba',
    area: 55,
    rooms: 3,
    bedrooms: 2,
    price: '90000',
    currency: 'USD',
    operations: [
      { id: 'op-1', operationType: 'Alquiler', state: 'Disponible', price: '100000', currency: 'ARS' },
    ],
    media: [{ id: 'm-1', url: 'https://archivos.prueba.test/f.jpg', thumbnailUrl: 'https://archivos.prueba.test/t.jpg', isPrimary: true, sortOrder: 0 }],
    isActive: true,
    createdAt: '2026-11-01T15:00:00.000Z',
  },
  {
    id: 'p-2',
    title: 'Casa sin fotos',
    type: 'Casa',
    price: '250000',
    currency: 'USD',
    operations: [],
    media: [],
    isActive: true,
    createdAt: '2026-11-01T15:00:00.000Z',
  },
  {
    id: 'p-3',
    title: 'Local sin precio',
    type: 'Local',
    operations: [{ id: 'op-3', operationType: 'Venta', state: 'Borrador' }],
    media: [{ id: 'm-3', url: 'https://archivos.prueba.test/g.jpg', thumbnailUrl: 'https://archivos.prueba.test/g-t.jpg', isPrimary: false, sortOrder: 0 }],
    isActive: true,
    createdAt: '2026-11-01T15:00:00.000Z',
  },
];

function page(over: Record<string, unknown> = {}) {
  return { items, total: 3, page: 1, limit: 12, totalPages: 1, ...over };
}

describe('PropertyList', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    apiClient.mockReset();
    auth.role = 'Admin';
  });


  it('la dirección lleva la altura y no repite la provincia cuando coincide con la ciudad', async () => {
    apiClient.mockResolvedValue({
      items: [{ ...items[0], number: '742', city: 'Urbe', province: 'Urbe' }],
      total: 1,
      page: 1,
      limit: 12,
      totalPages: 1,
    });
    renderEs(<PropertyList />);
    expect(await screen.findByText('Calle Falsa 742, Urbe')).toBeInTheDocument();
  });
  it('muestra tarjetas con precio de la operación, precio de ficha y avisos', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    expect(await screen.findByText('Depto de prueba')).toBeInTheDocument();
    const text = norm(document.body.textContent);
    expect(text).toContain('$ 100.000');
    expect(text).toMatch(/US\$\s?250\.000/);
    expect(screen.getByText('Precio a consultar')).toBeInTheDocument();
    expect(screen.getByText('Agregá fotos para publicarla')).toBeInTheDocument();
    expect(screen.getByText('Falta cargar el precio')).toBeInTheDocument();
    expect(screen.getByText('3 amb.')).toBeInTheDocument();
    expect(screen.getByText('2 dorm.')).toBeInTheDocument();
    expect(screen.getByText('55 m²')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/properties?page=1&limit=12');
  });

  it('CP-4409 — la portada de una foto del almacén cifrado se baja con la sesión como miniatura', async () => {
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    URL.createObjectURL = vi.fn(() => 'blob:portada');
    URL.revokeObjectURL = vi.fn();
    apiClient.mockResolvedValue(
      page({
        items: [{ ...items[0], media: [{ id: 'm-9', url: null, thumbnailUrl: null, fileId: 'f-9', isPrimary: true, sortOrder: 0 }] }],
        total: 1,
      }),
    );
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    await waitFor(() => expect(apiBlob).toHaveBeenCalledWith('/files/f-9?disposition=inline&variant=thumb'));
    // Con foto la tarjeta no pide cargar fotos.
    expect(screen.queryByText('Agregá fotos para publicarla')).toBeNull();
  });

  it('los enlaces de las fichas llevan el prefijo de idioma', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    const hrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(hrefs).toContain('/es/properties/p-1');
    expect(hrefs).toContain('/es/properties/new');
    expect(hrefs.every((h) => !h || h.startsWith('/es/'))).toBe(true);
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('%s ve Nueva propiedad', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    expect(screen.getByRole('link', { name: /Nueva propiedad/ })).toBeInTheDocument();
  });

  it.each(['Lectura', 'Soporte', 'Liquidaciones'])('%s no ve Nueva propiedad', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    expect(screen.queryByRole('link', { name: /Nueva propiedad/ })).not.toBeInTheDocument();
  });

  it('el estado vacío ofrece crear solo a quien puede', async () => {
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PropertyList />);
    expect(await screen.findByText('No hay propiedades')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Nueva propiedad/ }).length).toBeGreaterThan(1);
  });

  it('el estado vacío de un rol de lectura no ofrece crear', async () => {
    auth.role = 'Lectura';
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PropertyList />);
    expect(await screen.findByText('No hay propiedades')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Nueva propiedad/ })).not.toBeInTheDocument();
  });

  it('filtra por tipo, operación, estado y ciudad, y limpia', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    const user = userEvent.setup();
    const group = (name: string) => within(screen.getByRole('group', { name }));
    await user.click(group('Tipo').getByRole('button', { name: 'Casa' }));
    await user.click(group('Tipo').getByRole('button', { name: 'Local comercial' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('type=Casa%2CLocal')));
    await user.click(group('Operación').getByRole('button', { name: 'Alquiler' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('operationType=Alquiler')),
    );
    await user.click(group('Estado').getByRole('button', { name: 'Disponible' }));
    await user.click(group('Estado').getByRole('button', { name: 'Borrador' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('state=Borrador%2CDisponible')),
    );
    await user.type(screen.getByLabelText('Ciudad'), 'Rosario');
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('city=Rosario')),
    );
    expect(window.location.search).toContain('city=Rosario');
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/properties?page=1&limit=12'));
  });

  it('sin resultados con filtros muestra el vacío filtrado y permite limpiar', async () => {
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PropertyList />);
    await screen.findByText('No hay propiedades');
    const user = userEvent.setup();
    await user.click(within(screen.getByRole('group', { name: 'Tipo' })).getByRole('button', { name: 'Casa' }));
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    expect(
      screen.getByText('Ninguna propiedad coincide con los filtros.'),
    ).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Limpiar filtros' })[0]);
    expect(await screen.findByText('No hay propiedades')).toBeInTheDocument();
  });

  it('pagina hacia adelante y atrás', async () => {
    apiClient.mockResolvedValue(page({ total: 30, totalPages: 3 }));
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    const user = userEvent.setup();
    expect(screen.getByText('Mostrando 1-12 de 30')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('page=2')));
    expect(await screen.findByText('Mostrando 13-24 de 30')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('page=1')));
  });

  it('un error de la API se avisa con código y no se disfraza de lista vacía', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    apiClient.mockRejectedValue(new ApiRequestError(500, 'BOOM', 'falló'));
    renderEs(<PropertyList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('falló');
    expect(screen.getByRole('alert')).toHaveTextContent('BOOM');
    spy.mockRestore();
  });

  it('la búsqueda de texto espera a que se deje de escribir y viaja a la API', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PropertyList />);
    await screen.findByText('Depto de prueba');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Buscar'), 'belgrano');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/properties?page=1&limit=12&search=belgrano'));
    // Una sola consulta con el texto completo, no una por tecla.
    expect(apiClient.mock.calls.filter(([url]) => String(url).includes('search='))).toHaveLength(1);
  });

  it('CP-1499 — con el filtro de operación, la tarjeta muestra la operación que coincide y no la primera', async () => {
    const two = {
      ...items[0],
      id: 'p-9',
      title: 'Dos operaciones',
      operations: [
        { id: 'a', operationType: 'Alquiler', state: 'Disponible', price: '100000', currency: 'ARS' },
        { id: 'b', operationType: 'Venta', state: 'Reservada', price: '77000', currency: 'USD' },
      ],
    };
    apiClient.mockResolvedValue(page({ items: [two], total: 1 }));
    const { container } = renderEs(<PropertyList />);
    await screen.findByText('Dos operaciones');
    expect(norm(container.textContent)).toContain('100.000');
    await userEvent.setup().click(within(screen.getByRole('group', { name: 'Operación' })).getByRole('button', { name: 'Venta' }));
    await waitFor(() => expect(norm(container.textContent)).toContain('77.000'));
    expect(pickOperation(two.operations, ['Venta'], [])?.id).toBe('b');
    expect(pickOperation(two.operations, [], ['Reservada'])?.id).toBe('b');
    expect(pickOperation(two.operations, ['Compra'], [])?.id).toBe('a');
    expect(pickOperation([], [], [])).toBeUndefined();
  });

  it('CP-1500 — el error de carga ofrece reintentar', async () => {
    apiClient.mockRejectedValueOnce(new Error('red')).mockResolvedValue(page());
    renderEs(<PropertyList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('red');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Depto de prueba')).toBeInTheDocument();
  });

  it('un fallo que no es de la API también se avisa', async () => {
    apiClient.mockRejectedValue(new Error('red'));
    renderEs(<PropertyList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('red');
  });
});
