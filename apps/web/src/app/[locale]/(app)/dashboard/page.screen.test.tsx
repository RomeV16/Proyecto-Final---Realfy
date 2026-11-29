// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => {
  // Mismo objeto mientras el rol no cambie: la página recarga cuando cambia `user`.
  const cache = new Map<string, object>();
  const current = () => {
    if (!cache.has(auth.role)) {
      cache.set(auth.role, { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' });
    }
    return cache.get(auth.role)!;
  };
  return {
    useAuth: () => ({ user: current(), isLoading: false }),
    useOptionalAuth: () => ({ user: current() }),
  };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/dashboard',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/components/dashboard/daily-priorities', () => ({
  DailyPriorities: () => <div data-testid="prioridades" />,
}));
vi.mock('@/components/dashboard/portfolio-analytics', () => ({
  PortfolioAnalytics: () => <div data-testid="analitica" />,
}));

import DashboardPage from './page';

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);
vi.stubGlobal('ResizeObserver', FakeObserver);

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

function stats(overrides: Record<string, unknown> = {}) {
  return {
    currency: 'ARS',
    monthlyRentRoll: 1250000,
    avgRent: 250000,
    portfolioValue: 90000000,
    totalProperties: 8,
    occupiedUnits: 5,
    vacantUnits: 3,
    occupancyRate: 62,
    activeContracts: 5,
    collections: { total: 1000000, pagada: 600000, pendiente: 250000, vencida: 150000, rate: 60 },
    delinquency: { overdueAmount: 150000, rate: 12 },
    tickets: { open: 4, urgent: 1 },
    pendingLiquidaciones: 2,
    totalServices: 3,
    expiringContracts: { within30: 1, within60: 1, within90: 2 },
    propertiesByType: [
      { type: 'Departamento', count: 5 },
      { type: 'Casa', count: 3 },
    ],
    revenueTrend: [
      { month: 'Ago', expected: 1000000, collected: 900000 },
      { month: 'Sep', expected: 1100000, collected: 1000000 },
    ],
    agenda: {
      expiring: [
        { id: 'c1', property: 'Depto Uno', tenant: 'Luis Inventado', endDate: '2026-11-20T00:00:00.000Z', daysLeft: 20 },
        { id: 'c2', property: 'Depto Dos', tenant: 'Marta Ficticia', endDate: '2027-01-20T00:00:00.000Z', daysLeft: 70 },
        { id: 'c3', property: 'Casa Tres', tenant: 'Pedro Falso', endDate: '2027-01-25T00:00:00.000Z', daysLeft: 75 },
        { id: 'c4', property: 'Casa Cuatro', tenant: 'Sol Nadie', endDate: '2027-01-26T00:00:00.000Z', daysLeft: 80 },
      ],
      collections: [
        { id: 'p1', property: 'Depto Uno', period: '2026-11-01T00:00:00.000Z', amount: 100000, status: 'Vencida' },
        { id: 'p2', property: 'Depto Dos', period: '2026-11-01T00:00:00.000Z', amount: 120000, status: 'Pendiente' },
      ],
      tickets: [
        { id: 't1', title: 'Pérdida de agua', priority: 'Urgente', status: 'Abierto', property: 'Depto Uno' },
        { id: 't2', title: 'Timbre roto', priority: 'Baja', status: 'Abierto', property: 'Casa Tres' },
      ],
    },
    ...overrides,
  };
}

function mockApi(data: unknown, tenantFails = false) {
  apiClient.mockImplementation((path: string) => {
    if (path === '/tenants/me') {
      return tenantFails
        ? Promise.reject(new Error('sin tenant'))
        : Promise.resolve({ id: 'tn', name: 'Inmobiliaria Prueba', brandPrimary: '#112233' });
    }
    if (path === '/dashboard/stats') return Promise.resolve(data);
    return Promise.resolve({});
  });
}

