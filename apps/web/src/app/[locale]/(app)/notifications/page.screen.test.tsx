// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/notifications',
}));

import NotificationsPage from './page';

function notif(overrides: Record<string, unknown>) {
  return {
    id: 'n',
    type: 'general',
    title: 'Aviso',
    message: 'Mensaje',
    isRead: false,
    entityType: null,
    entityId: null,
    createdAt: '2026-11-01T15:30:00.000Z',
    ...overrides,
  };
}

const items = [
  notif({ id: 'n1', type: 'contrato_vence', title: 'Contrato por vencer', entityType: 'Contract', entityId: 'c1' }),
  notif({ id: 'n2', type: 'deuda', title: 'Deuda vencida', entityType: 'Liquidacion', entityId: 'l1' }),
  notif({ id: 'n3', type: 'pago', title: 'Pago recibido', entityType: 'Property', entityId: 'p1', isRead: true }),
  notif({ id: 'n4', type: 'ticket', title: 'Reclamo nuevo', entityType: 'Ticket', entityId: 't1' }),
  notif({ id: 'n5', type: 'otro', title: 'Persona cargada', entityType: 'Person', entityId: 'pe1' }),
  notif({ id: 'n6', type: 'otro', title: 'Sin destino', entityType: 'Otra', entityId: 'x1', isRead: true }),
];

/** Un servidor mínimo: lista paginada con filtro `isRead` y contador de no leídos. */
function mockApi(list: unknown[] = items, pageSize = 50) {
  const all = list as Array<{ isRead: boolean }>;
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) {
      if (path.includes('mark-all-read')) all.forEach((n) => (n.isRead = true));
      const single = /^\/notifications\/([^/]+)\/read$/.exec(path);
      if (single) {
        const found = (list as Array<{ id: string; isRead: boolean }>).find((n) => n.id === single[1]);
        if (found) found.isRead = true;
      }
      return Promise.resolve({});
    }
    if (path === '/notifications/unread-count') {
      return Promise.resolve({ count: all.filter((n) => !n.isRead).length });
    }
    if (path.startsWith('/notifications?')) {
      const params = new URLSearchParams(path.split('?')[1]);
      const page = Number(params.get('page') ?? '1');
      const filtered = params.get('isRead') === 'false' ? all.filter((n) => !n.isRead) : all;
      // Con cursor, sigue después del último aviso visto aunque ese aviso ya no cumpla el filtro.
      const beforeId = params.get('beforeId');
      const after = beforeId
        ? filtered.filter((n) => (list as Array<{ id: string }>).indexOf(n as { id: string; isRead: boolean }) >
            (list as Array<{ id: string }>).findIndex((x) => x.id === beforeId))
        : null;
      const slice = after ? after.slice(0, pageSize) : filtered.slice((page - 1) * pageSize, page * pageSize);
      const hasMore = after ? after.length > pageSize : page * pageSize < filtered.length;
      return Promise.resolve({
        items: slice,
        hasMore,
        total: filtered.length,
        page,
        limit: pageSize,
        totalPages: Math.ceil(filtered.length / pageSize),
      });
    }
    return Promise.resolve({});
  });
}

