// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, failure } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  failure: { error: null as Error | null },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) =>
    failure.error ? Promise.reject(failure.error) : apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/pagos',
}));

import PagosPage from './page';

const norm = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

interface Row {
  id: string;
  amount: string;
  currency: string;
  method: string;
  paidAt: string;
  reference?: string;
  property?: string | null;
  tenantName?: string | null;
  voidedAt?: string | null;
  liquidacion?: { period?: string; contract?: { id: string } };
}

const payments: Row[] = [
  {
    id: 'pay1',
    amount: '100000',
    currency: 'ARS',
    method: 'Transferencia',
    paidAt: '2026-11-01T12:00:00.000Z',
    reference: 'TRF 1203',
    property: 'Depto Sintético',
    tenantName: 'Iván Ficticio',
    liquidacion: { period: '2026-10-01T00:00:00.000Z', contract: { id: 'c-1' } },
  },
  {
    id: 'pay1b',
    amount: '25000.5',
    currency: 'ARS',
    method: 'Efectivo',
    paidAt: '2026-11-01T15:00:00.000Z',
    liquidacion: { period: '2026-11-01T00:00:00.000Z', contract: { id: 'otro' } },
  },
  {
    id: 'pay1c',
    amount: '9999',
    currency: 'ARS',
    method: 'Efectivo',
    paidAt: '2026-11-02T15:00:00.000Z',
    voidedAt: '2026-11-03T12:00:00.000Z',
    liquidacion: { period: '2026-11-01T00:00:00.000Z' },
  },
  { id: 'pay2', amount: '50000.5', currency: 'ARS', method: 'MercadoPago', paidAt: '2026-10-05T12:00:00.000Z' },
  {
    id: 'pay3',
    amount: '1000',
    currency: 'USD',
    method: 'Criptomoneda',
    paidAt: '2026-10-06T12:00:00.000Z',
    liquidacion: { period: '2026-09-01T00:00:00.000Z' },
  },
];

/** Como la API: el mes se filtra y pagina en el servidor y los totales son del mes entero, sin los anulados. */
function serve(rows: Row[], month: string, page: number, limit: number) {
  const ofMonth = rows.filter((p) => p.paidAt.slice(0, 7) === month);
  const active = ofMonth.filter((p) => !p.voidedAt);
  const sum = (list: Row[]) => list.reduce((acc, p) => acc + Math.round(Number(p.amount) * 100), 0);
  const currencies = [...new Set(active.map((p) => p.currency))];
  return {
    items: ofMonth.slice((page - 1) * limit, page * limit),
    total: ofMonth.length,
    totalPages: Math.max(1, Math.ceil(ofMonth.length / limit)),
    totals: currencies.map((currency) => {
      const list = active.filter((p) => p.currency === currency);
      return { currency, count: list.length, amount: (sum(list) / 100).toFixed(2) };
    }),
    byMethod: currencies.flatMap((currency) =>
      [...new Set(active.filter((p) => p.currency === currency).map((p) => p.method))].map((method) => {
        const list = active.filter((p) => p.currency === currency && p.method === method);
        return { currency, method, count: list.length, amount: (sum(list) / 100).toFixed(2) };
      }),
    ),
  };
}

const DEBT = {
  byCurrency: [
    { currency: 'ARS', vencida: { count: 1, monto: '125000.40' }, pendiente: { count: 2, monto: '300000.00' } },
    { currency: 'USD', vencida: { count: 1, monto: '800.00' }, pendiente: { count: 0, monto: '0.00' } },
  ],
};

