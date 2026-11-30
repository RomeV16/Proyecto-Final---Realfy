// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery as renderEs } from '@/components/index-data/test-utils';

const { apiClient, auth, push } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  push: vi.fn(),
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
  usePathname: () => '/es/providers/pv-1',
  useParams: () => ({ id: 'pv-1' }),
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

import { ApiRequestError } from '@/lib/api-client';
import { UpdateProviderProfileSchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import ProviderDetailPage from './page';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

function provider(over: Record<string, unknown> = {}) {
  return {
    id: 'pv-1',
    firstName: 'Tomás',
    lastName: 'Plomero',
    email: 'tomas@prueba.test',
    phone: '1155550000',
    notes: 'Nota del contacto',
    isActive: true,
    providerProfile: {
      id: 'pf-1',
      rubros: ['Plomería', 'Gas'],
      coverageZones: ['Zona Norte'],
      isActive: true,
      notes: 'Nota del perfil',
    },
    createdAt: '2026-11-01T15:00:00.000Z',
    updatedAt: '2026-11-15T15:00:00.000Z',
    ...over,
  };
}

describe('ProviderDetailPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    auth.role = 'Admin';
  });

  it('muestra la ficha con rubros, zonas, notas del perfil y fechas largas', async () => {
    apiClient.mockResolvedValue(provider());
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByRole('heading', { name: 'Tomás Plomero' })).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/providers/pv-1');
    expect(screen.getByText('Plomería')).toBeInTheDocument();
    expect(screen.getByText('Gas')).toBeInTheDocument();
    expect(screen.getByText('Zona Norte')).toBeInTheDocument();
    expect(screen.getByText('Nota del perfil')).toBeInTheDocument();
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByText('TP')).toBeInTheDocument();
    const text = (document.body.textContent ?? '').replaceAll(' ', ' ');
    expect(text).toMatch(/01 de noviembre de 2026/i);
    expect(text).toMatch(/15 de noviembre de 2026/i);
    expect(screen.getByRole('link', { name: 'tomas@prueba.test' }).getAttribute('href')).toBe(
      'mailto:tomas@prueba.test',
    );
    expect(screen.getByRole('link', { name: '1155550000' }).getAttribute('href')).toBe('tel:1155550000');
    expect(screen.getByRole('link', { name: 'Volver a proveedores' }).getAttribute('href')).toBe(
      '/es/providers',
    );
  });

  it('sin perfil usa el estado y las notas del contacto y muestra los vacíos', async () => {
    apiClient.mockResolvedValue(
      provider({ providerProfile: null, isActive: false, email: null, phone: null }),
    );
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByText('Inactivo')).toBeInTheDocument();
    expect(screen.getByText('Nota del contacto')).toBeInTheDocument();
    expect(screen.getByText('Sin rubros cargados.')).toBeInTheDocument();
    expect(screen.getByText('Sin zonas de cobertura cargadas.')).toBeInTheDocument();
    expect(screen.getByText('Sin correo')).toBeInTheDocument();
    expect(screen.getByText('Sin teléfono')).toBeInTheDocument();
  });

  it('un perfil vacío e inactivo sin notas oculta la sección de notas', async () => {
    apiClient.mockResolvedValue(
      provider({
        notes: null,
        providerProfile: { id: 'pf-1', rubros: [], coverageZones: [], isActive: false, notes: null },
      }),
    );
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByText('Inactivo')).toBeInTheDocument();
    expect(screen.getByText('Sin rubros cargados.')).toBeInTheDocument();
    expect(screen.queryByText('Notas')).not.toBeInTheDocument();
  });

  it('un proveedor inexistente muestra el estado vacío con enlace', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(404, 'NF', 'no'));
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByText('Proveedor no encontrado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a proveedores' }).getAttribute('href')).toBe(
      '/es/providers',
    );
  });

  it('CP-2110 — un error de carga que no es 404 ofrece reintentar y no dice que el proveedor no existe', async () => {
    apiClient.mockRejectedValueOnce(new Error('red')).mockResolvedValue(provider());
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByText('No pudimos cargar la información.')).toBeInTheDocument();
    expect(screen.queryByText('Proveedor no encontrado')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Tomás Plomero' })).toBeInTheDocument();
  });

  it('CP-2110 — sin permiso muestra el aviso de permiso', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(403, 'FORBIDDEN', 'Forbidden resource'));
    renderEs(<ProviderDetailPage />);
    expect(await screen.findByText('Tu rol no tiene permiso para ver esto.')).toBeInTheDocument();
  });

  it.each(['Lectura', 'Soporte', 'Liquidaciones'])('CP-2111 — %s no ve editar, pausar ni eliminar', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(provider());
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pausar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it('CP-2111 — Ventas edita y pausa pero no elimina (igual que la API)', async () => {
    auth.role = 'Ventas';
    apiClient.mockResolvedValue(provider());
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    expect(screen.getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it('CP-2112 — edita los datos, los rubros y las zonas; el cuerpo cumple el esquema y vaciar el correo manda null', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation((_path: string, init?: { method?: string }) =>
      Promise.resolve(init?.method === 'PATCH' ? {} : provider()),
    );
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(screen.getByRole('heading', { name: 'Editar proveedor' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Rubros/)).toHaveValue('Plomería, Gas');
    await user.clear(screen.getByLabelText(/^Rubros/));
    await user.type(screen.getByLabelText(/^Rubros/), 'Electricidad');
    await user.clear(screen.getByLabelText(/^Zonas de cobertura/));
    await user.type(screen.getByLabelText(/^Zonas de cobertura/), 'Zona Sur, Centro');
    await user.clear(screen.getByLabelText(/^Correo electrónico/));
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    await waitFor(() => expect(apiClient.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(true));
    const body = sentBody(apiClient.mock.calls, '/providers/pv-1', 'PATCH');
    expect(body).toMatchObject({
      firstName: 'Tomás',
      rubros: ['Electricidad'],
      coverageZones: ['Zona Sur', 'Centro'],
      email: null,
    });
    expectValidBody(UpdateProviderProfileSchema, body);
    // Vuelve a la ficha y la pide de nuevo.
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeInTheDocument();
  });

  it('CP-2112 — exige al menos un rubro y una zona antes de guardar y Cancelar vuelve sin guardar', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue(provider());
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    await user.clear(screen.getByLabelText(/^Rubros/));
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(screen.getByText(/Completá el nombre, el apellido, al menos un rubro/)).toBeInTheDocument();
    expect(apiClient.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeInTheDocument();
  });

  it('CP-2113 — pausa y reanuda al proveedor con isActive y refresca la ficha', async () => {
    const user = userEvent.setup();
    let active = true;
    apiClient.mockImplementation((_path: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'PATCH') {
        active = JSON.parse(init.body ?? '{}').isActive;
        return Promise.resolve({});
      }
      return Promise.resolve(provider({ providerProfile: { ...provider().providerProfile, isActive: active } }));
    });
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Pausar' }));
    expect(await screen.findByRole('button', { name: 'Reanudar' })).toBeInTheDocument();
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
    const pause = sentBody(apiClient.mock.calls, '/providers/pv-1', 'PATCH');
    expect(pause).toEqual({ isActive: false });
    expectValidBody(UpdateProviderProfileSchema, pause);
    await user.click(screen.getByRole('button', { name: 'Reanudar' }));
    expect(await screen.findByRole('button', { name: 'Pausar' })).toBeInTheDocument();
    expect(screen.getByText('Activo')).toBeInTheDocument();
  });

  it('CP-2113 — un error al pausar se muestra', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation((_path: string, init?: { method?: string }) =>
      init?.method === 'PATCH' ? Promise.reject(new ApiRequestError(500, 'X', 'No se pudo')) : Promise.resolve(provider()),
    );
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Pausar' }));
    expect(await screen.findByText('No se pudo')).toBeInTheDocument();
  });

  it('CP-2114 — elimina al proveedor con confirmación y vuelve al listado', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation((_path: string, init?: { method?: string }) =>
      Promise.resolve(init?.method === 'DELETE' ? { deleted: true } : provider()),
    );
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('¿Eliminar este proveedor? Si solo es proveedor, se da de baja a la persona; si tiene otros roles, solo deja de ser proveedor y la persona sigue activa. La baja queda registrada.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalledWith('/providers/pv-1', { method: 'DELETE' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/providers/pv-1', { method: 'DELETE' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/providers'));
  });

  it('CP-2114 — si la baja está bloqueada por contratos abiertos lo informa y enlaza cada contrato', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation((_path: string, init?: { method?: string }) =>
      init?.method === 'DELETE'
        ? Promise.reject(
            new ApiRequestError(409, 'PERSON_HAS_OPEN_CONTRACTS', 'No se puede eliminar', {
              contracts: [{ id: 'c-1', status: 'Activo', property: 'Depto de prueba' }],
            }),
          )
        : Promise.resolve(provider()),
    );
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByRole('link', { name: /Depto de prueba/ })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('CP-2152 — si la baja la bloquean trabajos abiertos los lista con enlace al ticket', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation((_path: string, init?: { method?: string }) =>
      init?.method === 'DELETE'
        ? Promise.reject(
            new ApiRequestError(409, 'PROVIDER_HAS_OPEN_WORK', 'x', {
              items: [{ entity: 'Ticket', id: 't-1', label: 'Pérdida de agua', href: '/tickets/t-1' }],
            }),
          )
        : Promise.resolve(provider()),
    );
    renderEs(<ProviderDetailPage />);
    await screen.findByRole('heading', { name: 'Tomás Plomero' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('el proveedor tiene tickets abiertos o presupuestos pendientes');
    const link = screen.getByRole('link', { name: /Pérdida de agua/ });
    expect(link.getAttribute('href')).toBe('/es/tickets/t-1');
    expect(push).not.toHaveBeenCalled();
  });
});

describe('ProviderDetailPage eliminado (CP-1776)', () => {
  it('muestra el aviso de eliminado, la marca en lugar de Activo y sin enlaces de contacto', async () => {
    apiClient.mockResolvedValue(
      provider({ deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Gerente Prueba' } }),
    );
    renderEs(<ProviderDetailPage />);
    expect(
      await screen.findByText('Registro eliminado: se muestra solo para consulta y no se puede modificar.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/por Gerente Prueba/)).toBeInTheDocument();
    expect(screen.getByText('Proveedor eliminado')).toBeInTheDocument();
    expect(screen.queryByText('Activo')).not.toBeInTheDocument();
    expect(screen.getByText('tomas@prueba.test').closest('a')).toBeNull();
    expect(screen.getByText('1155550000').closest('a')).toBeNull();
  });
});

describe('CP-3113: restaurar un proveedor desde su ficha', () => {
  it('restaurado avisa si quedó pausado y deja de mostrar el aviso de eliminado', async () => {
    let alive = false;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST' && path === '/providers/pv-1/restore') {
        alive = true;
        return Promise.resolve({ personId: 'pv-1', personRestored: true, profileRestored: true, profilePaused: true });
      }
      return Promise.resolve(alive ? provider() : provider({ deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Gerente Prueba' } }));
    });
    renderEs(<ProviderDetailPage />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: /^Restaurar / }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    expect(await screen.findByText('Se restauró el proveedor.')).toBeInTheDocument();
    expect(screen.getByText('Quedó pausado; reactivalo si corresponde.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/solo para consulta/)).not.toBeInTheDocument());
  });
});
