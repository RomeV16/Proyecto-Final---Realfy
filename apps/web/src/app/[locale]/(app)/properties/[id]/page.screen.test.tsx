// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { renderEsWithQuery } from '@/components/index-data/test-utils';

const { apiClient, auth, push, mounts } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  push: vi.fn(),
  mounts: { publication: 0 },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/properties/p-1',
  useParams: () => ({ id: 'p-1' }),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('@/components/properties/property-form', () => ({
  PropertyForm: ({ onCancel, onSuccess }: { onCancel: () => void; onSuccess: () => void }) => (
    <div>
      <p>Formulario de edición</p>
      <button onClick={onCancel}>Cancelar edición</button>
      <button onClick={onSuccess}>Guardar edición</button>
    </div>
  ),
}));
vi.mock('@/components/properties/property-media-upload', () => ({
  PropertyMediaUpload: () => <div>Carga de fotos</div>,
}));
vi.mock('@/components/properties/property-valuations', () => ({
  PropertyValuations: ({ canEdit }: { canEdit: boolean }) => (
    <div>{canEdit ? 'Tasaciones editables' : 'Tasaciones de lectura'}</div>
  ),
}));

vi.mock('@/components/properties/property-services', () => ({
  PropertyServices: ({ propertyId }: { propertyId: string }) => <div>Servicios de {propertyId}</div>,
}));

vi.mock('@/components/listings/property-publication', async () => {
  const { useEffect } = await import('react');
  return {
    PropertyPublication: ({ propertyId }: { propertyId: string }) => {
      useEffect(() => {
        mounts.publication += 1;
      }, []);
      return <div>Publicación de {propertyId}</div>;
    },
  };
});

vi.mock('@/components/keys/property-keys-card', () => ({
  PropertyKeysCard: ({ propertyId }: { propertyId: string }) => <div>Llaves de {propertyId}</div>,
}));
vi.mock('@/components/sales/property-sales-card', () => ({
  PropertySalesCard: ({ property }: { property: { id: string } }) => <div>Ventas de {property.id}</div>,
}));

import { ApiRequestError } from '@/lib/api-client';
import { TransitionPropertyStateSchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import PropertyDetailPage from './page';

function property(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p-1',
    title: 'Depto de prueba',
    description: 'Luminoso departamento de prueba',
    type: 'Departamento',
    street: 'Calle Falsa',
    number: '123',
    floor: '4',
    apartment: 'B',
    city: 'Ciudad Prueba',
    province: 'Provincia Prueba',
    zipCode: '1000',
    country: 'Argentina',
    latitude: -34.60371,
    longitude: -58.38157,
    area: 55,
    rooms: 3,
    bedrooms: 2,
    bathrooms: 1,
    garages: 1,
    age: 10,
    orientation: 'Norte',
    price: '90000',
    currency: 'USD',
    amenities: ['Pileta', 'Amenidad inventada'],
    isActive: true,
    operations: [
      { id: 'op-1', operationType: 'Alquiler', state: 'Disponible', price: '100000', currency: 'ARS' },
      { id: 'op-2', operationType: 'Venta', state: 'Borrador', price: null, currency: 'USD' },
    ],
    media: [],
    priceHistory: [],
    personRoles: [
      {
        id: 'pr-1',
        role: 'Inquilino',
        person: { id: 'pe-1', firstName: 'Luis', lastName: 'Inventado', phone: '1111', email: 'luis@prueba.test' },
      },
      {
        id: 'pr-2',
        role: 'Propietario',
        person: { id: 'pe-2', firstName: 'Marta', lastName: 'Ficticia' },
      },
    ],
    createdAt: '2026-11-01T15:00:00.000Z',
    updatedAt: '2026-11-02T15:00:00.000Z',
    ...overrides,
  };
}

function mockApi(get: () => unknown, other?: (path: string, init?: { method?: string }) => unknown) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method && other) return Promise.resolve().then(() => other(path, init));
    if (path === '/properties/p-1') return Promise.resolve().then(get);
    return Promise.resolve({});
  });
}

const norm = (s: string | null) => (s ?? '').replaceAll('\u00a0', ' ');

async function renderPage() {
  renderEsWithQuery(<PropertyDetailPage />);
  await screen.findByRole('heading', { name: 'Depto de prueba' });
  return userEvent.setup();
}

/** Responde en el diálogo de confirmación compartido. */
async function answerDialog(user: Awaited<ReturnType<typeof renderPage>>, label: string) {
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label }));
}