function mockApi(rows = payments, limit?: number) {
  apiClient.mockImplementation((path: string) => {
    const url = new URL(path, 'http://x');
    if (url.pathname === '/payments' && url.searchParams.get('month')) {
      return Promise.resolve(
        serve(rows, url.searchParams.get('month')!, Number(url.searchParams.get('page')), limit ?? Number(url.searchParams.get('limit'))),
      );
    }
    if (path === '/payments/debt') return Promise.resolve(DEBT);
    if (path.endsWith('/invoices')) return Promise.resolve({ comprobantes: [], jobs: [] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

describe('PagosPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    failure.error = null;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T12:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('CP-1846 (DEF-256) — pide el mes al servidor y usa sus totales: cobrado, reparto por medio de pago y deuda por moneda', async () => {
    mockApi();
    renderEs(<PagosPage />);
    expect(await screen.findByRole('heading', { name: 'Noviembre de 2026' })).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/payments?month=2026-11&includeVoided=true&page=1&limit=200');
    const summary = within(screen.getByRole('region', { name: 'Resumen del mes' }));
    const collected = norm(summary.getByText('Cobrado en el mes').parentElement!.textContent);
    expect(collected).toContain('$ 125.000,50');
    expect(collected).toContain('2 pagos registrados');
    const all = norm(document.body.textContent);
    expect(all).toContain('80 %');
    expect(all).toContain('20 %');
    // La deuda por moneda y con centavos (DEF-257): no se suman pesos y dólares.
    expect(all).toContain('$ 125.000,40');
    expect(all).toContain('$ 300.000,00');
    expect(all).toContain('US$ 800,00');
    expect(summary.getByLabelText('Por cobrar en USD')).toBeInTheDocument();
    expect(all).toContain('Mes en curso');
    expect(summary.getByRole('link', { name: /Ir a cobranza/ })).toBeInTheDocument();
  });

  it('el extracto agrupa por día con propiedad, inquilino, referencia y medio; el anulado se lista tachado y no suma', async () => {
    mockApi();
    renderEs(<PagosPage />);
    const statement = within(await screen.findByRole('region', { name: 'Extracto de cobros' }));
    expect(await statement.findByText('Depto Sintético')).toBeInTheDocument();
    expect(statement.getByText('Liquidación de octubre de 2026 · Iván Ficticio · Ref. TRF 1203')).toBeInTheDocument();
    expect(statement.getAllByText('Liquidación de noviembre de 2026').length).toBeGreaterThan(0);
    expect(statement.getByText('Anulado')).toBeInTheDocument();
    const text = norm(document.body.textContent);
    expect(text).toContain('Total del día · 2 pagos');
    expect(text).toContain('Total del día · 0 pagos');
    expect(text).toContain('Total del mes · 2 pagos');
    expect(text).toContain('$ 125.000,50');
    expect(screen.getAllByRole('button', { name: 'Facturación' })).toHaveLength(2);
  });

  it('las flechas piden cada mes al servidor; un mes viejo se alcanza aunque haya muchos cobros después', async () => {
    const user = userEvent.setup();
    mockApi();
    renderEs(<PagosPage />);
    await screen.findByRole('heading', { name: 'Noviembre de 2026' });
    expect(screen.getByRole('button', { name: 'Mes siguiente' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Mes anterior' }));
    expect(await screen.findByRole('heading', { name: 'Octubre de 2026' })).toBeInTheDocument();
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/payments?month=2026-10&includeVoided=true&page=1&limit=200'));
    const text = norm(document.body.textContent);
    expect(text).toContain('Criptomoneda');
    expect(text).toContain('Además, US$ 1.000,00 en 1 pago');
    expect(text).toContain('Cobro sin liquidación asociada');
    await user.click(screen.getByRole('button', { name: 'Mes anterior' }));
    expect(await screen.findByRole('heading', { name: 'Septiembre de 2026' })).toBeInTheDocument();
    expect(await screen.findByText('No hay cobros en este mes')).toBeInTheDocument();
  });

  it('trae todas las páginas del mes', async () => {
    mockApi(payments, 1);
    renderEs(<PagosPage />);
    await screen.findByText('Depto Sintético');
    expect(apiClient).toHaveBeenCalledWith('/payments?month=2026-11&includeVoided=true&page=3&limit=200');
    expect(norm(document.body.textContent)).toContain('Total del mes · 2 pagos');
  });

  it('abre la facturación por cuenta del locador de un pago', async () => {
    const user = userEvent.setup();
    mockApi();
    renderEs(<PagosPage />);
    const buttons = await screen.findAllByRole('button', { name: 'Facturación' });
    await user.click(buttons[0]);
    expect(await screen.findByText('Facturación del cobro por cuenta del locador')).toBeInTheDocument();
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/payments/pay1/invoices'));
  });

  it('sin pagos en el mes muestra el vacío y el resumen en cero', async () => {
    mockApi([]);
    renderEs(<PagosPage />);
    expect(await screen.findByText('No hay cobros en este mes')).toBeInTheDocument();
    expect(screen.getByText('Sin pagos registrados')).toBeInTheDocument();
    expect(screen.getByText('Sin cobros en este mes.')).toBeInTheDocument();
  });

  it('si falla la carga lo avisa y reintentar vuelve a pedir los pagos', async () => {
    const user = userEvent.setup();
    failure.error = new Error('red');
    renderEs(<PagosPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los pagos.');
    failure.error = null;
    mockApi();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Depto Sintético')).toBeInTheDocument();
  });

  it('si solo falla la deuda lo dice sin romper el extracto', async () => {
    apiClient.mockImplementation((path: string) => {
      if (path.startsWith('/payments?month=')) return Promise.resolve(serve(payments, '2026-11', 1, 200));
      return Promise.reject(new Error('red'));
    });
    renderEs(<PagosPage />);
    expect(await screen.findByText('No se pudo calcular la deuda.')).toBeInTheDocument();
    expect(screen.getByText('Ref. TRF 1203', { exact: false })).toBeInTheDocument();
  });
});
