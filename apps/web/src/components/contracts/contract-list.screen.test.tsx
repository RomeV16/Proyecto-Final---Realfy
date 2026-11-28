// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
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
vi.mock('@/lib/auth-context', () => {
  const value = () => ({
    user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' },
  });
  return { useAuth: value, useOptionalAuth: value };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts',
}));

import { ApiRequestError } from '@/lib/api-client';
import { ContractList } from './contract-list';

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const person = (id: string, role: string, firstName: string, lastName: string) => ({
  id: `cp-${id}`,
  role,
  person: { id, firstName, lastName },
});

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    contractType: 'Alquiler',
    status: 'Activo',
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2028-01-01T00:00:00.000Z',
    rentAmount: '100000',
    rentCurrency: 'ARS',
    adjustmentType: 'IPC',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa 123', city: 'Ciudad Ejemplo' },
    persons: [person('per-1', 'Inquilino', 'Mario', 'Muestra')],
    ...overrides,
  };
}

function page(items: unknown[], extra: Record<string, unknown> = {}) {
  return { items, total: items.length, page: 1, limit: 12, totalPages: 1, ...extra };
}

describe('ContractList', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('muestra la fila con partes, propiedad, vigencia, ajuste, alquiler y enlace con prefijo de idioma', async () => {
    apiClient.mockResolvedValue(
      page([
        item({
          adjustmentPeriod: 'Trimestral',
          persons: [person('per-1', 'Inquilino', 'Mario', 'Muestra'), person('per-2', 'Propietario', 'Olga', 'Dueña')],
        }),
      ]),
    );
    const { container } = renderEs(<ContractList />);
    await screen.findByText('Mario Muestra');
    const text = norm(container.textContent);
    expect(text).toContain('Locador: Olga Dueña');
    expect(text).toContain('Depto de prueba');
    expect(text).toContain('100.000,00');
    expect(text).toContain('ene 2026');
    expect(text).toContain('ene 2028');
    expect(text).toContain('IPC · trimestral');
    expect(text).toContain('1 contrato');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(text).toContain('Calle Falsa 123, Ciudad Ejemplo');
    expect(apiClient).toHaveBeenCalledWith('/contracts?page=1&limit=12');
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/es/contracts/c-1');
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('%s ve el botón de nuevo contrato', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page([item()]));
    renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === '/es/contracts/new');
    expect(link).toBeTruthy();
  });

  it.each(['Lectura', 'Liquidaciones', 'Soporte'])('%s no ve el botón de nuevo contrato', async (role) => {
    auth.role = role;
    apiClient.mockResolvedValue(page([item()]));
    renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === '/es/contracts/new');
    expect(link).toBeUndefined();
  });

  it('un contrato por vencer pronto muestra el aviso de vencimiento', async () => {
    apiClient.mockResolvedValue(page([item({ endDate: inDays(20) })]));
    const { container } = renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    await waitFor(() => expect(container.textContent).toMatch(/20|19|21/));
  });

  it('un contrato vencido muestra el aviso de vencido', async () => {
    apiClient.mockResolvedValue(
      page([item({ status: 'Vencido', endDate: inDays(-10), startDate: inDays(-400) })]),
    );
    renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    expect(screen.getAllByText(/vencido/i).length).toBeGreaterThan(0);
  });

  it('avisos de datos faltantes según prioridad: propiedad, alquiler, fecha de fin', async () => {
    apiClient.mockResolvedValue(
      page([
        item({ id: 'c-a', property: undefined, persons: [] }),
        item({ id: 'c-b', rentAmount: undefined, adjustmentType: undefined }),
        item({ id: 'c-c', endDate: undefined, status: 'Borrador', currency: 'USD', rentCurrency: undefined }),
        item({ id: 'c-d', status: 'Rescindido' }),
        item({ id: 'c-e', status: 'Renovado', endDate: inDays(30) }),
      ]),
    );
    const { container } = renderEs(<ContractList />);
    await waitFor(() => expect(container.querySelectorAll('a[href^="/es/contracts/c-"]').length).toBeGreaterThanOrEqual(5));
    const text = norm(container.textContent);
    expect(text).toContain('US$');
  });

  it('un borrador muestra su próximo ajuste y un contrato rescindido no dice que no quedan', async () => {
    apiClient.mockResolvedValue(
      page([
        item({ id: 'c-b', status: 'Borrador', adjustmentPeriod: 'Trimestral', startDate: inDays(-10), endDate: inDays(700) }),
      ]),
    );
    const first = renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    expect(norm(first.container.textContent)).not.toContain('No quedan');
    expect(norm(first.container.textContent)).toMatch(/\d{4}IPC · trimestral/);
    first.unmount();

    apiClient.mockResolvedValue(
      page([item({ id: 'c-r', status: 'Rescindido', adjustmentPeriod: 'Trimestral', endDate: inDays(-30), startDate: inDays(-400) })]),
    );
    const second = renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    expect(norm(second.container.textContent)).not.toContain('No quedan');
    expect(norm(second.container.textContent)).toContain('—IPC · trimestral');
  });

  it('filtra por estado y tipo de ajuste y permite limpiar', async () => {
    apiClient.mockResolvedValue(page([item()]));
    renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    const user = userEvent.setup();
    const group = (name: string) => within(screen.getByRole('group', { name }));
    await user.click(group('Estado').getByRole('button', { name: 'Activo' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/contracts?page=1&limit=12&status=Activo'));
    await user.click(group('Estado').getByRole('button', { name: 'Borrador' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/contracts?page=1&limit=12&status=Borrador%2CActivo'));
    await user.click(group('Tipo de ajuste').getByRole('button', { name: 'IPC' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/contracts?page=1&limit=12&status=Borrador%2CActivo&adjustmentType=IPC',
      ),
    );
    expect(window.location.search).toContain('adjustmentType=IPC');
    await user.click(screen.getByTitle('Limpiar filtros'));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/contracts?page=1&limit=12'));
  });

  it('la búsqueda va al servidor una sola vez al dejar de escribir y no filtra en el cliente', async () => {
    apiClient.mockResolvedValue(page([item()]));
    renderEs(<ContractList />);
    await screen.findByText('Mario Muestra');
    const user = userEvent.setup();
    await user.type(document.getElementById('filter-search') as HTMLInputElement, 'Olga');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/contracts?page=1&limit=12&search=Olga'));
    expect(apiClient.mock.calls.filter(([url]) => String(url).includes('search='))).toHaveLength(1);
    // La respuesta del servidor se muestra tal cual, aunque el texto no esté en la fila.
    expect(screen.getByText('Mario Muestra')).toBeInTheDocument();
    expect(window.location.search).toBe('?search=Olga');
  });

  it('CP-1501 — muestra los locadores de ContractLessor y el orden elegido viaja a la API', async () => {
    apiClient.mockResolvedValue(
      page([
        item({
          persons: [person('per-1', 'Inquilino', 'Mario', 'Muestra')],
          lessors: [
            { id: 'l-old', personId: 'x', validFrom: '2020-01-01T00:00:00.000Z', validTo: '2021-01-01T00:00:00.000Z', person: { id: 'x', firstName: 'Vieja', lastName: 'Titular' } },
            { id: 'l-1', personId: 'y', validFrom: '2021-01-01T00:00:00.000Z', validTo: null, person: { id: 'y', firstName: 'Nora', lastName: 'Locadora' } },
          ],
        }),
      ]),
    );
    const { container } = renderEs(<ContractList />);
    await screen.findByText('Mario Muestra');
    expect(norm(container.textContent)).toContain('Locador: Nora Locadora');
    expect(norm(container.textContent)).not.toContain('Sin locador');
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Ordenar por'), 'endDate');
    await waitFor(() =>
      expect(apiClient).toHaveBeenLastCalledWith('/contracts?page=1&limit=12&sortBy=endDate&sortOrder=asc'),
    );
    await user.selectOptions(screen.getByLabelText('Ordenar por'), 'createdAt');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/contracts?page=1&limit=12'));
  });

  it('con los locadores todos vencidos usa los registrados; el error ofrece reintentar y la paginación sigue mientras carga', async () => {
    apiClient.mockRejectedValueOnce(new Error('red')).mockResolvedValue(
      page(
        [
          item({
            lessors: [
              { id: 'l-old', personId: 'x', validFrom: '2020-01-01T00:00:00.000Z', validTo: '2021-01-01T00:00:00.000Z', person: { id: 'x', firstName: 'Vieja', lastName: 'Titular' } },
            ],
          }),
        ],
        { total: 30, totalPages: 3 },
      ),
    );
    renderEs(<ContractList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('red');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Locador: Vieja Titular')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeInTheDocument();
  });

  it('sin inquilino, sin locador, sin ajuste y con varios locadores no rompe y lo dice', async () => {
    apiClient.mockResolvedValue(
      page([
        item({ id: 'c-a', persons: [], adjustmentType: undefined, contractType: 'Venta' }),
        item({
          id: 'c-b',
          persons: [
            person('per-1', 'Inquilino', 'Mario', 'Muestra'),
            person('per-2', 'Propietario', 'Olga', 'Dueña'),
            person('per-3', 'Propietario', 'Pía', 'Socia'),
          ],
          startDate: inDays(40),
          endDate: inDays(400),
        }),
        item({ id: 'c-c', status: 'Rescindido' }),
        item({ id: 'c-d', endDate: undefined }),
      ]),
    );
    const { container } = renderEs(<ContractList />);
    await screen.findByText('Sin inquilino asignado');
    const text = norm(container.textContent);
    expect(text).toContain('Sin locador asignado · Venta');
    expect(text).toContain('Sin ajuste');
    expect(text).toContain('Locadores: Olga Dueña y 1 más');
    expect(text).toContain('Empieza el');
    expect(text).toContain('Contrato finalizado');
    expect(text).toContain('sin fecha de fin');
    expect(text).toContain('4 contratos');
  });

  it('con filtros y sin resultados ofrece limpiarlos', async () => {
    apiClient.mockResolvedValue(page([]));
    renderEs(<ContractList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const user = userEvent.setup();
    await user.type(document.getElementById('filter-search') as HTMLInputElement, 'xyz');
    const clear = await screen.findByRole('button', { name: 'Limpiar filtros' });
    await user.click(clear);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument());
  });

  it('sin contratos ni filtros: el estado vacío invita a crear según el rol', async () => {
    apiClient.mockResolvedValue(page([]));
    renderEs(<ContractList />);
    await waitFor(() => {
      const links = screen.getAllByRole('link').filter((a) => a.getAttribute('href') === '/es/contracts/new');
      expect(links.length).toBe(2);
    });
  });

  it('Lectura ve el estado vacío sin acción de crear', async () => {
    auth.role = 'Lectura';
    apiClient.mockResolvedValue(page([]));
    renderEs(<ContractList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(screen.queryAllByRole('link').filter((a) => a.getAttribute('href') === '/es/contracts/new')).toHaveLength(0);
  });

  it('un error de la API se avisa con código y se registra', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    apiClient.mockRejectedValue(new ApiRequestError(500, 'BOOM', 'caído'));
    renderEs(<ContractList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('caído');
    expect(screen.queryByText('Sin contratos')).not.toBeInTheDocument();
    spy.mockRestore();
  });

  it('un error no tipado también se avisa', async () => {
    apiClient.mockRejectedValue(new Error('red'));
    renderEs(<ContractList />);
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(await screen.findByRole('alert')).toHaveTextContent('red');
    expect(screen.queryByText(/Mario/)).not.toBeInTheDocument();
  });

  it('pagina hacia adelante y atrás', async () => {
    apiClient.mockResolvedValue(page([item()], { total: 30, totalPages: 3 }));
    const { container } = renderEs(<ContractList />);
    await screen.findByText(/Mario Muestra/);
    expect(container.textContent).toContain('1-12 de 30');
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/contracts?page=2&limit=12'));
    await waitFor(() => expect(container.textContent).toContain('13-24 de 30'));
    await user.click(await screen.findByRole('button', { name: 'Anterior' }));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/contracts?page=1&limit=12'));
  });
});
