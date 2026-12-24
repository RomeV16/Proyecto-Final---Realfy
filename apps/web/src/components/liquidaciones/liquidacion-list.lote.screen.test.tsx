// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));

import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { LiquidacionList } from './liquidacion-list';

const nb = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

function item(id: string, title: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: 'Borrador',
    period: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-10T00:00:00.000Z',
    total: '100000',
    currency: 'ARS',
    tenantName: `Inquilino de ${title}`,
    paidAmount: '0.00',
    balance: '100000.00',
    contract: { id: `c-${id}`, property: { id: `p-${id}`, title } },
    ...overrides,
  };
}

const ROWS = [
  item('l-1', 'Unidad uno'),
  item('l-2', 'Unidad dos', { status: 'Revision' }),
  item('l-3', 'Unidad tres', { status: 'Aprobada' }),
  item('l-4', 'Unidad cuatro', { status: 'Enviada', paidAmount: '40000.00', balance: '60000.00' }),
];

function mount(onWrite: (path: string, body: unknown) => unknown, extra: Record<string, unknown> = {}) {
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    // Generar el mes encola una tarea y la pantalla consulta su resultado.
    if (init?.method && path === '/liquidaciones/generate') return Promise.resolve({ jobId: 'j1', status: 'Pendiente', total: null, processed: 0, progress: null, result: null, error: null });
    if (String(path).startsWith('/liquidaciones/generate/')) {
      return Promise.resolve({ jobId: 'j1', status: 'Terminada', total: 1, processed: 1, progress: 100, result: onWrite('/liquidaciones/generate', {}), error: null });
    }
    if (init?.method) return Promise.resolve(onWrite(path, JSON.parse(init.body ?? '{}')));
    if (String(path).startsWith('/liquidaciones?')) return Promise.resolve({ items: ROWS, total: ROWS.length, page: 1, limit: 100, totalPages: 1, ...extra });
    return Promise.resolve({});
  });
  render(
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>
        <LiquidacionList />
      </ConfirmProvider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

describe('LiquidacionList: acciones en lote, generación y totales', () => {
  beforeEach(() => apiClient.mockReset());

  it('CP-1830 (DEF-259) — el inquilino sale de la fila: no se recorren los contratos de a 100', async () => {
    mount(() => ({}));
    expect(await screen.findByText(/Inquilino de Unidad uno/)).toBeInTheDocument();
    expect(apiClient.mock.calls.some(([path]) => String(path).startsWith('/contracts'))).toBe(false);
  });

  it('CP-1831 (DEF-252) — aprobar ofrece solo las que se pueden, confirma cuántas y cuáles se omiten, e informa las que fallaron', async () => {
    const user = mount((path, body) => {
      expect(path).toBe('/liquidaciones/bulk-approve');
      expect(body).toEqual({ ids: ['l-1', 'l-2'] });
      return {
        processed: 1,
        failed: 1,
        total: 2,
        failures: [{ id: 'l-2', error: 'ADJUSTMENT_PENDING', message: 'El ajuste del 2026-11-01 todavía no se aplicó' }],
      };
    });
    await screen.findByText('Unidad uno');
    // Las cuatro filas del mes seleccionadas: dos se pueden aprobar, una enviar.
    await user.click(screen.getByRole('checkbox', { name: 'Seleccionar todas' }));
    expect(screen.getByRole('button', { name: 'Aprobar 2 liquidaciones' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Enviar 1 liquidación' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Aprobar 2 liquidaciones' }));
    const confirmText = await screen.findByText(/Se van a aprobar 2 liquidaciones/);
    expect(confirmText.textContent).toContain('2 de la selección no están en borrador ni en revisión y se omiten.');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    const outcome = await screen.findByText(/1 liquidación aprobada/);
    const box = outcome.closest('[role="status"],[role="alert"]') as HTMLElement;
    expect(nb(box.textContent)).toContain('1 no se pudo');
    expect(within(box).getByRole('link', { name: 'Unidad dos' })).toHaveAttribute('href', '/es/liquidaciones/l-2');
    // El motivo en el idioma de la pantalla (código traducido).
    expect(nb(box.textContent)).toMatch(/ajuste/i);
  });

  it('CP-1798 — un borrador cuyo alquiler no coincide con el contrato vuelve en el resultado con su motivo y su enlace', async () => {
    const user = mount(() => ({
      processed: 1,
      failed: 1,
      total: 2,
      failures: [{ id: 'l-1', error: 'RENT_LINES_NOT_CONFORMING', message: 'El alquiler o las bonificaciones del borrador no son los que corresponden por contrato.' }],
    }));
    await screen.findByText('Unidad uno');
    await user.click(screen.getByRole('checkbox', { name: 'Seleccionar todas' }));
    await user.click(screen.getByRole('button', { name: 'Aprobar 2 liquidaciones' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    const outcome = await screen.findByText(/1 liquidación aprobada/);
    const box = outcome.closest('[role="status"],[role="alert"]') as HTMLElement;
    expect(within(box).getByRole('link', { name: 'Unidad uno' })).toHaveAttribute('href', '/es/liquidaciones/l-1');
    expect(nb(box.textContent)).toContain('no coinciden con el contrato: abrila para restablecer lo calculado');
  });

  it('CP-1832 (DEF-252) — sin filas aptas el botón queda deshabilitado y no se llama a la API', async () => {
    const user = mount(() => ({}));
    await screen.findByText('Unidad cuatro');
    await user.click(screen.getByRole('checkbox', { name: /Unidad cuatro/ }));
    expect(screen.getByRole('button', { name: 'Aprobar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
  });

  it('CP-1833 (DEF-253) — generar el mes lista los contratos que no se liquidaron, con su motivo', async () => {
    const user = mount(() => ({
      created: 3,
      skipped: 1,
      notBilled: 1,
      failed: 1,
      failures: [{ contractId: 'c-9', property: 'Unidad nueve', reason: 'falta el alquiler del mes' }],
      adjustments: { applied: [], pending: [{ contractId: 'c-2' }] },
    }));
    await screen.findByText('Unidad uno');
    await user.click(screen.getByRole('button', { name: /Generar mes/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Generar/ }));
    const title = await screen.findByText(/Un contrato no se pudo liquidar/);
    const box = title.closest('[role="alert"]') as HTMLElement;
    expect(nb(box.textContent)).toContain('3 liquidaciones generadas');
    expect(nb(box.textContent)).toContain('1 primer mes que no se liquida');
    expect(nb(box.textContent)).toContain('1 ajuste del mes sigue pendiente');
    expect(within(box).getByRole('link', { name: 'Unidad nueve' })).toHaveAttribute('href', '/es/contracts/c-9');
    expect(nb(box.textContent)).toContain('falta el alquiler del mes');
  });

  it('CP-1835 (DEF-272) — una enviada con el vencimiento pasado se marca vencida aunque el estado siga Enviada', async () => {
    const row = item('l-9', 'Unidad nueve', { status: 'Enviada', isOverdue: true, dueDate: '2026-01-10T00:00:00.000Z' });
    mount(() => ({}), { items: [row], total: 1 });
    await screen.findByText('Unidad nueve');
    expect(nb(document.body.textContent)).toMatch(/Venció hace \d+ días/);
    // El atajo de «Para atender», además de la opción «Vencida» del filtro.
    expect(screen.getAllByRole('button', { name: /vencida/i })).toHaveLength(2);
  });

  it('CP-1834 (DEF-255) — los totales del mes son los del servidor: lo cobrado incluye el pago parcial', async () => {
    mount(() => ({}), {
      summary: [
        { period: '2026-11', currency: 'ARS', count: 4, issued: '400000.00', collected: '40000.00', pending: '300000.00', overdue: '60000.00' },
      ],
    });
    await screen.findByText('Unidad uno');
    const month = screen.getByRole('region', { name: 'Noviembre 2026' });
    const text = nb(month.textContent);
    expect(text).toContain('$ 400.000,00');
    expect(text).toContain('$ 40.000,00');
    expect(text).toContain('$ 60.000,00');
  });
});
