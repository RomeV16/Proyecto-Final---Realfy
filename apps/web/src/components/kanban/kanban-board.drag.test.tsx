// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { renderEsWithQuery } from '@/components/index-data/test-utils';

const { apiClient, handlers, moveMock } = vi.hoisted(() => {
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= FakeResizeObserver;
  return {
    apiClient: vi.fn(),
    handlers: {} as { onDragStart?: () => void; onDragOver?: (e: unknown) => void; onDragEnd?: (e: unknown) => void },
    moveMock: vi.fn(),
  };
});

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/pipeline',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
// Se prueba la lógica del tablero con los eventos que arma dnd-kit, sin simular el puntero.
vi.mock('@dnd-kit/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/react')>()),
  DragDropProvider: ({ children, ...props }: { children: React.ReactNode }) => {
    Object.assign(handlers, props);
    return <>{children}</>;
  },
}));
vi.mock('@dnd-kit/helpers', () => ({ move: (...args: unknown[]) => moveMock(...args) }));

import { ApiRequestError } from '@/lib/api-client';
import { KanbanBoard } from './kanban-board';

const pipelines = [
  {
    id: 'pi-1',
    name: 'Embudo de prueba',
    type: 'Alquiler',
    stages: [
      { id: 'st-1', name: 'Consulta nueva', sortOrder: 0 },
      { id: 'st-2', name: 'Visita', sortOrder: 1 },
    ],
  },
];

const lead = (id: string) => ({
  id,
  person: { id: `pe-${id}`, firstName: 'Luis', lastName: `Inventado ${id}` },
  currentStage: { id: 'st-1', name: 'Consulta nueva' },
  pipeline: { id: 'pi-1', name: 'Embudo de prueba' },
  source: 'WebInquiry',
  status: 'Nuevo',
  updatedAt: new Date().toISOString(),
  lastContactAt: null,
  budget: null,
  budgetCurrency: 'ARS',
});

function mockApi(onMove: () => unknown) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (path === '/pipelines') return Promise.resolve(pipelines);
    if (init?.method === 'PATCH') return Promise.resolve().then(onMove);
    if (String(path).startsWith('/leads')) return Promise.resolve({ items: [lead('a')] });
    return Promise.resolve({});
  });
}

const dragTo = (stageId: string) => {
  // Lo que deja `move` de dnd-kit tras arrastrar la tarjeta `a` a otra columna.
  moveMock.mockImplementation((current: Record<string, string[]>) => {
    const next: Record<string, string[]> = {};
    for (const [stage, ids] of Object.entries(current)) next[stage] = ids.filter((id) => id !== 'a');
    next[stageId] = [...(next[stageId] ?? []), 'a'];
    return next;
  });
};

async function drop(stageId: string) {
  await screen.findByRole('heading', { name: 'Consulta nueva' });
  dragTo(stageId);
  act(() => handlers.onDragStart?.());
  act(() => handlers.onDragOver?.({ source: { id: 'a', type: 'item' } }));
  await act(async () => handlers.onDragEnd?.({ canceled: false, source: { id: 'a' } }));
}

describe('KanbanBoard: arrastre', () => {
  beforeEach(() => {
    apiClient.mockReset();
    moveMock.mockReset();
  });

  // Sin el proveedor real, dnd-kit deja su región de anuncios en el documento: se quita para no contaminar a las
  // pantallas de otros archivos que buscan un `role="status"`.
  afterEach(() => {
    document.querySelectorAll('[id^="dnd-kit-"]').forEach((el) => el.remove());
  });

  it('CP-2188, CP-2231 — el tablero pide solo los interesados en curso y no manda isActive', async () => {
    mockApi(() => ({}));
    renderEsWithQuery(<KanbanBoard />);
    await screen.findByRole('heading', { name: 'Consulta nueva' });
    const url = apiClient.mock.calls.map(([path]) => String(path)).find((path) => path.startsWith('/leads'))!;
    expect(decodeURIComponent(url)).toContain('status=Nuevo,Contactado,Calificado');
    // No manda `isActive`: lo que ya no está activo lo decide la API (eliminación lógica).
    expect(url).not.toContain('isActive');
  });

  it('CP-2189 — soltar la tarjeta en otra etapa lo guarda con la etapa que quedó tras el arrastre', async () => {
    mockApi(() => ({ id: 'a', status: 'Nuevo', updatedAt: '2026-11-29T10:00:00.000Z' }));
    renderEsWithQuery(<KanbanBoard />);
    await drop('st-2');
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/leads/a/stage', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ newStageId: 'st-2' }) })));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('CP-2189 — si la API rechaza el movimiento avisa y la tarjeta vuelve a su etapa', async () => {
    mockApi(() => {
      throw new ApiRequestError(409, 'LEAD_NOT_OPEN', 'cerrado');
    });
    renderEsWithQuery(<KanbanBoard />);
    await drop('st-2');
    expect(await screen.findByText('No se pudo mover el interesado a Visita. Quedó donde estaba.')).toBeInTheDocument();
    const first = screen.getByRole('heading', { name: 'Consulta nueva' }).parentElement as HTMLElement;
    expect(first).toHaveTextContent('1 interesado');
  });

  it('soltar fuera de una etapa del embudo o cancelar el arrastre no guarda nada y devuelve la tarjeta', async () => {
    mockApi(() => ({}));
    renderEsWithQuery(<KanbanBoard />);
    await drop('st-ajena');
    expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);

    dragTo('st-2');
    act(() => handlers.onDragStart?.());
    act(() => handlers.onDragOver?.({ source: { id: 'a', type: 'item' } }));
    await act(async () => handlers.onDragEnd?.({ canceled: true, source: { id: 'a' } }));
    expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
    const first = screen.getByRole('heading', { name: 'Consulta nueva' }).parentElement as HTMLElement;
    expect(first).toHaveTextContent('1 interesado');
  });

  it('soltar en la misma etapa no llama a la API, y un arrastre de columna se ignora', async () => {
    mockApi(() => ({}));
    renderEsWithQuery(<KanbanBoard />);
    await drop('st-1');
    expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
    act(() => handlers.onDragOver?.({ source: { id: 'st-1', type: 'column' } }));
    expect(moveMock).toHaveBeenCalledTimes(1);
  });
});
