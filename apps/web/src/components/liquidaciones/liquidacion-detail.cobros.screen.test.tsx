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
  useAuth: () => ({ user: { id: 'u1', role: 'Liquidaciones', firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Liquidaciones', firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones/l-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { LiquidacionDetail } from './liquidacion-detail';

const nb = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

const PAYMENT = {
  id: 'pay-1',
  amount: '100000.10',
  method: 'Efectivo',
  paidAt: '2026-11-05T12:00:00.000Z',
  receivedBy: 'Inmobiliaria',
  receipt: { id: 'r-1', series: 'RECIBO_COBRO', number: 7, label: '00000007' },
};

function liquidacion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'l-1',
    status: 'Enviada',
    period: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-10T00:00:00.000Z',
    total: '250000.3',
    currency: 'ARS',
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-02T12:00:00.000Z',
    contract: { id: 'c-1', property: { id: 'p-1', title: 'Depto de prueba' } },
    lineItems: [{ id: 'li-1', type: 'Alquiler', description: 'Alquiler', amount: '250000.3' }],
    payments: [PAYMENT],
    paidAmount: '100000.10',
    balance: '150000.20',
    ...overrides,
  };
}

function wrap() {
  return (
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>
        <LiquidacionDetail liquidacionId="l-1" />
      </ConfirmProvider>
    </NextIntlClientProvider>
  );
}

async function mount(data: () => unknown, onWrite: (path: string, init: { method?: string; body?: string }) => Promise<unknown> = () => Promise.resolve({})) {
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    if (init?.method) return onWrite(path, init);
    if (path === '/liquidaciones/l-1') return Promise.resolve(data());
    if (path === '/financial-accounts') return Promise.resolve({ items: [] });
    return Promise.resolve({});
  });
  render(wrap());
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}

