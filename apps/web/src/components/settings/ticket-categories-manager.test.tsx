// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));

import { TicketCategoriesManager } from './ticket-categories-manager';

const list = [
  { id: 'c1', name: 'Plomería', color: '#0ea5e9', sortOrder: 1, isActive: true },
  { id: 'c2', name: 'Electricidad', color: null, sortOrder: 2, isActive: false },
];

describe('TicketCategoriesManager', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith('/ticket-categories?') ? list : {}),
    );
  });

  it('lista las categorías activas y las de baja', async () => {
    renderEs(<TicketCategoriesManager />);
    expect(await screen.findByText('Plomería')).toBeInTheDocument();
    expect(screen.getByText('Electricidad')).toBeInTheDocument();
    expect(screen.getByText('De baja')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/ticket-categories?activeOnly=false');
  });

  it('CP-1545 crea una categoría y recarga', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    await userEvent.type(screen.getByLabelText(/^Nombre/), 'Gas');
    await userEvent.click(screen.getByRole('button', { name: 'Crear categoría' }));
    const post = apiClient.mock.calls.find((c) => c[0] === '/ticket-categories' && c[1]?.method === 'POST');
    expect(JSON.parse(post![1].body)).toEqual({ name: 'Gas', color: null, sortOrder: 0 });
    expect(apiClient.mock.calls.filter((c) => c[0].startsWith('/ticket-categories?'))).toHaveLength(2);
  });

  it('pide el nombre', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    await userEvent.click(screen.getByRole('button', { name: 'Crear categoría' }));
    expect(screen.getByText('Escribí un nombre para la categoría.')).toBeInTheDocument();
  });

  it('edita una categoría', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    await userEvent.click(screen.getByRole('button', { name: 'Editar la categoría Plomería' }));
    const name = screen.getByLabelText(/^Nombre/);
    expect(name).toHaveValue('Plomería');
    await userEvent.clear(name);
    await userEvent.type(name, 'Plomería y gas');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    const patch = apiClient.mock.calls.find((c) => c[0] === '/ticket-categories/c1');
    expect(patch![1].method).toBe('PATCH');
    expect(JSON.parse(patch![1].body)).toMatchObject({ name: 'Plomería y gas', color: '#0ea5e9', sortOrder: 1 });
  });

  it('cancelar la edición vuelve al alta', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    await userEvent.click(screen.getByRole('button', { name: 'Editar la categoría Plomería' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('button', { name: 'Crear categoría' })).toBeInTheDocument();
  });

  it('da de baja (pausa) con confirmación: PATCH isActive en falso', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    await userEvent.click(screen.getByRole('button', { name: 'Dar de baja la categoría Plomería' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dar de baja' }));
    await vi.waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/ticket-categories/c1', { method: 'PATCH', body: JSON.stringify({ isActive: false }) }),
    );
  });

  it('CP-3621: eliminar es otra acción, con su confirmación, y llama a DELETE', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Electricidad');
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar la categoría Electricidad' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('su nombre queda libre');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }));
    await vi.waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/ticket-categories/c2', { method: 'DELETE' }),
    );
  });

  it('reactiva una categoría de baja', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Electricidad');
    await userEvent.click(screen.getByRole('button', { name: 'Reactivar la categoría Electricidad' }));
    const patch = apiClient.mock.calls.find((c) => c[0] === '/ticket-categories/c2');
    expect(JSON.parse(patch![1].body)).toEqual({ isActive: true });
  });

  it('muestra el error de carga y reintenta', async () => {
    apiClient.mockRejectedValueOnce(new Error('caído'));
    renderEs(<TicketCategoriesManager />);
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Plomería')).toBeInTheDocument();
  });

  it('muestra el error de una acción fallida', async () => {
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    apiClient.mockRejectedValueOnce(new Error('No se pudo'));
    await userEvent.type(screen.getByLabelText(/^Nombre/), 'Gas');
    await userEvent.click(screen.getByRole('button', { name: 'Crear categoría' }));
    expect(await screen.findByText('No se pudo completar la acción sobre la categoría.')).toBeInTheDocument();
  });

  it('muestra el estado vacío', async () => {
    apiClient.mockResolvedValue([]);
    renderEs(<TicketCategoriesManager />);
    expect(await screen.findByText('Todavía no hay categorías')).toBeInTheDocument();
  });

  it('un rol sin permiso las ve pero no las edita', async () => {
    auth.role = 'Soporte';
    renderEs(<TicketCategoriesManager />);
    await screen.findByText('Plomería');
    expect(screen.queryByRole('button', { name: 'Crear categoría' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Editar la categoría/ })).toBeNull();
  });
});