describe('PropertyDetailPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    auth.role = 'Admin';
  });

  it('muestra el precio de la operación, fechas y datos de la ficha', async () => {
    mockApi(() => property());
    await renderPage();
    expect(norm(document.body.textContent)).toContain('$ 100.000');
    expect(norm(document.body.textContent)).toContain('01 de nov de 2026');
    expect(screen.getByText('-34.60371, -58.38157')).toBeInTheDocument();
    expect(screen.getAllByText(/Calle Falsa 123, Piso 4, Depto\. B/).length).toBeGreaterThan(0);
    expect(screen.getByText('Amenidad inventada')).toBeInTheDocument();
    expect(screen.getByText('Luminoso departamento de prueba')).toBeInTheDocument();
    expect(screen.getByText('55 m²')).toBeInTheDocument();
  });

  it('el precio de referencia sirve cuando la operación no fija uno', async () => {
    mockApi(() => property());
    await renderPage();
    expect(norm(document.body.textContent)).toMatch(/US\$\s?90\.000/);
  });

  it('los vinculados enlazan con prefijo de idioma y se ordenan por rol', async () => {
    mockApi(() => property());
    await renderPage();
    const link = screen.getAllByRole('link', { name: /Luis Inventado/ })[0];
    expect(link.getAttribute('href')).toBe('/es/persons/pe-1');
    expect(screen.getByRole('link', { name: 'Volver a propiedades' }).getAttribute('href')).toBe(
      '/es/properties',
    );
    expect(screen.getAllByText('luis@prueba.test')[0]).toBeInTheDocument();
    const names = screen.getAllByText(/Marta Ficticia|Luis Inventado/).map((n) => n.textContent);
    expect(names[0]).toContain('Marta');
  });

  it.each(['Admin', 'Gerente'])('%s ve Editar y Eliminar', async (role) => {
    auth.role = role;
    mockApi(() => property());
    await renderPage();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeInTheDocument();
    expect(screen.getByText('Tasaciones editables')).toBeInTheDocument();
    expect(screen.getByText('Carga de fotos')).toBeInTheDocument();
  });

  it('Ventas edita pero no elimina', async () => {
    auth.role = 'Ventas';
    mockApi(() => property());
    await renderPage();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it.each(['Lectura', 'Soporte', 'Liquidaciones'])('%s no ve acciones ni transiciones', async (role) => {
    auth.role = role;
    mockApi(() => property());
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(screen.queryByText('Mover a')).not.toBeInTheDocument();
    expect(screen.queryByText('Carga de fotos')).not.toBeInTheDocument();
    expect(screen.getByText('Tasaciones de lectura')).toBeInTheDocument();
  });

  it('CP-2157 — la ficha no ofrece a mano Alquilado, Ocupado ni Vendido', async () => {
    mockApi(() =>
      property({
        operations: [
          { id: 'op-1', operationType: 'Alquiler', state: 'Reservado', price: '100000', currency: 'ARS' },
          { id: 'op-2', operationType: 'Venta', state: 'Reservado', price: null, currency: 'USD' },
        ],
      }),
    );
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Alquilado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vendido' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Disponible' }).length).toBeGreaterThan(0);
  });

  it('CP-2096 — cambia el estado de una operación', async () => {
    mockApi(
      () => property(),
      () => ({}),
    );
    const user = await renderPage();
    const before = screen.getAllByText('Reservado').length;
    await user.click(screen.getAllByRole('button', { name: 'Reservado' })[0]);
    expect(apiClient).toHaveBeenCalledWith(
      '/properties/p-1/operations/op-1/state',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ toState: 'Reservado' }) }),
    );
    // CP-2096: el cuerpo real cumple el esquema que valida la API (que suma el id de la operación de la ruta).
    const body = sentBody(apiClient.mock.calls, '/properties/p-1/operations/op-1/state', 'PATCH');
    expectValidBody(TransitionPropertyStateSchema, { ...body, operationId: '2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11' });
    await waitFor(() => expect(screen.getAllByText('Reservado').length).toBeGreaterThan(0));
    expect(before).toBeGreaterThan(0);
  });

  it('si la transición falla con la API muestra su mensaje', async () => {
    mockApi(
      () => property(),
      () => {
        throw new ApiRequestError(400, 'X', 'Transición rechazada');
      },
    );
    const user = await renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Reservado' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Transición rechazada');
  });

  it('si la transición falla sin código muestra el mensaje genérico', async () => {
    mockApi(
      () => property(),
      () => {
        throw new Error('red');
      },
    );
    const user = await renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Reservado' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cambiar el estado');
  });

  it('CP-2117 — eliminar pide confirmación con el diálogo compartido y vuelve al listado', async () => {
    mockApi(
      () => property(),
      () => ({}),
    );
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByText('¿Estás seguro de eliminar esta propiedad?')).toBeInTheDocument();
    await answerDialog(user, 'Cancelar');
    expect(apiClient).not.toHaveBeenCalledWith('/properties/p-1', { method: 'DELETE' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/properties'));
    expect(apiClient).toHaveBeenCalledWith('/properties/p-1', { method: 'DELETE' });
  });

  it('eliminar con contratos activos muestra el motivo y enlaza los contratos', async () => {
    mockApi(
      () => property(),
      () => {
        throw new ApiRequestError(409, 'PROPERTY_HAS_ACTIVE_CONTRACTS', 'x', {
          contracts: [{ id: 'c-7', status: 'Activo', property: 'Depto de prueba' }],
        });
      },
    );
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByRole('alert')).toHaveTextContent(/contratos abiertos/);
    expect(screen.getByRole('link', { name: /Depto de prueba · Activo/ }).getAttribute('href')).toBe('/es/contracts/c-7');
    expect(push).not.toHaveBeenCalled();
  });

  it('otro fallo al eliminar muestra el error genérico', async () => {
    mockApi(
      () => property(),
      () => {
        throw new Error('boom');
      },
    );
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByText('No se pudo eliminar la propiedad')).toBeInTheDocument();
  });

  it('entra y sale del modo edición', async () => {
    mockApi(() => property());
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(screen.getByText('Formulario de edición')).toBeInTheDocument();
    expect(screen.getByText('Editar propiedad')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar edición' }));
    expect(screen.getByText('Detalle de propiedad')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    await user.click(screen.getByRole('button', { name: 'Guardar edición' }));
    await waitFor(() => expect(screen.getByText('Detalle de propiedad')).toBeInTheDocument());
  });

  it('la ficha trae la tarjeta de publicación de la propiedad', async () => {
    mockApi(() => property());
    await renderPage();
    expect(await screen.findByText('Publicación de p-1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Publicación' })).toBeInTheDocument();
  });

  it('una ficha mínima muestra los estados vacíos', async () => {
    mockApi(() =>
      property({
        description: undefined,
        street: undefined,
        number: undefined,
        floor: undefined,
        apartment: undefined,
        city: undefined,
        province: undefined,
        zipCode: undefined,
        country: undefined,
        latitude: null,
        longitude: null,
        area: undefined,
        rooms: undefined,
        bedrooms: undefined,
        bathrooms: undefined,
        garages: undefined,
        age: undefined,
        orientation: undefined,
        price: undefined,
        amenities: [],
        operations: [],
        personRoles: [],
      }),
    );
    await renderPage();
    expect(screen.getByText('Sin descripción cargada')).toBeInTheDocument();
    expect(screen.getByText('Sin amenidades cargadas')).toBeInTheDocument();
    expect(screen.getByText('Sin dirección')).toBeInTheDocument();
    expect(screen.getByText('Precio a consultar')).toBeInTheDocument();
    expect(screen.getByText('No hay personas vinculadas a esta propiedad')).toBeInTheDocument();
  });

  it('una propiedad inexistente muestra el estado vacío con enlace al listado', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(404, 'NF', 'no')));
    renderEsWithQuery(<PropertyDetailPage />);
    expect(await screen.findByText('Propiedad no encontrada')).toBeInTheDocument();
    const back = screen.getAllByRole('link', { name: /Volver a propiedades/ });
    expect(back.every((l) => l.getAttribute('href') === '/es/properties')).toBe(true);
    expect(within(document.body).getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('CP-2107 — un error de red al cargar no se lee como "no existe": ofrece reintentar y recupera la ficha', async () => {
    let calls = 0;
    apiClient.mockImplementation((path: string) => {
      if (path !== '/properties/p-1') return Promise.resolve({});
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('red')) : Promise.resolve(property());
    });
    renderEsWithQuery(<PropertyDetailPage />);
    expect(await screen.findByText('No pudimos cargar la información.')).toBeInTheDocument();
    expect(screen.queryByText('Propiedad no encontrada')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Depto de prueba' })).toBeInTheDocument();
  });

  it('CP-2107 — sin permiso para ver la propiedad muestra el aviso de permiso', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(403, 'FORBIDDEN', 'Forbidden resource')));
    renderEsWithQuery(<PropertyDetailPage />);
    expect(await screen.findByText('Tu rol no tiene permiso para ver esto.')).toBeInTheDocument();
    expect(screen.queryByText('Propiedad no encontrada')).not.toBeInTheDocument();
  });

  it('CP-2118 — tras cambiar el estado de una operación la tarjeta de publicación vuelve a pedir sus avisos', async () => {
    mockApi(
      () => property(),
      () => ({}),
    );
    const user = await renderPage();
    const before = mounts.publication;
    await user.click(screen.getAllByRole('button', { name: 'Reservado' })[0]);
    await waitFor(() => expect(mounts.publication).toBeGreaterThan(before));
  });

  it('CP-2108 — tras cambiar el estado de una operación se vuelve a pedir el listado de propiedades', async () => {
    mockApi(
      () => property(),
      () => ({}),
    );
    const user = await renderPage();
    const spy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    await user.click(screen.getAllByRole('button', { name: 'Reservado' })[0]);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['properties'] }));
  });

  it('la sección Titulares lista los titulares y avisa, sin bloquear, si los porcentajes no suman 100', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path === '/properties/p-1') return Promise.resolve(property());
      if (path === '/properties/p-1/ownerships') {
        return Promise.resolve([
          { id: 'o-1', personId: 'pe-1', sharePct: '70.0000', title: 'Escritura', since: null, until: null, person: { id: 'pe-1', firstName: 'Ana', lastName: 'Titular' } },
        ]);
      }
      return Promise.resolve({});
    });
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Titulares' })).toBeInTheDocument();
    expect((await screen.findAllByText('Ana Titular')).length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('suman 70 %, no 100 %');
    expect(screen.getByRole('button', { name: 'Agregar titular' })).toBeEnabled();
  });

  it('sin permiso de edición la sección Titulares no ofrece agregar', async () => {
    auth.role = 'Lectura';
    apiClient.mockImplementation((path: string) => {
      if (path === '/properties/p-1') return Promise.resolve(property());
      if (path === '/properties/p-1/ownerships') return Promise.resolve([]);
      return Promise.resolve({});
    });
    await renderPage();
    expect(await screen.findByText('No hay titulares cargados')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar titular' })).not.toBeInTheDocument();
  });
});