describe('LiquidacionDetail: cobros coherentes', () => {
  beforeEach(() => apiClient.mockReset());

  it('CP-1820 (DEF-250) — no ofrece "Marcar como pagada": Pagada la fija el registro de cobros', async () => {
    await mount(() => liquidacion());
    expect(screen.getByRole('button', { name: 'Marcar como vencida' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anular' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pagada/i })).not.toBeInTheDocument();
  });

  it('CP-1821 (DEF-254) — el saldo y el monto propuesto son los de la API, sin restas en coma flotante', async () => {
    const user = await mount(() => liquidacion());
    expect(nb(document.body.textContent)).toContain('$ 150.000,20');
    await user.click(screen.getByRole('button', { name: 'Registrar pago' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Monto/)).toHaveValue(150000.2);
    expect(nb(dialog.textContent)).toContain('$ 150.000,20');
  });

  it('CP-1822 (DEF-251) — anular con cobros vigentes no pide confirmación: dice qué cobros lo impiden y cómo seguir', async () => {
    const user = await mount(() => liquidacion());
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    const notice = await screen.findByText(/No se puede anular: la liquidación tiene un cobro vigente/);
    const box = notice.closest('[role="alert"]') as HTMLElement;
    expect(nb(box.textContent)).toContain('$ 100.000,10');
    expect(nb(box.textContent)).toContain('recibo 00000007');
    expect(nb(box.textContent)).toContain('Anulá primero cada cobro');
    expect(apiClient.mock.calls.some(([, init]) => init?.method)).toBe(false);
  });

  it('CP-1823 (DEF-251) — si la API responde 409 con los cobros, se muestran igual', async () => {
    const user = await mount(
      () => liquidacion({ payments: [], paidAmount: '0.00', balance: '250000.30' }),
      () =>
        Promise.reject(
          new ApiRequestError(409, 'LIQUIDACION_HAS_ACTIVE_PAYMENTS', 'La liquidación tiene un cobro vigente', {
            error: 'LIQUIDACION_HAS_ACTIVE_PAYMENTS',
            payments: [{ id: 'pay-9', amount: '5000.00', paidAt: '2026-11-06T12:00:00.000Z', receipt: { label: '00000009' } }],
          }),
        ),
    );
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    const notice = await screen.findByText(/No se puede anular/);
    expect(nb((notice.closest('[role="alert"]') as HTMLElement).textContent)).toContain('recibo 00000009');
  });

  it('CP-1824 — anular un cobro pide el motivo, llama a la API y recarga; el anulado se ve tachado y con su motivo', async () => {
    let voided = false;
    const user = await mount(
      () =>
        voided
          ? liquidacion({
              payments: [{ ...PAYMENT, voidedAt: '2026-11-07T12:00:00.000Z', voidReason: 'cheque rechazado' }],
              paidAmount: '0.00',
              balance: '250000.30',
            })
          : liquidacion(),
      (path) => {
        voided = true;
        return Promise.resolve({ path });
      },
    );
    await user.click(screen.getByRole('button', { name: 'Anular cobro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anular cobro' });
    expect(nb(dialog.textContent)).toContain('Recibo 00000007');
    await user.click(within(dialog).getByRole('button', { name: 'Anular cobro' }));
    expect(await within(dialog).findByText('Escribí el motivo de la anulación.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Motivo/), 'cheque rechazado');
    await user.click(within(dialog).getByRole('button', { name: 'Anular cobro' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/payments/pay-1/void', {
        method: 'POST',
        body: JSON.stringify({ reason: 'cheque rechazado' }),
      }),
    );
    expect(await screen.findByText(/Anulado el .*: cheque rechazado/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular cobro' })).not.toBeInTheDocument();
    expect(nb(document.body.textContent)).toContain('$ 250.000,30');
  });

  it('CP-1825 (DEF-269) — enviar pide confirmación: le escribe al inquilino', async () => {
    const user = await mount(() => liquidacion({ status: 'Aprobada', payments: [], paidAmount: '0.00', balance: '250000.30' }));
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText(/Al enviarla, se le manda por correo al inquilino/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([, init]) => init?.method)).toBe(false);
  });

  it('CP-1826 (DEF-258) — un error que no es 404 no se muestra como "no existe": ofrece volver a intentar', async () => {
    let fail = true;
    apiClient.mockImplementation(() =>
      fail ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'boom')) : Promise.resolve(liquidacion()),
    );
    render(wrap());
    expect(await screen.findByText('No pudimos cargar las liquidaciones')).toBeInTheDocument();
    expect(screen.queryByText('No encontramos esta liquidación')).not.toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Volver a intentar' }));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('CP-1827 — un concepto se guarda con el importe como texto decimal (acepta coma) y rechaza más de 2 decimales', async () => {
    const user = await mount(() => liquidacion({ status: 'Borrador', payments: [], paidAmount: '0.00', balance: '250000.30' }));
    await user.click(screen.getByRole('button', { name: /Agregar concepto/ }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Tipo de concepto'), 'Extra');
    await user.type(within(dialog).getByLabelText('Descripción'), 'Llave');
    await user.type(within(dialog).getByLabelText(/Importe|Monto/), '1500.555');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('El importe tiene que ser un número con hasta 2 decimales.')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(/Importe|Monto/));
    await user.type(within(dialog).getByLabelText(/Importe|Monto/), '1500.5');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/line-items', {
        method: 'POST',
        body: JSON.stringify({ type: 'Extra', description: 'Llave', amount: '1500.5' }),
      }),
    );
  });

  it('CP-1873 (DEF-273) — solo el último cobro vigente ofrece «Anular cobro»; los anteriores explican por qué', async () => {
    const older = { ...PAYMENT, id: 'pay-0', amount: '50000', createdAt: '2026-11-04T12:00:00.000Z', receipt: null };
    const newer = { ...PAYMENT, id: 'pay-1', createdAt: '2026-11-05T12:00:00.000Z' };
    await mount(() => liquidacion({ payments: [older, newer], paidAmount: '150000.10', balance: '100000.20' }));
    expect(screen.getAllByRole('button', { name: 'Anular cobro' })).toHaveLength(1);
    expect(screen.getByText(/anulá primero los cobros posteriores/)).toBeInTheDocument();
  });

  it('CP-1874 (DEF-273) — si la parte del locador ya se entregó, muestra los importes y confirma con la deuda', async () => {
    const bodies: unknown[] = [];
    const user = await mount(
      () => liquidacion(),
      (_path, init) => {
        const body = JSON.parse(init.body ?? '{}');
        bodies.push(body);
        if (!body.acknowledgeLessorDebt) {
          return Promise.reject(
            new ApiRequestError(409, 'LESSOR_SHARE_ALREADY_DELIVERED', 'ya entregada', {
              error: 'LESSOR_SHARE_ALREADY_DELIVERED',
              delivered: [{ personId: 'a', name: 'Ana Locadora', currency: 'ARS', amount: '46500.00', via: 'custody', balanceAfter: '-46500.00' }],
              coverAccounts: [{ currency: 'ARS', id: 'caja', name: 'Caja ARS' }],
            }),
          );
        }
        return Promise.resolve({});
      },
    );
    await user.click(screen.getByRole('button', { name: 'Anular cobro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Anular cobro' });
    await user.type(within(dialog).getByLabelText(/Motivo/), 'cheque rechazado');
    await user.click(within(dialog).getByRole('button', { name: 'Anular cobro' }));
    const warning = await within(dialog).findByText(/ya se le entregó/);
    const alert = nb((warning.closest('[role="alert"]') as HTMLElement).textContent);
    expect(alert).toContain('Ana Locadora: $ 46.500,00');
    // La cuenta que pone lo entregado y el saldo con el que queda el locador (tercera revisión).
    expect(alert).toMatch(/Su cuenta corriente queda en .*46\.500,00/);
    expect(alert).toContain('la cuenta Caja ARS (ARS)');
    await user.click(within(dialog).getByRole('button', { name: 'Anular y dejar al locador debiendo' }));
    await waitFor(() => expect(bodies).toEqual([{ reason: 'cheque rechazado' }, { reason: 'cheque rechazado', acknowledgeLessorDebt: true }]));
  });

  it('CP-1875 (DEF-278) — una liquidación sin nada que cobrar se cierra sin cobro, tras confirmar', async () => {
    const user = await mount(
      () => liquidacion({ total: '0', lineItems: [], payments: [], paidAmount: '0.00', balance: '0.00' }),
      () => Promise.resolve({}),
    );
    await user.click(screen.getByRole('button', { name: 'Cerrar sin cobro' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/close-without-payment', { method: 'POST' }),
    );
  });

  it('CP-1876 (DEF-276) — las compensaciones de un cobro anulado se muestran anuladas', async () => {
    await mount(() =>
      liquidacion({
        payments: [
          {
            ...PAYMENT,
            receivedBy: 'Locador',
            voidedAt: '2026-11-07T12:00:00.000Z',
            voidReason: 'error',
            compensations: [{ id: 'c1', fromLessorId: 'x', toLessorId: 'y', amount: '1000', voidedAt: '2026-11-07T12:00:00.000Z' }],
          },
        ],
        paidAmount: '0.00',
        balance: '250000.30',
      }),
    );
    expect(screen.getByText(/· anulada/)).toBeInTheDocument();
  });

  it('CP-1889 (N5) — con descuentos mayores que el subtotal, el borrador lo avisa y aprobar pide confirmarlo', async () => {
    const user = await mount(
      () => liquidacion({ status: 'Revision', total: '0', discountExcess: '20000.00', payments: [], paidAmount: '0.00', balance: '0.00' }),
      () => Promise.resolve({}),
    );
    expect(nb(screen.getByText(/el excedente no se traslada a otro período/).textContent)).toContain('$ 20.000,00');
    await user.click(screen.getByRole('button', { name: 'Aprobar' }));
    expect(await screen.findByText(/ni se le devuelve al inquilino/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some(([path]) => String(path).endsWith('/transition'))).toBe(false);
  });

  it('CP-1890 (N5) — una aprobada de total cero no ofrece «Cerrar sin cobro»: se envía primero', async () => {
    await mount(() => liquidacion({ status: 'Aprobada', total: '0', lineItems: [], payments: [], paidAmount: '0.00', balance: '0.00' }));
    expect(screen.queryByRole('button', { name: 'Cerrar sin cobro' })).not.toBeInTheDocument();
  });

  it('CP-1891 (N5) — la cerrada sin cobro figura así, sin fecha de pago', async () => {
    await mount(() =>
      liquidacion({
        status: 'Pagada',
        total: '0',
        lineItems: [],
        payments: [],
        paidAmount: '0.00',
        balance: '0.00',
        paidAt: null,
        closedWithoutPaymentAt: '2026-11-20T12:00:00.000Z',
      }),
    );
    expect(screen.getByText('Cerrada sin cobro')).toBeInTheDocument();
  });

  it('CP-1892 (N8) — con la misma fecha de creación, el último es el de id mayor (el mismo que elige la API)', async () => {
    const at = '2026-11-05T12:00:00.000Z';
    const a = { ...PAYMENT, id: 'pay-a', amount: '50000', createdAt: at, receipt: null };
    const b = { ...PAYMENT, id: 'pay-b', createdAt: at };
    await mount(() => liquidacion({ payments: [b, a], paidAmount: '150000.10', balance: '100000.20' }));
    const voidButtons = screen.getAllByRole('button', { name: 'Anular cobro' });
    expect(voidButtons).toHaveLength(1);
    // El de id mayor (pay-b, $ 100.000,10) es el que se anula; el otro explica por qué no.
    expect(nb(voidButtons[0].closest('li')?.textContent ?? '')).toContain('100.000,10');
  });
});