describe('NotificationsPage', () => {
  beforeEach(() => {
  apiClient.mockReset();
});

  it('cuenta los avisos sin leer y arma los enlaces con prefijo de idioma', async () => {
    mockApi(items.map((n) => ({ ...n })));
    renderEs(<NotificationsPage />);
    expect(await screen.findByText('Tenés 4 avisos sin leer')).toBeInTheDocument();
    await screen.findAllByText('Contrato por vencer');
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/es/contracts/c1');
    // Una liquidación lleva a su propia pantalla, no al listado.
    expect(hrefs).toContain('/es/liquidaciones/l1');
    expect(hrefs).toContain('/es/properties/p1');
    expect(hrefs).toContain('/es/tickets/t1');
    expect(hrefs).toContain('/es/persons/pe1');
    for (const h of hrefs) expect(h).toMatch(/^\/es\//);
  });

  it('CP-2016 — las entidades que antes no tenían enlace llevan a su pantalla', async () => {
    mockApi([
      notif({ id: 'n1', title: 'Interesado nuevo', entityType: 'Lead', entityId: 'le1' }),
      notif({ id: 'n2', title: 'Caso de cobranza', entityType: 'CollectionCase', entityId: 'cc1' }),
      notif({ id: 'n3', title: 'Consulta asignada', entityType: 'Conversation', entityId: 'co1' }),
      notif({ id: 'n4', title: 'Mensaje rechazado', entityType: 'MessageOutbox', entityId: 'mo1' }),
      notif({ id: 'n5', title: 'Sin pantalla', entityType: 'Otra', entityId: 'x1' }),
    ]);
    renderEs(<NotificationsPage />);
    await screen.findByText('Interesado nuevo');
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/es/leads/le1', '/es/cobranza/cc1', '/es/bandeja', '/es/mensajeria']);
  });

  it('agrupa por día: hoy, ayer y después la fecha completa', async () => {
    const now = Date.now();
    mockApi([
      notif({ id: 'n1', title: 'De hoy', createdAt: new Date(now).toISOString() }),
      notif({ id: 'n2', title: 'De ayer', createdAt: new Date(now - 86400000).toISOString() }),
      notif({ id: 'n3', title: 'Vieja uno', createdAt: '2026-11-01T15:30:00.000Z' }),
      notif({ id: 'n4', title: 'Vieja dos', createdAt: '2026-11-01T12:00:00.000Z' }),
    ]);
    renderEs(<NotificationsPage />);
    await screen.findByText('De hoy');
    expect(within(screen.getByRole('region', { name: 'Hoy' })).getByText('De hoy')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Ayer' })).getByText('De ayer')).toBeInTheDocument();
    const old = screen.getByRole('region', { name: /domingo, 1 de noviembre/ });
    expect(within(old).getByText('Vieja uno')).toBeInTheDocument();
    expect(within(old).getByText('Vieja dos')).toBeInTheDocument();
    expect(within(old).getByText(/03:30/)).toBeInTheDocument();
  });

  it('marca una como leída con PATCH y actualiza el contador', async () => {
    mockApi([notif({ id: 'n1', title: 'Solo una' })]);
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Tenés 1 aviso sin leer');
    await screen.findAllByText('Solo una');
    await user.click(screen.getByRole('button', { name: /Marcar leída/ }));
    expect(apiClient).toHaveBeenCalledWith('/notifications/n1/read', { method: 'PATCH' });
    expect(await screen.findByText('Estás al día: no hay avisos sin leer.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Marcar leída/ })).not.toBeInTheDocument();
  });

  it('marca todas como leídas', async () => {
    mockApi(items.map((n) => ({ ...n })));
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Tenés 4 avisos sin leer');
    await screen.findAllByText('Contrato por vencer');
    await user.click(screen.getByRole('button', { name: 'Marcar todas como leídas' }));
    expect(apiClient).toHaveBeenCalledWith('/notifications/mark-all-read', { method: 'PATCH' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Marcar todas como leídas' })).toBeDisabled(),
    );
  });

  it('CP-2017 — el filtro Sin leer pide solo las pendientes al servidor y avisa cuando no queda ninguna', async () => {
    mockApi(items.map((n) => ({ ...n })));
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Pago recibido');
    await user.click(screen.getByRole('button', { name: /Sin leer/ }));
    await waitFor(() => expect(screen.queryByText('Pago recibido')).not.toBeInTheDocument());
    expect(apiClient).toHaveBeenCalledWith('/notifications?limit=50&isRead=false');
    expect(screen.getByText('Deuda vencida')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Marcar todas como leídas' }));
    expect(await screen.findByText('No quedan avisos sin leer.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Todas' }));
    expect(await screen.findByText('Pago recibido')).toBeInTheDocument();
  });

  it('CP-2018 — con más avisos que una página, el contador sale del servidor y "Ver más" trae el resto', async () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      notif({ id: `m${i}`, title: `Aviso ${i}`, createdAt: `2026-11-0${i + 1}T10:00:00.000Z` }),
    );
    mockApi(many, 2);
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    // Los 5 están sin leer aunque la primera página traiga solo 2.
    expect(await screen.findByText('Tenés 5 avisos sin leer')).toBeInTheDocument();
    await screen.findByText('Aviso 0');
    expect(screen.queryByText('Aviso 4')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ver más avisos (2 de 5)' }));
    await screen.findByText('Aviso 3');
    await user.click(screen.getByRole('button', { name: 'Ver más avisos (4 de 5)' }));
    await screen.findByText('Aviso 4');
    expect(screen.queryByRole('button', { name: /Ver más avisos/ })).not.toBeInTheDocument();
  });

  it('CP-2056 — "Ver más" en Sin leer sigue al último visto y no se saltea avisos marcados como leídos mientras tanto', async () => {
    const many = Array.from({ length: 5 }, (_, i) => notif({ id: `m${i}`, title: `Aviso ${i}` }));
    mockApi(many, 2);
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Aviso 0');
    await user.click(screen.getByRole('button', { name: /Sin leer/ }));
    await screen.findByText('Aviso 1');

    // Se marcan leídos los dos que se ven; con paginación por página, "Ver más" saltearía a los siguientes.
    await user.click((await screen.findAllByRole('button', { name: 'Marcar leída' }))[0]);
    await user.click((await screen.findAllByRole('button', { name: 'Marcar leída' }))[0]);
    await user.click(screen.getByRole('button', { name: /Ver más avisos/ }));
    expect(await screen.findByText('Aviso 2')).toBeInTheDocument();
    expect(screen.getByText('Aviso 3')).toBeInTheDocument();
  });

  it('CP-2373 — una respuesta tardía de un filtro anterior no pisa la del filtro actual', async () => {
    let releaseSlow: (value: unknown) => void = () => {};
    const slow = new Promise((resolve) => {
      releaseSlow = resolve;
    });
    const page = (list: unknown[]) => ({ items: list, total: list.length, hasMore: false, page: 1, limit: 50, totalPages: 1 });
    apiClient.mockImplementation((path: string) => {
      if (path === '/notifications/unread-count') return Promise.resolve({ count: 1 });
      // El pedido de "Sin leer" tarda; el de "Todas" responde enseguida.
      if (path.startsWith('/notifications?') && path.includes('isRead=false')) return slow;
      if (path.startsWith('/notifications?')) return Promise.resolve(page([notif({ id: 'a1', title: 'De la lista completa' })]));
      return Promise.resolve({});
    });
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('De la lista completa');

    await user.click(screen.getByRole('button', { name: /Sin leer/ }));
    await user.click(screen.getByRole('button', { name: 'Todas' }));
    releaseSlow(page([notif({ id: 'u1', title: 'Solo sin leer' })]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByText('De la lista completa')).toBeInTheDocument();
    expect(screen.queryByText('Solo sin leer')).not.toBeInTheDocument();
  });

  it('si traer más avisos falla lo dice y se puede reintentar', async () => {
    const many = Array.from({ length: 3 }, (_, i) => notif({ id: `m${i}`, title: `Aviso ${i}` }));
    mockApi(many, 2);
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Aviso 0');
    const impl = apiClient.getMockImplementation()!;
    apiClient.mockImplementation((path: string, init?: { method?: string }) =>
      path.includes('beforeId=') ? Promise.reject(new Error('red')) : impl(path, init),
    );
    await user.click(screen.getByRole('button', { name: /Ver más avisos/ }));
    expect(await screen.findByText('No se pudieron cargar más avisos. Intentá de nuevo.')).toBeInTheDocument();
    apiClient.mockImplementation(impl);
    await user.click(screen.getByRole('button', { name: /Ver más avisos/ }));
    await screen.findByText('Aviso 2');
  });

  it('si marcar como leída falla vuelve a leer la lista', async () => {
    let reads = 0;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method) return Promise.reject(new Error('red'));
      if (path === '/notifications/unread-count') return Promise.resolve({ count: 1 });
      if (path === '/portal-access-reviews') return Promise.resolve({ items: [] });
      reads += 1;
      return Promise.resolve({ items: [notif({ id: 'n1', title: 'Solo una' })], total: 1 });
    });
    const user = userEvent.setup();
    renderEs(<NotificationsPage />);
    await screen.findByText('Solo una');
    await user.click(screen.getByRole('button', { name: /Marcar leída/ }));
    await waitFor(() => expect(reads).toBe(2));
    await user.click(screen.getByRole('button', { name: 'Marcar todas como leídas' }));
    await waitFor(() => expect(reads).toBe(3));
  });

  it('si la carga falla lo dice y deja reintentar', async () => {
    apiClient.mockRejectedValueOnce(new Error('red'));
    renderEs(<NotificationsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar las notificaciones.');
    mockApi([notif({ id: 'n1', title: 'Ya cargó' })]);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByText('Ya cargó')).toBeInTheDocument();
  });

  it('sin avisos muestra el estado vacío y deshabilita el botón', async () => {
    mockApi([]);
    renderEs(<NotificationsPage />);
    expect(await screen.findByText('No tenés notificaciones')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marcar todas como leídas' })).toBeDisabled();
  });
});
