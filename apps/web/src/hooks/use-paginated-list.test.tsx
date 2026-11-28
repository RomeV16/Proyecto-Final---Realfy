// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

vi.mock('next/navigation', () => ({
  // Como el de Next: una lectura nueva de la URL en cada render.
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { usePaginatedList } from './use-paginated-list';

const FILTERS = { search: '', status: '' };

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function setup() {
  return renderHook(
    () => usePaginatedList<{ id: string }, typeof FILTERS>({ key: 'things', path: '/things', limit: 10, initialFilters: FILTERS }),
    { wrapper },
  );
}

const pageOf = (over: Record<string, unknown> = {}) => ({
  items: [{ id: 'a' }],
  total: 25,
  page: 1,
  limit: 10,
  totalPages: 3,
  ...over,
});

describe('usePaginatedList', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  it('pide la primera página sin filtros y expone los datos', async () => {
    apiClient.mockResolvedValue(pageOf());
    const { result } = setup();
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(apiClient).toHaveBeenCalledWith('/things?page=1&limit=10');
    expect(result.current.items).toEqual([{ id: 'a' }]);
    expect(result.current.total).toBe(25);
    expect(result.current.totalPages).toBe(3);
    expect(result.current.hasFilters).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('un filtro viaja en la consulta, vuelve a la página 1 y los vacíos no viajan', async () => {
    apiClient.mockResolvedValue(pageOf());
    const { result } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setPage(3));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=3&limit=10'));

    act(() => result.current.setFilter('search', 'ana'));
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=1&limit=10&search=ana'));
    expect(result.current.page).toBe(1);
    expect(result.current.hasFilters).toBe(true);
    expect(result.current.filters).toEqual({ search: 'ana', status: '' });
  });

  it('reset limpia los filtros y vuelve a la primera página', async () => {
    apiClient.mockResolvedValue(pageOf());
    const { result } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => result.current.setFilter('status', 'Activo'));
    act(() => result.current.setPage(2));
    act(() => result.current.reset());
    expect(result.current.filters).toEqual(FILTERS);
    expect(result.current.page).toBe(1);
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=1&limit=10'));
  });

  it('mantiene los datos anteriores mientras llega la página siguiente', async () => {
    let release: (v: unknown) => void = () => {};
    apiClient
      .mockResolvedValueOnce(pageOf())
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const { result } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => result.current.setPage(2));
    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.items).toEqual([{ id: 'a' }]);
    release(pageOf({ items: [{ id: 'b' }], page: 2 }));
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'b' }]));
  });

  it('un error queda en error y no en una lista vacía', async () => {
    const failure = new Error('caído');
    apiClient.mockRejectedValue(failure);
    const { result } = setup();
    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.items).toEqual([]);
    expect(result.current.total).toBe(0);
    expect(result.current.totalPages).toBe(0);
  });

  it('con enabled en falso no consulta nada', async () => {
    const { result } = renderHook(
      () =>
        usePaginatedList<{ id: string }, typeof FILTERS>({
          key: 'things',
          path: '/things',
          limit: 10,
          initialFilters: FILTERS,
          enabled: false,
        }),
      { wrapper },
    );
    await act(async () => {});
    expect(apiClient).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([]);
  });

  describe('con la URL como origen', () => {
    const setupUrl = (extra: Record<string, unknown> = {}) =>
      renderHook(
        () =>
          usePaginatedList<{ id: string }, typeof FILTERS>({
            key: 'things',
            path: '/things',
            limit: 10,
            initialFilters: FILTERS,
            syncUrl: true,
            ...extra,
          }),
        { wrapper },
      );

    beforeEach(() => {
      window.history.replaceState(null, '', '/lista');
    });

    it('arranca con lo que dice la URL y no consulta antes de leerla', async () => {
      window.history.replaceState(null, '', '/lista?search=ana&status=A%2CB&page=3');
      apiClient.mockResolvedValue(pageOf());
      const { result } = setupUrl();
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(apiClient).toHaveBeenCalledTimes(1);
      expect(apiClient).toHaveBeenCalledWith('/things?page=3&limit=10&search=ana&status=A%2CB');
      expect(result.current.filters).toEqual({ search: 'ana', status: 'A,B' });
      expect(result.current.page).toBe(3);
      expect(result.current.hasFilters).toBe(true);
    });

    it('CP-1497 — guarda filtros y página en la URL, sin los valores iniciales, y los quita al limpiar', async () => {
      apiClient.mockResolvedValue(pageOf());
      const { result } = setupUrl();
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(window.location.search).toBe('');
      act(() => result.current.setFilter('status', 'Activo'));
      await waitFor(() => expect(window.location.search).toBe('?status=Activo'));
      act(() => result.current.setPage(2));
      await waitFor(() => expect(window.location.search).toBe('?status=Activo&page=2'));
      expect(window.location.pathname).toBe('/lista');
      act(() => result.current.reset());
      await waitFor(() => expect(window.location.search).toBe(''));
    });

    it('CP-1503 — si la URL cambia por otro lado (enlace del menú a la misma pantalla), la lista vuelve al estado inicial', async () => {
      window.history.replaceState(null, '', '/lista?status=Activo&page=2');
      apiClient.mockResolvedValue(pageOf());
      const { result, rerender } = setupUrl();
      await waitFor(() => expect(result.current.filters.status).toBe('Activo'));
      expect(result.current.page).toBe(2);
      act(() => window.history.pushState(null, '', '/lista'));
      rerender();
      await waitFor(() => expect(result.current.filters).toEqual(FILTERS));
      expect(result.current.page).toBe(1);
      await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=1&limit=10'));
      expect(window.location.search).toBe('');
    });

    it('escribir en la URL no deja marcas de estado del historial ni dispara una relectura', async () => {
      apiClient.mockResolvedValue(pageOf());
      window.history.replaceState({ __NA: true }, '', '/lista');
      const { result, rerender } = setupUrl();
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      act(() => result.current.setFilter('status', 'X'));
      await waitFor(() => expect(window.location.search).toBe('?status=X'));
      expect(window.history.state).toBeNull();
      rerender();
      expect(result.current.filters.status).toBe('X');
    });

    it('una página inválida en la URL se ignora', async () => {
      window.history.replaceState(null, '', '/lista?page=abc');
      apiClient.mockResolvedValue(pageOf());
      const { result } = setupUrl();
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.page).toBe(1);
    });
  });

  it('CP-1510 — hasFilters conserva su sentido: algún filtro con valor, aunque sea el inicial; isDirty, distinto del inicial', async () => {
    apiClient.mockResolvedValue(pageOf());
    const { result } = renderHook(
      () =>
        usePaginatedList<{ id: string }, { status: string; q: string }>({
          key: 'things',
          path: '/things',
          limit: 10,
          initialFilters: { status: 'Pendiente', q: '' },
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.hasFilters).toBe(true);
    expect(result.current.isDirty).toBe(false);
    act(() => result.current.setFilter('q', 'x'));
    expect(result.current.isDirty).toBe(true);
    act(() => result.current.setFilter('status', ''));
    act(() => result.current.setFilter('q', ''));
    expect(result.current.hasFilters).toBe(false);
    expect(result.current.isDirty).toBe(true);
    act(() => result.current.reset());
    expect(result.current.isDirty).toBe(false);
  });

  describe('con espera al escribir', () => {
    it('CP-1498 — el campo cambia al instante pero la consulta espera, y las teclas intermedias no consultan', async () => {
      apiClient.mockResolvedValue(pageOf());
      const { result } = renderHook(
        () =>
          usePaginatedList<{ id: string }, typeof FILTERS>({
            key: 'things',
            path: '/things',
            limit: 10,
            initialFilters: FILTERS,
            debounce: ['search'],
            debounceMs: 60,
          }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      act(() => result.current.setFilter('search', 'a'));
      act(() => result.current.setFilter('search', 'an'));
      act(() => result.current.setFilter('search', 'ana'));
      expect(result.current.filters.search).toBe('ana');
      expect(apiClient).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=1&limit=10&search=ana'));
      expect(apiClient).toHaveBeenCalledTimes(2);
      // Un filtro que no es de texto se aplica sin esperar.
      act(() => result.current.setFilter('status', 'X'));
      await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/things?page=1&limit=10&search=ana&status=X'));
    });
  });
});