describe('DashboardPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('muestra importes, KPIs y agenda con formato de lib/format', async () => {
    mockApi(stats());
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1, name: /Ana/ });
    expect(screen.getByText('Inmobiliaria Prueba')).toBeInTheDocument();
    expect(norm(document.body.textContent)).toContain('$ 1.250.000');
    expect(document.body.textContent).toContain('$250K');
    expect(norm(document.body.textContent)).toContain('$ 100.000');
    expect(screen.getByText('Pérdida de agua')).toBeInTheDocument();
    expect(screen.getAllByText('20 días').length).toBeGreaterThan(0);
    expect(screen.getByText('Departamento')).toBeInTheDocument();
  });

  it('CP-2059 — los importes en otra moneda van en su propio bloque y la agenda muestra la moneda de cada deuda', async () => {
    mockApi(
      stats({
        byCurrency: [
          {
            currency: 'USD',
            monthlyRentRoll: 1800,
            activeContracts: 2,
            collections: { total: 2000, pagada: 1000, pendiente: 600, vencida: 400, rate: 50 },
            delinquency: { overdueAmount: 400 },
          },
        ],
        agenda: {
          expiring: [],
          collections: [
            { id: 'p9', property: 'Depto Dólares', period: '2026-11-01T00:00:00.000Z', amount: 900, currency: 'USD', status: 'Pendiente' },
          ],
          tickets: [],
        },
      }),
    );
    renderEs(<DashboardPage />);
    const block = await screen.findByTestId('currency-USD');
    expect(norm(block.textContent)).toContain('US$ 1.800');
    expect(screen.getByText('Otras monedas')).toBeInTheDocument();
    expect(norm(document.body.textContent)).toContain('US$ 900');
    // Los pesos de arriba no incluyen los dólares.
    expect(norm(document.body.textContent)).toContain('$ 1.250.000');
  });

  it('saluda sin género y cada indicador dice su unidad y su período', async () => {
    mockApi(stats());
    renderEs(<DashboardPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Hola, Ana' })).toBeInTheDocument();
    expect(screen.getByText('5 de 8 ocupadas')).toBeInTheDocument();
    expect(screen.getByText(/^Cobrado en /)).toBeInTheDocument();
    // El mes en curso es el último punto de la serie: 1.000.000 de 1.100.000.
    expect(screen.getByText('91 % de $1,1M liquidados')).toBeInTheDocument();
    expect(screen.getByText('Saldo vencido')).toBeInTheDocument();
    expect(screen.getByText('De todos los períodos')).toBeInTheDocument();
    expect(screen.getByText('1 de prioridad alta')).toBeInTheDocument();
    // La cobranza del último mes cerrado sale del punto anterior: 900.000 de 1.000.000.
    expect(screen.getByText('90 %', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(/^Cobranza de /)).toBeInTheDocument();
    expect(screen.queryByText(/Tasa de cobranza/)).not.toBeInTheDocument();
  });

  it('sin liquidaciones en el mes no muestra un porcentaje de cobranza', async () => {
    mockApi(
      stats({
        collections: { total: 150000, pagada: 0, pendiente: 0, vencida: 150000, rate: 0 },
        revenueTrend: [
          { month: 'Oct', expected: 0, collected: 0 },
          { month: 'Nov', expected: 0, collected: 0 },
        ],
      }),
    );
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('Sin liquidaciones aún')).toBeInTheDocument();
    expect(screen.getByText('sin liquidaciones ese mes')).toBeInTheDocument();
    expect(screen.getByText('Todavía no hay liquidaciones para graficar.')).toBeInTheDocument();
    expect(norm(document.body.textContent)).not.toContain('0 %');
  });

  it('con el mes del ciclo informado por la API nombra ese mes y el anterior', async () => {
    mockApi(
      stats({
        collections: {
          total: 1000000, pagada: 600000, pendiente: 250000, vencida: 150000, rate: 60,
          period: '2026-01', count: 3,
        },
      }),
    );
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('Cobrado en enero')).toBeInTheDocument();
    expect(screen.getByText('Cobranza de diciembre')).toBeInTheDocument();
    expect(screen.getByText('91 % de $1,1M liquidados')).toBeInTheDocument();
  });

  it('si la API avisa que el mes no tiene liquidaciones emitidas no muestra una tasa', async () => {
    mockApi(
      stats({
        collections: {
          total: 150000, pagada: 0, pendiente: 0, vencida: 150000, rate: 0,
          period: '2026-11', count: 0,
        },
        revenueTrend: [
          { month: 'Oct', expected: 1000000, collected: 900000 },
          { month: 'Nov', expected: 80000, collected: 0 },
        ],
      }),
    );
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('Cobrado en noviembre')).toBeInTheDocument();
    expect(screen.getByText('Sin liquidaciones aún')).toBeInTheDocument();
    expect(screen.getByText('Cobranza de octubre')).toBeInTheDocument();
  });

  it('CP-2019 — limita la agenda a tres filas y "Ver todos" cuenta el total real, no las cinco filas que trae la agenda', async () => {
    mockApi(
      stats({
        agenda: {
          ...stats().agenda,
          totals: { expiring: 12, collections: 9, tickets: 7 },
        },
      }),
    );
    renderEs(<DashboardPage />);
    const link = await screen.findByRole('link', { name: 'Ver todos (12)' });
    // El enlace lleva a los contratos activos que vencen en la misma ventana que se contó.
    const href = link.getAttribute('href')!;
    expect(href).toMatch(/^\/es\/contracts\?status=Activo&endDateFrom=\d{4}-\d{2}-\d{2}&endDateTo=\d{4}-\d{2}-\d{2}$/);
    expect(screen.queryByText('Casa Cuatro')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver todos (9)' }).getAttribute('href')).toBe(
      '/es/liquidaciones?status=Aprobada,Enviada,Pendiente,Vencida',
    );
    expect(screen.getByRole('link', { name: 'Ver todos (7)' }).getAttribute('href')).toBe('/es/tickets?status=open');
  });

  it('CP-2035 — cada indicador lleva a su pantalla con el filtro con que se contó', async () => {
    mockApi(
      stats({
        collections: { total: 1000000, pagada: 600000, pendiente: 250000, vencida: 150000, rate: 60, period: '2026-11', count: 3 },
        agenda: { ...stats().agenda, totals: { expiring: 4, collections: 2, tickets: 6 } },
      }),
    );
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/es/properties?operationType=Alquiler');
    expect(hrefs).toContain('/es/liquidaciones?status=Pagada&month=11&year=2026');
    expect(hrefs).toContain('/es/tickets?status=open');
    expect(hrefs).toContain('/es/contracts?status=Activo');
    // La agenda de tickets cuenta los abiertos (seis), no las filas que muestra.
    expect(screen.getByRole('link', { name: 'Ver todos (6)' }).getAttribute('href')).toBe('/es/tickets?status=open');
    // Una liquidación de la agenda lleva a su ficha, no al listado.
    expect(hrefs).toContain('/es/liquidaciones/p1');
  });

  it('CP-2021 — quien no puede ver morosidad no recibe un enlace a una pantalla prohibida', async () => {
    auth.role = 'Ventas';
    mockApi(stats());
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('/es/delinquency');
    expect(screen.getByText('Saldo vencido')).toBeInTheDocument();
  });

  it.each(['Admin', 'Gerente'])('%s ve prioridades y analítica de cartera', async (role) => {
    auth.role = role;
    mockApi(stats());
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByTestId('prioridades')).toBeInTheDocument();
    expect(screen.getByTestId('analitica')).toBeInTheDocument();
  });

  it.each(['Ventas', 'Liquidaciones', 'Soporte', 'Lectura'])(
    '%s no ve prioridades ni analítica',
    async (role) => {
      auth.role = role;
      mockApi(stats());
      renderEs(<DashboardPage />);
      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByTestId('prioridades')).not.toBeInTheDocument();
      expect(screen.queryByTestId('analitica')).not.toBeInTheDocument();
    },
  );

  it('muestra estados vacíos de la agenda y sin cobranzas no divide por cero', async () => {
    mockApi(
      stats({
        collections: { total: 0, pagada: 0, pendiente: 0, vencida: 0, rate: 0 },
        delinquency: { overdueAmount: 0, rate: 0 },
        tickets: { open: 0, urgent: 0 },
        pendingLiquidaciones: 0,
        agenda: { expiring: [], collections: [], tickets: [] },
      }),
      true,
    );
    renderEs(<DashboardPage />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('No hay cobranzas pendientes.')).toBeInTheDocument();
    expect(screen.getByText('No hay tickets abiertos.')).toBeInTheDocument();
    expect(screen.getByText(/Sin contratos por vencer/)).toBeInTheDocument();
    expect(screen.getByText('No hay liquidaciones del mes ni deuda vencida.')).toBeInTheDocument();
    expect(screen.getByText('Sin deuda vencida')).toBeInTheDocument();
    expect(screen.getByText('Ninguno urgente')).toBeInTheDocument();
    expect(screen.queryByText('Inmobiliaria Prueba')).not.toBeInTheDocument();
  });

  it('muestra el error con reintento si fallan las estadísticas', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/tenants/me' ? Promise.resolve(null) : Promise.reject(new Error('caído')),
    );
    renderEs(<DashboardPage />);
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});
