// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs, renderEsWithQuery } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/persons',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('../import/export-buttons', () => ({ ExportButtons: () => <div>Exportar</div> }));

import { PersonList } from '@/components/persons/person-list';
import { PropertyList } from '@/components/properties/property-list';
import { LeadList } from '@/components/leads/lead-list';
import ProviderListPage from '@/app/[locale]/(app)/providers/page';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

const user = () => userEvent.setup({ delay: null });
const deleted = { deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u1', name: 'Ada Admin' } };
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, limit: 20, totalPages: 1 });

/** Rutas pedidas (sin el dominio) para ver qué filtro viajó. */
const calls = () => apiClient.mock.calls.map((c) => String(c[0]));

/** Restaura la fila con nombre `name` desde la vista de eliminados y espera el pedido. */
async function restoreRow(name: string, path: string) {
  await user().click(await screen.findByRole('button', { name: `Restaurar ${name}` }));
  await user().click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
  await waitFor(() => expect(apiClient).toHaveBeenCalledWith(path, { method: 'POST' }));
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  apiClient.mockReset();
  auth.role = 'Admin';
});

describe('CP-3109: «Activos / Eliminados» en los cuatro listados', () => {
  it('personas: la vista de eliminados pide deleted=only, marca a la unida y restaura la otra', async () => {
    apiClient.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return { personId: 'pe-1' };
      if (path.includes('deleted=only')) {
        return page([
          { id: 'pe-1', firstName: 'Luis', lastName: 'Borrado', roles: [], isActive: false, createdAt: '2026-11-01T00:00:00Z', ...deleted },
          {
            id: 'pe-2',
            firstName: 'Ana',
            lastName: 'Bis',
            roles: [],
            isActive: false,
            createdAt: '2026-11-01T00:00:00Z',
            ...deleted,
            mergedInto: { id: 'pe-0', name: 'Ana Prueba' },
          },
        ]);
      }
      return page([]);
    });
    renderEsWithQuery(<PersonList />);
    await user().click(await screen.findByRole('radio', { name: 'Eliminados' }));
    expect(await screen.findByText('Unida con Ana Prueba')).toBeInTheDocument();
    expect(screen.getAllByText(/Eliminado el .*2026 por Ada Admin/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Restaurar Ana Bis' })).not.toBeInTheDocument();
    await restoreRow('Luis Borrado', '/persons/pe-1/restore');
    // Tras restaurar, la lista se vuelve a pedir.
    await waitFor(() => expect(calls().filter((c) => c.startsWith('/persons?') && c.includes('deleted=only')).length).toBeGreaterThan(1));
  });

  it('personas: Ventas no ve el selector (no puede ver la lista de eliminados)', async () => {
    auth.role = 'Ventas';
    apiClient.mockResolvedValue(page([]));
    renderEsWithQuery(<PersonList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(screen.queryByRole('radio', { name: 'Eliminados' })).not.toBeInTheDocument();
  });

  it('propiedades: la vista de eliminados pide deleted=only y restaura', async () => {
    apiClient.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return { propertyId: 'pr-1', listingsPaused: [] };
      if (path.includes('deleted=only')) {
        return page([{ id: 'pr-1', title: 'Casa borrada', type: 'Casa', operations: [], media: [], isActive: false, createdAt: '2026-11-01T00:00:00Z', ...deleted }]);
      }
      return page([]);
    });
    renderEsWithQuery(<PropertyList />);
    await user().click(await screen.findByRole('radio', { name: 'Eliminados' }));
    expect(await screen.findByText(/Eliminado el .*2026 por Ada Admin/)).toBeInTheDocument();
    await restoreRow('Casa borrada', '/properties/pr-1/restore');
  });

  it('interesados: Ventas ve la vista de eliminados, sin las acciones del embudo, y restaura', async () => {
    auth.role = 'Ventas';
    const lead = {
      id: 'le-1',
      source: 'WebInquiry',
      status: 'Nuevo',
      person: { id: 'pe-1', firstName: 'Carla', lastName: 'Interesada' },
      pipeline: { id: 'pi-1', name: 'Alquiler', type: 'Alquiler' },
      currentStage: { id: 'st-1', name: 'Nuevo' },
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
      ...deleted,
    };
    apiClient.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return { leadId: 'le-1', stageChanged: false };
      if (path.startsWith('/leads?')) return path.includes('deleted=only') ? page([lead]) : page([]);
      return [];
    });
    renderEs(<LeadList />);
    await user().click(await screen.findByRole('radio', { name: 'Eliminados' }));
    expect(await screen.findByText(/Eliminado el .*2026 por Ada Admin/)).toBeInTheDocument();
    expect(screen.queryByTitle('Reasignar')).not.toBeInTheDocument();
    await restoreRow('Carla Interesada', '/leads/le-1/restore');
  });

  it('CP-3126: interesados: la fila de un interesado cuya persona está eliminada no ofrece Restaurar, enlaza a la persona', async () => {
    const lead = {
      id: 'le-2',
      source: 'WebInquiry',
      status: 'Nuevo',
      person: { id: 'pe-9', firstName: 'Beto', lastName: 'Borrado', deletedAt: '2026-11-20T15:00:00.000Z' },
      pipeline: { id: 'pi-1', name: 'Alquiler', type: 'Alquiler' },
      currentStage: { id: 'st-1', name: 'Nuevo' },
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
      ...deleted,
    };
    apiClient.mockImplementation(async (path: string) => {
      if (path.startsWith('/leads?')) return path.includes('deleted=only') ? page([lead]) : page([]);
      return [];
    });
    renderEs(<LeadList />);
    await user().click(await screen.findByRole('radio', { name: 'Eliminados' }));
    const link = await screen.findByRole('link', { name: 'Abrir la ficha de la persona' });
    expect(link.getAttribute('href')).toContain('/persons/pe-9');
    expect(screen.queryByRole('button', { name: 'Restaurar Beto Borrado' })).not.toBeInTheDocument();
  });

  it('proveedores: la vista de eliminados pide deleted=only y restaura', async () => {
    apiClient.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return { personId: 'pv-1', profilePaused: false };
      const data = path.includes('deleted=only')
        ? [{ id: 'pv-1', firstName: 'Tito', lastName: 'Borrado', providerProfile: { id: 'pp', rubros: [], coverageZones: [], isActive: true }, ...deleted }]
        : [];
      return { data, meta: { total: data.length, page: 1, limit: 20, totalPages: 1 } };
    });
    renderEs(<ProviderListPage />);
    await user().click(await screen.findByRole('radio', { name: 'Eliminados' }));
    expect(await screen.findByText(/Eliminado el .*2026 por Ada Admin/)).toBeInTheDocument();
    await restoreRow('Tito Borrado', '/providers/pv-1/restore');
    await waitFor(() => expect(calls().filter((c) => c.startsWith('/providers?') && c.includes('deleted=only')).length).toBeGreaterThan(1));
  });
});