describe('PropertyDetailPage eliminada (CP-1759, CP-1773)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    auth.role = 'Admin';
  });

  it('una propiedad eliminada muestra el aviso, la marca y no ofrece editar ni eliminar', async () => {
    mockApi(() => property({ deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Gerente Prueba' } }));
    await renderPage();
    expect(screen.getByText('Registro eliminado: se muestra solo para consulta y no se puede modificar.')).toBeInTheDocument();
    expect(screen.getByText(/por Gerente Prueba/)).toBeInTheDocument();
    expect(screen.getByText('Eliminada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it('una baja bloqueada por tickets abiertos muestra el texto del código y el enlace a cada ticket', async () => {
    mockApi(
      () => property(),
      () => {
        throw new ApiRequestError(409, 'PROPERTY_HAS_OPEN_TICKETS', 'x', {
          items: [{ entity: 'Ticket', id: 't-1', label: 'Gotera', href: '/tickets/t-1' }],
        });
      },
    );
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByText(/la propiedad tiene tickets abiertos/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gotera' }).getAttribute('href')).toBe('/es/tickets/t-1');
  });
});

describe('CP-3111: restaurar una propiedad desde su ficha', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('restaurada vuelve a ofrecer editar y avisa que sus avisos quedaron pausados', async () => {
    let alive = false;
    mockApi(
      () => (alive ? property() : property({ deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Gerente Prueba' } })),
      (path) => {
        if (path !== '/properties/p-1/restore') return {};
        alive = true;
        return { propertyId: 'p-1', listingsPaused: [{ id: 'l1', portal: 'micrositio', operationType: 'Alquiler' }], parentDeleted: false };
      },
    );
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Restaurar Depto de prueba' }));
    await answerDialog(user, 'Restaurar');
    expect(await screen.findByText('Se restauró la propiedad.')).toBeInTheDocument();
    expect(screen.getByText(/Su aviso publicado quedó pausado/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument());
  });

  it('Ventas ve la propiedad eliminada sin Restaurar', async () => {
    auth.role = 'Ventas';
    mockApi(() => property({ deletedAt: '2026-11-20T15:00:00.000Z' }));
    await renderPage();
    expect(screen.queryByRole('button', { name: /^Restaurar/ })).not.toBeInTheDocument();
  });
});
