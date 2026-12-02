// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEsWithQuery as renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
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
  usePathname: () => '/es/persons',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('../import/export-buttons', () => ({ ExportButtons: () => <div>Exportar</div> }));

import { ApiRequestError } from '@/lib/api-client';
import { PersonList } from './person-list';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

const items = [
  {
    id: 'pe-1',
    firstName: 'Luis',
    lastName: 'Inventado',
    email: 'luis@prueba.test',
    phone: '1111-0000',
    cuit: '20-00000000-1',
    roles: [
      { id: 'r-1', role: 'Inquilino' },
      { id: 'r-2', role: 'Propietario' },
    ],
    isActive: true,
    createdAt: '2026-11-01T15:00:00.000Z',
  },
  {
    id: 'pe-2',
    firstName: 'Marta',
    lastName: 'Ficticia',
    roles: [],
    isActive: true,
    createdAt: '2026-11-01T15:00:00.000Z',
  },
];

function page(over: Record<string, unknown> = {}) {
  return { items, total: 2, page: 1, limit: 20, totalPages: 1, ...over };
}

describe('PersonList', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('muestra el directorio con documento, roles y contacto', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    expect(await screen.findByText('Luis Inventado')).toBeInTheDocument();
    expect(screen.getByText('CUIT 20-00000000-1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /luis@prueba.test/ })).toHaveAttribute('href', 'mailto:luis@prueba.test');
    expect(screen.getByRole('link', { name: /1111-0000/ })).toHaveAttribute('href', 'tel:11110000');
    expect(screen.getByText('Marta Ficticia')).toBeInTheDocument();
    expect(screen.getByText('Sin datos de contacto')).toBeInTheDocument();
    expect(screen.getByText('Sin roles asignados')).toBeInTheDocument();
    expect(screen.getByText('2 personas')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/persons?page=1&limit=20&sortBy=lastName&sortOrder=asc');
  });

  it('los enlaces llevan el prefijo de idioma', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    const hrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(hrefs).toContain('/es/persons/pe-1');
    expect(hrefs).toContain('/es/persons/new');
    expect(hrefs.every((h) => !h || h.startsWith('/es/') || /^(mailto|tel):/.test(h))).toBe(true);
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('%s ve Nueva persona', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    expect(screen.getByRole('link', { name: /Nueva persona/ })).toBeInTheDocument();
  });

  it.each(['Lectura', 'Soporte', 'Liquidaciones'])('%s no ve Nueva persona', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    expect(screen.queryByRole('link', { name: /Nueva persona/ })).not.toBeInTheDocument();
  });

  it('el vacío ofrece crear solo a quien puede', async () => {
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PersonList />);
    expect(await screen.findByText('Todavía no hay personas')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Nueva persona/ }).length).toBeGreaterThan(1);
  });

  it('el vacío de un rol de lectura no ofrece crear', async () => {
    auth.role = 'Lectura';
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PersonList />);
    expect(await screen.findByText('Todavía no hay personas')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Nueva persona/ })).not.toBeInTheDocument();
  });

  it('busca por texto, filtra por rol y limpia', async () => {
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Buscar'), 'Inv');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('search=Inv')));
    await user.click(screen.getByRole('button', { name: 'Garante' }));
    await user.click(screen.getByRole('button', { name: 'Titular' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('role=Propietario%2CGarante')),
    );
    expect(screen.getByRole('button', { name: 'Garante' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.location.search).toContain('search=Inv');
    await user.click(screen.getByTitle('Limpiar filtros'));
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith('/persons?page=1&limit=20&sortBy=lastName&sortOrder=asc'),
    );
    expect(window.location.search).toBe('');
  });

  it.each(['Admin', 'Gerente'])('CP-4462 — %s filtra «Con acceso al portal» y el filtro se limpia', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Con acceso al portal'));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('portalAccess=true')));
    expect(window.location.search).toContain('portalAccess=true');
    await user.click(screen.getByTitle('Limpiar filtros'));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.not.stringContaining('portalAccess')));
  });

  it.each(['Ventas', 'Lectura', 'Soporte'])('CP-4462 — %s no ve el filtro «Con acceso al portal»', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page());
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    expect(screen.queryByLabelText('Con acceso al portal')).toBeNull();
  });

  it('sin resultados con filtros muestra el vacío filtrado y permite limpiar', async () => {
    apiClient.mockResolvedValue(page({ items: [], total: 0, totalPages: 0 }));
    renderEs(<PersonList />);
    await screen.findByText('Todavía no hay personas');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Interesado' }));
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(await screen.findByText('Todavía no hay personas')).toBeInTheDocument();
  });

  it('pagina hacia adelante y atrás', async () => {
    apiClient.mockResolvedValue(page({ total: 50, totalPages: 3 }));
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    const user = userEvent.setup();
    expect(screen.getByText('Mostrando 1-20 de 50')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('page=2')));
    expect(await screen.findByText('Mostrando 21-40 de 50')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith(expect.stringContaining('page=1')));
  });

  it('un error de la API se avisa con código y referencia, no se disfraza de lista vacía', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(500, 'BOOM', 'falló', { correlationId: 'corr-1' }));
    renderEs(<PersonList />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('falló');
    expect(alert).toHaveTextContent('BOOM');
    expect(alert).toHaveTextContent('corr-1');
    expect(screen.queryByText('Todavía no hay personas')).not.toBeInTheDocument();
  });

  it('un fallo genérico también se avisa', async () => {
    apiClient.mockRejectedValue(new Error('red'));
    renderEs(<PersonList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('red');
  });

  it('conserva las tarjetas de la página anterior mientras llega la siguiente', async () => {
    let release: (v: unknown) => void = () => {};
    apiClient
      .mockResolvedValueOnce(page({ total: 30, totalPages: 3 }))
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    renderEs(<PersonList />);
    await screen.findByText('Luis Inventado');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Luis Inventado')).toBeInTheDocument();
    release(page({ items: [{ ...items[1], id: 'pe-3', firstName: 'Nora' }], page: 2, total: 30, totalPages: 3 }));
    expect(await screen.findByText('Nora Ficticia')).toBeInTheDocument();
  });
});
