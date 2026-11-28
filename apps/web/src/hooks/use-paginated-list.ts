'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

/** Respuesta paginada que devuelven los listados de la API. */
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface Options<F extends Record<string, string>> {
  /** Identifica la lista en el caché de react-query (por ejemplo `'persons'`). */
  key: string;
  /** Ruta del listado, sin parámetros (`'/persons'`). */
  path: string;
  limit: number;
  /** Valores iniciales (y de "limpiar") de los filtros; las claves son los parámetros de la consulta. */
  initialFilters: F;
  /** Falso: no consulta (la pantalla no está habilitada para este usuario). Verdadero por defecto. */
  enabled?: boolean;
  /**
   * Guarda filtros, orden y página en la URL (`?search=ana&role=Propietario,Inquilino&page=2`) para que
   * sobrevivan a ir al detalle y volver. Los valores que coinciden con los iniciales no se escriben. Úsese
   * en una sola lista por pantalla: las claves de los filtros pasan a ser parámetros de la página.
   */
  syncUrl?: boolean;
  /**
   * Filtros de texto que se aplican recién cuando se deja de escribir (por ejemplo `['search']`): el campo
   * se actualiza al instante pero la consulta espera `debounceMs`. Los demás filtros y la página se aplican
   * sin demora.
   */
  debounce?: readonly (keyof F & string)[];
  debounceMs?: number;
}

interface View<F> {
  filters: F;
  page: number;
}

const PAGE_PARAM = 'page';

/** Filtros y página que dice la URL actual, sobre los iniciales. Solo se llama en el navegador. */
function readUrl<F extends Record<string, string>>(initialFilters: F): View<F> {
  const params = new URLSearchParams(window.location.search);
  const filters = { ...initialFilters };
  for (const name of Object.keys(initialFilters) as (keyof F & string)[]) {
    const value = params.get(name);
    if (value !== null) (filters as Record<string, string>)[name] = value;
  }
  const page = Number(params.get(PAGE_PARAM));
  return { filters, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

function writeUrl<F extends Record<string, string>>(initialFilters: F, { filters, page }: View<F>) {
  const url = new URL(window.location.href);
  for (const name of Object.keys(initialFilters)) {
    if (filters[name] !== initialFilters[name]) url.searchParams.set(name, filters[name]);
    else url.searchParams.delete(name);
  }
  if (page > 1) url.searchParams.set(PAGE_PARAM, String(page));
  else url.searchParams.delete(PAGE_PARAM);
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    // Estado nulo: el de Next lleva marcas internas que el `replaceState` parcheado no sincroniza con el router.
    window.history.replaceState(null, '', next);
  }
}

/**
 * Listado paginado con filtros sobre react-query. Reemplaza el trío `useState` + `useEffect` + `apiClient` de
 * cada pantalla: pide `path?page=&limit=&filtro=` (los filtros vacíos no viajan), vuelve a la página 1 al
 * cambiar un filtro y conserva la página anterior en pantalla mientras llega la nueva (`isFetching`). Una
 * respuesta que llega tarde nunca pisa a la de la consulta más reciente (la clave de la consulta lo impide).
 *
 * Los filtros son texto: un filtro de selección múltiple guarda sus opciones separadas por comas
 * (`'Propietario,Inquilino'`), que es lo que acepta la API.
 *
 * `error` trae lo que falló (un `ApiRequestError` normalmente) para mostrarlo con `ErrorNotice`, con
 * `refetch` como reintento; no se confunde con una lista vacía.
 */
export function usePaginatedList<T, F extends Record<string, string>>({
  key,
  path,
  limit,
  initialFilters,
  enabled = true,
  syncUrl = false,
  debounce,
  debounceMs = 300,
}: Options<F>) {
  const [view, setView] = useState<View<F>>({ filters: initialFilters, page: 1 });
  const [applied, setApplied] = useState<View<F>>(view);
  // Con la URL como origen, no se consulta hasta haberla leído (tras la hidratación, para no desfasar el render).
  const [ready, setReady] = useState(!syncUrl);
  const debounceKeys = useRef(debounce);
  debounceKeys.current = debounce;
  // La URL tal como la dejó este hook por última vez: si cambia por otro lado (el enlace del menú a esta misma
  // pantalla, atrás/adelante), la lista vuelve a lo que dice la URL.
  const lastSearch = useRef<string | null>(null);
  const urlKey = useSearchParams()?.toString() ?? '';

  useEffect(() => {
    if (!syncUrl || window.location.search === lastSearch.current) return;
    lastSearch.current = window.location.search;
    const fromUrl = readUrl(initialFilters);
    setView(fromUrl);
    setApplied(fromUrl);
    setReady(true);
    // `initialFilters` suele ser una constante del módulo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey, syncUrl]);

  useEffect(() => {
    if (!ready) return;
    const waiting = (debounceKeys.current ?? []).some((name) => view.filters[name] !== applied.filters[name]);
    if (!waiting) {
      if (view !== applied) setApplied(view);
      return;
    }
    const timer = setTimeout(() => setApplied(view), debounceMs);
    return () => clearTimeout(timer);
  }, [view, applied, ready, debounceMs]);

  useEffect(() => {
    if (!syncUrl || !ready) return;
    writeUrl(initialFilters, applied);
    lastSearch.current = window.location.search;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, ready, syncUrl]);

  const query = useQuery({
    queryKey: [key, 'list', { page: applied.page, limit, ...applied.filters }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(applied.page), limit: String(limit) });
      for (const [name, value] of Object.entries(applied.filters)) {
        if (value) params.set(name, value);
      }
      return apiClient<Paginated<T>>(`${path}?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
    enabled: enabled && ready,
  });

  const setFilter = useCallback(<K extends keyof F & string>(name: K, value: F[K]) => {
    setView((prev) => ({ filters: { ...prev.filters, [name]: value }, page: 1 }));
  }, []);

  const setPage = useCallback((page: number) => {
    setView((prev) => ({ ...prev, page }));
  }, []);

  const reset = useCallback(() => {
    setView({ filters: initialFilters, page: 1 });
    // `initialFilters` suele ser una constante del módulo: no debe reiniciar la identidad del callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasFilters = Object.values(view.filters).some(Boolean);
  const isDirty = Object.keys(initialFilters).some((name) => view.filters[name] !== initialFilters[name]);
  const data = query.data;

  return {
    filters: view.filters,
    setFilter,
    reset,
    /** Algún filtro tiene valor (aunque sea el inicial: p. ej. «requiere revisión»). */
    hasFilters,
    /** Algún filtro difiere de su valor inicial: lo que hace falta para ofrecer «limpiar». */
    isDirty,
    page: view.page,
    setPage,
    data,
    items: data?.items ?? [],
    total: data?.total ?? 0,
    totalPages: data?.totalPages ?? 0,
    limit,
    /** Primera carga, todavía sin datos que mostrar. */
    isLoading: query.isPending,
    /** Hay una consulta en curso (primera carga o cambio de filtro/página con datos previos). */
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
