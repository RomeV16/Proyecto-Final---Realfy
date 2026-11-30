// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/liquidaciones/l-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/download', () => ({ downloadFile: vi.fn() }));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { downloadFile } from '@/lib/download';
import { toast } from '@/lib/toast';
import { LiquidacionDetail } from './liquidacion-detail';

const nb = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

function liquidacion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'l-1',
    status: 'Borrador',
    period: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-10T12:00:00.000Z',
    total: '110000',
    currency: 'ARS',
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-02T12:00:00.000Z',
    contract: {
      id: 'c-1',
      property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa 123', city: 'Ciudad Ejemplo' },
    },
    lineItems: [
      { id: 'li-1', type: 'Alquiler', description: 'Alquiler de noviembre [pid:abc]', amount: '100000' },
      { id: 'li-2', type: 'Extra', description: 'Expensas', amount: '15000' },
      { id: 'li-3', type: 'Descuento', description: 'Bonificación', amount: '5000' },
    ],
    payments: [],
    ...overrides,
  };
}

function mockApi(getData: () => unknown, onWrite: () => Promise<unknown> = () => Promise.resolve({})) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) return onWrite();
    if (path === '/liquidaciones/l-1') return Promise.resolve(getData());
    return Promise.resolve({});
  });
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

async function mount() {
  render(wrap());
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}

describe('LiquidacionDetail', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('muestra no encontrada si la API responde 404', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(404, 'LIQUIDACION_NOT_FOUND', 'La liquidación ya no existe.'));
    render(wrap());
    expect(await screen.findByText('No encontramos esta liquidación')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Volver/ })).toHaveAttribute('href', '/es/liquidaciones');
  });

  it('CP-1263 — avisa el ajuste pendiente que bloquea la aprobación', async () => {
    mockApi(() =>
      liquidacion({ warnings: [{ code: 'ADJUSTMENT_PENDING', adjustmentDate: '2026-12-01', scheduleId: 's-1' }] }),
    );
    await mount();
    expect(screen.getByText('Ajuste pendiente')).toBeInTheDocument();
    const notice = screen.getByText(/Falta aplicar el ajuste del alquiler del/);
    expect(notice).toHaveAttribute('role', 'alert');
    expect(nb(notice.textContent)).toMatch(/del 1 de diciembre de 2026:/);
  });

  describe('el alquiler frente al contrato', () => {
    const entry = (amount: string, over: Record<string, unknown> = {}) => ({
      lineItemId: null,
      type: 'Alquiler',
      period: '2026-11',
      amount,
      currency: 'ARS',
      description: '',
      provenance: 'generated',
      ...over,
    });
    const lines = [
      { id: 'li-1', type: 'Alquiler', description: 'Alquiler 11/2026', amount: '100000' },
      { id: 'li-9', type: 'Alquiler', description: 'Diferencia', amount: '7000', sourceType: 'Manual' },
      { id: 'li-2', type: 'Cargo', description: 'Llave', amount: '5000', sourceType: 'Manual' },
    ];
    const extra = entry('7000.00', { lineItemId: 'li-9', provenance: 'manual' });
    const check = (over: Record<string, unknown> = {}) => ({
      conforming: false,
      approvable: false,
      fingerprint: 'f'.repeat(64),
      contractBillsPeriod: true,
      expected: [entry('100000.00')],
      actual: [entry('100000.00', { lineItemId: 'li-1' }), extra],
      surplus: [extra],
      missing: [],
      currentTotal: '112000.00',
      restoredTotal: '105000.00',
      confirmation: null,
      ...over,
    });
    const section = () => screen.getByRole('region', { name: 'El alquiler de este borrador no coincide con el contrato' });

    it('CP-1798 — muestra la diferencia renglón por renglón, los dos totales y las dos acciones', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, total: '112000', rentCheck: check() }));
      await mount();
      const panel = within(section());
      expect(panel.getByRole('alert').textContent).toContain('no se puede aprobar ni enviar');
      expect(panel.getByText('Lo que corresponde por contrato')).toBeInTheDocument();
      expect(panel.getByText('Lo que tiene el borrador')).toBeInTheDocument();
      expect(panel.getAllByText('Sobra')).toHaveLength(1);
      expect(panel.queryByText('Falta')).not.toBeInTheDocument();
      expect(nb(section().textContent)).toContain('Total actual$ 112.000,00');
      expect(nb(section().textContent)).toContain('Total si restablecés lo calculado$ 105.000,00');
      expect(panel.getByRole('button', { name: 'Restablecer lo calculado' })).toBeInTheDocument();
      expect(panel.getByRole('button', { name: 'Confirmar estos importes' })).toBeInTheDocument();
      // El encabezado lo marca y el renglón cargado a mano lleva su origen.
      expect(screen.getAllByText('Alquiler distinto del contrato')).toHaveLength(1);
      expect(screen.getAllByText('Cargado a mano').length).toBeGreaterThanOrEqual(2);
    });

    it('CP-1798 — lo que falta se marca en lo que corresponde, y un período sin alquiler lo dice', async () => {
      const missing = entry('100000.00');
      mockApi(() =>
        liquidacion({
          status: 'Revision',
          lineItems: [],
          rentCheck: check({ actual: [], surplus: [], missing: [missing], expected: [missing], contractBillsPeriod: false }),
        }),
      );
      await mount();
      const panel = within(section());
      expect(panel.getAllByText('Falta')).toHaveLength(1);
      expect(panel.getByText('Ningún renglón')).toBeInTheDocument();
      expect(panel.getByText('Según el contrato, en este período no corresponde cobrar alquiler.')).toBeInTheDocument();
    });

    it('CP-1784 — restablecer pide confirmación con el total que queda y llama a la API', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check() }));
      const user = await mount();
      await user.click(within(section()).getByRole('button', { name: 'Restablecer lo calculado' }));
      expect(nb((await screen.findByText(/El total de la liquidación queda en/)).textContent)).toContain('$ 105.000,00');
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(apiClient).not.toHaveBeenCalledWith(expect.stringContaining('/rent-lines/'), expect.anything());

      await user.click(within(section()).getByRole('button', { name: 'Restablecer lo calculado' }));
      const buttons = await screen.findAllByRole('button', { name: 'Restablecer lo calculado' });
      await user.click(buttons[buttons.length - 1]!);
      expect(await screen.findByText('Se restableció lo calculado')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/rent-lines/restore', { method: 'POST' });
    });

    it('CP-1785 — confirmar pide un motivo y manda la huella que se vio', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check() }));
      const user = await mount();
      await user.click(within(section()).getByRole('button', { name: 'Confirmar estos importes' }));
      const dialog = await screen.findByRole('dialog');
      const submit = within(dialog).getByRole('button', { name: 'Confirmar' });
      expect(submit).toBeDisabled();
      await user.type(within(dialog).getByLabelText('Motivo'), '  Diferencia pactada  ');
      await user.click(submit);
      expect(await screen.findByText('Importes confirmados')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/rent-lines/confirm', {
        method: 'POST',
        body: JSON.stringify({ reason: 'Diferencia pactada', fingerprint: 'f'.repeat(64) }),
      });
    });

    it('CP-1785 — si la API rechaza, muestra su mensaje o el genérico', async () => {
      mockApi(
        () => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check() }),
        () => Promise.reject(new ApiRequestError(409, 'RENT_LINES_CHANGED', 'El borrador cambió desde que lo abriste.')),
      );
      const user = await mount();
      await user.click(within(section()).getByRole('button', { name: 'Confirmar estos importes' }));
      await user.type(within(await screen.findByRole('dialog')).getByLabelText('Motivo'), 'Pactado');
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmar' }));
      expect(await screen.findByText('El borrador cambió desde que lo abriste. Revisá la diferencia de nuevo antes de confirmarla.')).toBeInTheDocument();

      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check() }), () => Promise.reject(new Error('x')));
      await user.click(within(section()).getByRole('button', { name: 'Restablecer lo calculado' }));
      const buttons = await screen.findAllByRole('button', { name: 'Restablecer lo calculado' });
      await user.click(buttons[buttons.length - 1]!);
      expect(await screen.findByText('No se pudo restablecer lo calculado')).toBeInTheDocument();
    });

    it('CP-1785 — con la confirmación vigente dice quién, cuándo y por qué, sin pedirla de nuevo', async () => {
      const confirmation = {
        valid: true,
        reason: 'Diferencia pactada',
        confirmedAt: '2026-11-29T15:00:00.000Z',
        confirmedBy: { id: 'u1', name: 'Ana Prueba' },
      };
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ approvable: true, confirmation }) }));
      await mount();
      const panel = within(screen.getByRole('region', { name: 'Importes confirmados a mano' }));
      expect(nb(panel.getByRole('status').textContent)).toMatch(/Ana Prueba confirmó estos importes el .*2026: «Diferencia pactada»/);
      expect(panel.queryByRole('button', { name: 'Confirmar estos importes' })).not.toBeInTheDocument();
      expect(panel.getByRole('button', { name: 'Restablecer lo calculado' })).toBeInTheDocument();
      expect(screen.queryByText('Alquiler distinto del contrato')).not.toBeInTheDocument();
    });

    it('sin quien la confirmó lo dice en general; el rol de lectura no ve las acciones', async () => {
      auth.role = 'Lectura';
      const confirmation = { valid: true, reason: null, confirmedAt: null, confirmedBy: null };
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ approvable: true, confirmation }) }));
      await mount();
      expect(screen.getByText(/^Alguien del equipo confirmó/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Restablecer lo calculado' })).not.toBeInTheDocument();
    });

    it('CP-1785 — Liquidaciones puede restablecer pero no confirmar, y la pantalla se lo explica', async () => {
      auth.role = 'Liquidaciones';
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check() }));
      await mount();
      const panel = within(section());
      expect(panel.getByRole('button', { name: 'Restablecer lo calculado' })).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: 'Confirmar estos importes' })).not.toBeInTheDocument();
      expect(panel.getByText(/Confirmar una diferencia lo hace Admin o Gerente/)).toBeInTheDocument();
    });

    it('CP-1789 — con un provisorio corregido explica las dos salidas y sus consecuencias', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ provisionalCorrection: true, provisionalDifference: '510.00' }) }));
      const user = await mount();
      const panel = within(section());
      expect(panel.getByText(/Restablecer cobra el importe definitivo ahora y no habrá diferencia después/)).toBeInTheDocument();
      expect(panel.getByText(/Confirmar deja este importe como la decisión sobre este mes/)).toBeInTheDocument();
      await user.click(panel.getByRole('button', { name: 'Restablecer lo calculado' }));
      expect(await screen.findByText(/Se cobra el importe definitivo del ajuste ahora y no habrá diferencia después/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      await user.click(panel.getByRole('button', { name: 'Confirmar estos importes' }));
      expect(await screen.findByText(/Sin marcar la casilla, ese importe es la decisión sobre este mes/)).toBeInTheDocument();
    });

    it('CP-2737 — la casilla de cobrar la diferencia con el definitivo empieza desmarcada, muestra el importe y viaja solo si se marca', async () => {
      const provisional = check({ provisionalCorrection: true, provisionalDifference: '510.00' });
      for (const mark of [false, true]) {
        apiClient.mockReset();
        mockApi(
          () => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: provisional }),
          () => Promise.resolve(liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ approvable: true }) })),
        );
        const user = await mount();
        await user.click(within(section()).getByRole('button', { name: 'Confirmar estos importes' }));
        const dialog = within(await screen.findByRole('dialog'));
        const box = dialog.getByRole('checkbox', { name: /Cobrar la diferencia con el definitivo \(\$\s510,00\) en la próxima liquidación/ });
        expect(box).not.toBeChecked();
        if (mark) await user.click(box);
        await user.type(dialog.getByLabelText('Motivo'), 'Sale con el provisorio');
        await user.click(dialog.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() =>
          expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/rent-lines/confirm', {
            method: 'POST',
            body: JSON.stringify({ reason: 'Sale con el provisorio', fingerprint: 'f'.repeat(64), collectDifference: mark }),
          }),
        );
        cleanup();
      }
    });

    it('CP-1796 — una aprobada antes de la comparación que no coincide solo ofrece confirmar', async () => {
      mockApi(() => liquidacion({ status: 'Aprobada', lineItems: lines, rentCheck: check() }));
      await mount();
      const panel = within(section());
      expect(panel.getByText(/se aprobó antes de que el sistema comparara el alquiler/)).toBeInTheDocument();
      expect(panel.queryByRole('button', { name: 'Restablecer lo calculado' })).not.toBeInTheDocument();
      expect(panel.getByRole('button', { name: 'Confirmar estos importes' })).toBeInTheDocument();
    });

    it('CP-1798 — sin poder comprobarse o con otra moneda lo dice y no ofrece acciones', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ checkFailed: true }) }));
      await mount();
      const failed = within(screen.getByRole('region', { name: 'No se pudo comprobar el alquiler con el contrato' }));
      expect(failed.queryByRole('button')).not.toBeInTheDocument();
    });

    it('CP-1790 — con otra moneda en el contrato pide volver a generar el borrador', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ currencyMismatch: true }) }));
      await mount();
      const region = within(screen.getByRole('region', { name: 'El contrato cambió de moneda' }));
      expect(region.getByText(/Eliminá el borrador y volvé a generarlo/)).toBeInTheDocument();
      expect(region.queryByRole('button')).not.toBeInTheDocument();
    });

    it('CP-2403 — un renglón que trae otro módulo no se ofrece para editar, solo para quitar', async () => {
      const withCharge = [...lines, { id: 'li-5', type: 'Cargo', description: 'Canilla', amount: '5000', sourceType: 'PendingCharge' }];
      mockApi(() => liquidacion({ status: 'Revision', lineItems: withCharge, rentCheck: check({ conforming: true, approvable: true, surplus: [] }) }));
      await mount();
      expect(screen.getAllByRole('button', { name: 'Editar' })).toHaveLength(withCharge.length - 1);
      expect(screen.getAllByRole('button', { name: 'Eliminar' })).toHaveLength(withCharge.length);
    });

    it('un borrador que coincide, o una liquidación aprobada, no muestran el aviso', async () => {
      mockApi(() => liquidacion({ status: 'Revision', lineItems: lines, rentCheck: check({ conforming: true, approvable: true, surplus: [] }) }));
      await mount();
      expect(screen.queryByText('El alquiler de este borrador no coincide con el contrato')).not.toBeInTheDocument();
      expect(screen.getAllByText('Cargado a mano')).toHaveLength(1);
    });

    it('una liquidación ya comparada (sin el dato) no muestra el aviso', async () => {
      mockApi(() => liquidacion({ status: 'Enviada', lineItems: lines, rentCheck: null }));
      await mount();
      expect(screen.queryByText('El alquiler de este borrador no coincide con el contrato')).not.toBeInTheDocument();
      expect(screen.queryByText('Cargado a mano')).not.toBeInTheDocument();
    });
  });

  it('sin advertencias no muestra el aviso', async () => {
    mockApi(() => liquidacion({ warnings: [] }));
    await mount();
    expect(screen.queryByText('Ajuste pendiente')).not.toBeInTheDocument();
  });

  it('formatea importes, fechas y enlaces con locale', async () => {
    mockApi(() =>
      liquidacion({
        status: 'Enviada',
        payments: [{ id: 'pay-1', amount: '40000', method: 'Transferencia', reference: 'REF-1', paidAt: '2026-11-05T12:00:00.000Z' }],
      }),
    );
    await mount();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Noviembre 2026');
    const text = nb(document.body.textContent);
    expect(text).toContain('Calle Falsa 123, Ciudad Ejemplo');
    expect(text).toContain('Fecha de vencimiento10 de noviembre de 2026');
    expect(text).toContain('$ 110.000,00');
    expect(text).toContain('$ 115.000,00');
    expect(text).toContain('− $ 5.000,00');
    expect(text).toContain('$ 40.000,00');
    expect(text).toContain('5 de noviembre de 2026');
    expect(text).toContain('Transferencia bancaria');
    expect(text).toContain('REF-1');
    expect(text).toContain('$ 70.000,00');
    expect(text).toContain('Generada1 de noviembre de 2026');
    expect(screen.getByText('Alquiler de noviembre')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver contrato/ })).toHaveAttribute('href', '/es/contracts/c-1');
    for (const a of screen.getAllByRole('link')) expect(a.getAttribute('href')).toMatch(/^\/es\//);
  });

  it('cada pago muestra quién lo recibió, la cuenta y el recibo para imprimir', async () => {
    mockApi(() =>
      liquidacion({
        status: 'Enviada',
        payments: [
          {
            id: 'pay-1',
            amount: '40000',
            method: 'Efectivo',
            paidAt: '2026-11-05T12:00:00.000Z',
            receivedBy: 'Inmobiliaria',
            inCustody: true,
            account: { id: 'acc-1', name: 'Caja ARS', kind: 'Caja', currency: 'ARS' },
            receipt: { id: 'rec-1', series: 'RECIBO_COBRO', number: 12, label: '00000012' },
          },
          {
            id: 'pay-2',
            amount: '10000',
            method: 'Transferencia',
            paidAt: '2026-11-06T12:00:00.000Z',
            receivedBy: 'Locador',
            account: null,
            receipt: null,
          },
        ],
      }),
    );
    vi.mocked(downloadFile).mockResolvedValue(undefined as never);
    const user = await mount();
    expect(screen.getByText('Recibió: Inmobiliaria · Caja ARS · en custodia')).toBeInTheDocument();
    expect(screen.getByText('Recibió: Locador')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Recibo 00000012' }));
    expect(downloadFile).toHaveBeenCalledWith('/receipts/rec-1/pdf', 'recibo-00000012.pdf');
  });

  it('al registrar un pago con recibo lo ofrece para imprimir y al terminar recarga', async () => {
    let calls = 0;
    mockApi(
      () => {
        calls += 1;
        return liquidacion({ status: 'Enviada' });
      },
      () =>
        Promise.resolve({
          registeredPayment: {
            id: 'pay-9',
            receivedBy: 'Inmobiliaria',
            inCustody: false,
            account: { id: 'acc-1', name: 'Caja ARS', kind: 'Caja', currency: 'ARS' },
            receipt: { id: 'rec-9', series: 'RECIBO_COBRO', number: 9, label: '00000009' },
          },
        }),
    );
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Registrar pago' }));
    await user.selectOptions(screen.getByLabelText(/Método/), 'Efectivo');
    await user.click(screen.getAllByRole('button', { name: 'Registrar pago' }).at(-1)!);
    expect(await screen.findByText('Se emitió el recibo Nº 00000009.')).toBeInTheDocument();
    const before = calls;
    await user.click(screen.getByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(calls).toBeGreaterThan(before));
    expect(await screen.findByText('Pago registrado correctamente')).toBeInTheDocument();
  });

  it('con saldo cubierto muestra pagada en su totalidad', async () => {
    mockApi(() =>
      liquidacion({
        status: 'Pagada',
        payments: [{ id: 'pay-1', amount: '110000', method: 'Efectivo', paidAt: '2026-11-05T12:00:00.000Z' }],
      }),
    );
    await mount();
    expect(screen.getByText('Pagada en su totalidad')).toBeInTheDocument();
  });

  it('sin conceptos ni pagos ni contrato muestra los vacíos y período derivado de month/year', async () => {
    mockApi(() =>
      liquidacion({ period: undefined, month: 3, year: 2027, lineItems: [], contract: undefined, dueDate: undefined }),
    );
    await mount();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Marzo 2027');
    expect(screen.getByText('No hay conceptos agregados')).toBeInTheDocument();
    expect(screen.getByText('No se registraron pagos')).toBeInTheDocument();
  });

  it('muestra al inquilino, los días de atraso y el seguimiento', async () => {
    mockApi(() =>
      liquidacion({
        status: 'Vencida',
        dueDate: '2020-01-10T00:00:00.000Z',
        sentAt: '2026-11-03T12:00:00.000Z',
        contract: {
          id: 'c-1',
          property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa', number: '123', city: 'Ciudad Ejemplo' },
          persons: [
            { role: 'Inquilino', person: { firstName: 'Iris', lastName: 'Muestra' } },
            { role: 'Propietario', person: { firstName: 'Otto', lastName: 'Dueño' } },
          ],
        },
      }),
    );
    await mount();
    expect(screen.getByText('Iris Muestra')).toBeInTheDocument();
    expect(screen.queryByText(/Otto Dueño/)).not.toBeInTheDocument();
    const text = nb(document.body.textContent);
    expect(text).toMatch(/Venció hace \d+ días/);
    expect(text).toContain('Calle Falsa 123, Ciudad Ejemplo');
    expect(text).toContain('Enviada al inquilino3 de noviembre de 2026');
    expect(text).toContain('PagadaPendiente');
  });

  it('una pagada marca la fecha de pago en el seguimiento y no ofrece cambios', async () => {
    mockApi(() => liquidacion({ status: 'Pagada', paidAt: '2026-11-08T15:00:00.000Z' }));
    await mount();
    expect(nb(document.body.textContent)).toContain('Pagada8 de noviembre de 2026');
    expect(screen.queryByRole('button', { name: 'Anular' })).not.toBeInTheDocument();
  });

  it('sin período muestra guion', async () => {
    mockApi(() => liquidacion({ period: undefined, lineItems: [], contract: undefined }));
    await mount();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('—');
  });

  it('CP-1483 — Ventas ve la liquidación en solo lectura: la API le rechaza transiciones, pagos y conceptos', async () => {
    auth.role = 'Ventas';
    mockApi(() => liquidacion());
    await mount();
    expect(screen.queryByRole('button', { name: 'Enviar a revisión' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar concepto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it.each(['Admin', 'Gerente', 'Liquidaciones'])('%s puede operar un borrador', async (role) => {
    auth.role = role;
    mockApi(() => liquidacion());
    await mount();
    expect(screen.getByRole('button', { name: 'Enviar a revisión' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anular' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar concepto' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Editar' })).toHaveLength(3);
  });

  it.each(['Lectura', 'Soporte'])('%s no ve acciones sobre un borrador', async (role) => {
    auth.role = role;
    mockApi(() => liquidacion());
    await mount();
    expect(screen.queryByRole('button', { name: 'Enviar a revisión' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anular' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar concepto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it('en Enviada permite registrar pago para un rol habilitado y abre el formulario', async () => {
    mockApi(() => liquidacion({ status: 'Enviada' }));
    const user = await mount();
    expect(screen.queryByRole('button', { name: 'Agregar concepto' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Registrar pago' }));
    expect(screen.getAllByText('Registrar pago').length).toBeGreaterThan(1);
  });

  it('en Vencida un rol de solo lectura no ve registrar pago', async () => {
    auth.role = 'Lectura';
    mockApi(() => liquidacion({ status: 'Vencida' }));
    await mount();
    expect(screen.queryByRole('button', { name: 'Registrar pago' })).not.toBeInTheDocument();
  });

  it('transiciona sin confirmación y recarga', async () => {
    mockApi(() => liquidacion());
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Enviar a revisión' }));
    expect(await screen.findByText('Estado actualizado correctamente')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/transition', {
      method: 'POST',
      body: JSON.stringify({ status: 'Revision' }),
    });
  });

  it('anular pide confirmación y respeta la cancelación', async () => {
    mockApi(() => liquidacion());
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('No se puede deshacer');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalledWith('/liquidaciones/l-1/transition', expect.anything());
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/transition', {
        method: 'POST',
        body: JSON.stringify({ status: 'Anulada' }),
      }),
    );
  });

  it('muestra el mensaje de la API o el genérico si falla la transición', async () => {
    mockApi(() => liquidacion(), () => Promise.reject(new ApiRequestError(400, 'BAD', 'Transición inválida de prueba')));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Enviar a revisión' }));
    expect(await screen.findByText('Transición inválida de prueba')).toBeInTheDocument();
  });

  it('muestra el error genérico si la transición falla sin ApiRequestError', async () => {
    mockApi(() => liquidacion(), () => Promise.reject(new Error('x')));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Enviar a revisión' }));
    expect(await screen.findByText('Error al cambiar estado')).toBeInTheDocument();
  });

  it('agrega un concepto', async () => {
    mockApi(() => liquidacion());
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Agregar concepto' }));
    expect(screen.getByRole('heading', { name: 'Nuevo concepto' })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox'), 'Extra');
    await user.type(screen.getByPlaceholderText('Descripción del concepto'), 'Cochera');
    await user.type(screen.getByPlaceholderText('0,00'), '2500,5');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Concepto agregado')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/line-items', {
      method: 'POST',
      body: JSON.stringify({ type: 'Extra', description: 'Cochera', amount: '2500.50' }),
    });
  });

  it('edita un concepto existente', async () => {
    mockApi(() => liquidacion());
    const user = await mount();
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[1]!);
    expect(screen.getByRole('heading', { name: 'Editar concepto' })).toBeInTheDocument();
    const desc = screen.getByPlaceholderText('Descripción del concepto');
    expect(desc).toHaveValue('Expensas');
    await user.clear(desc);
    await user.type(desc, 'Expensas extra');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Concepto actualizado')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/line-items/li-2', {
      method: 'PATCH',
      body: JSON.stringify({ type: 'Extra', description: 'Expensas extra', amount: '15000.00' }),
    });
  });

  it('cancela el formulario de concepto y muestra error al fallar el guardado', async () => {
    mockApi(() => liquidacion(), () => Promise.reject(new Error('x')));
    const user = await mount();
    await user.click(screen.getByRole('button', { name: 'Agregar concepto' }));
    await user.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
    expect(screen.queryByRole('heading', { name: 'Nuevo concepto' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Agregar concepto' }));
    await user.selectOptions(screen.getByRole('combobox'), 'Alquiler');
    await user.type(screen.getByPlaceholderText('Descripción del concepto'), 'X');
    await user.type(screen.getByPlaceholderText('0,00'), '1');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Error al agregar concepto')).toBeInTheDocument();
  });

  it('elimina un concepto tras confirmar', async () => {
    mockApi(() => liquidacion());
    const user = await mount();
    await user.click(screen.getAllByRole('button', { name: 'Eliminar' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Concepto eliminado')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-1/line-items/li-1', { method: 'DELETE' });
  });

  it('no elimina si se cancela y muestra error si falla', async () => {
    mockApi(() => liquidacion(), () => Promise.reject(new Error('x')));
    const user = await mount();
    await user.click(screen.getAllByRole('button', { name: 'Eliminar' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalledWith(expect.stringContaining('line-items/li-1'), expect.anything());
    await user.click(screen.getAllByRole('button', { name: 'Eliminar' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Error al eliminar concepto')).toBeInTheDocument();
  });

  describe('renglones con destino y recibo', () => {
    it('muestra el destino y si el renglón es comisionable', async () => {
      mockApi(() =>
        liquidacion({
          lineItems: [
            { id: 'li-1', type: 'Alquiler', description: 'Alquiler 11/2026', amount: '100000', beneficiary: 'Locador', commissionable: true },
            { id: 'li-2', type: 'Servicio', description: 'Gas 10/2026', amount: '4200', beneficiary: 'Ente', commissionable: false },
            { id: 'li-3', type: 'Honorario', description: 'Gestión', amount: '800', beneficiary: 'Inmobiliaria', commissionable: false },
          ],
        }),
      );
      await mount();
      expect(screen.getAllByText('Comisionable')).toHaveLength(1);
      expect(screen.getByText('Locador')).toBeInTheDocument();
      expect(screen.getByText('Ente o proveedor')).toBeInTheDocument();
      expect(screen.getByText('Inmobiliaria')).toBeInTheDocument();
      expect(screen.getByText('Servicio')).toBeInTheDocument();
    });

    it('muestra el número de la liquidación, el pago a cuenta y la marca de provisional', async () => {
      mockApi(() =>
        liquidacion({ status: 'Aprobada', kind: 'PagoACuenta', isProvisional: true, receiptNumber: '00000042' }),
      );
      await mount();
      expect(screen.getByText('Liquidación Nº 00000042')).toBeInTheDocument();
      expect(screen.getByText('Pago a cuenta')).toBeInTheDocument();
      expect(screen.getByText('Provisional')).toBeInTheDocument();
    });

    it.each([
      ['sin cobros', {}],
      ['con un cobro vigente', { payments: [{ id: 'p-1', amount: '110000', paidAt: '2026-11-05T12:00:00.000Z', method: 'Efectivo', receipt: null }] }],
      ['con el cobro anulado', { payments: [{ id: 'p-1', amount: '110000', paidAt: '2026-11-05T12:00:00.000Z', method: 'Efectivo', receipt: null, voidedAt: '2026-11-06T12:00:00.000Z' }] }],
    ])('CP-2840 (DEF-523) — %s: el documento es siempre la liquidación, con su número y sin «Recibo Nº» ni «Imprimir recibo»', async (_caso, extra) => {
      mockApi(() => liquidacion({ status: 'Vencida', receiptNumber: '00000001', ...extra }));
      await mount();
      expect(screen.getByText('Liquidación Nº 00000001')).toBeInTheDocument();
      expect(screen.queryByText(/Recibo Nº/)).not.toBeInTheDocument();
      expect(screen.queryByText('Se numera al aprobar')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Imprimir recibo' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Descargar liquidación' })).toBeInTheDocument();
    });

    it('CP-2842 (DEF-523) — Descargar liquidación baja liquidacion-<id>.pdf, con o sin cobros', async () => {
      for (const extra of [{}, { payments: [{ id: 'p-1', amount: '110000', paidAt: '2026-11-05T12:00:00.000Z', method: 'Efectivo', receipt: null }] }]) {
        vi.mocked(downloadFile).mockClear();
        mockApi(() => liquidacion({ status: 'Aprobada', receiptNumber: '00000042', ...extra }));
        vi.mocked(downloadFile).mockResolvedValue(undefined as never);
        const user = await mount();
        await user.click(screen.getByRole('button', { name: 'Descargar liquidación' }));
        expect(downloadFile).toHaveBeenCalledWith('/liquidaciones/l-1/pdf', 'liquidacion-l-1.pdf');
        cleanup();
      }
    });

    it('una liquidación anulada no ofrece imprimir', async () => {
      mockApi(() => liquidacion({ status: 'Anulada' }));
      await mount();
      expect(screen.queryByRole('button', { name: 'Imprimir recibo' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Descargar liquidación' })).not.toBeInTheDocument();
    });
  });

  describe('compensaciones', () => {
    const ANA = '11111111-1111-4111-8111-111111111111';
    const BETO = '22222222-2222-4222-8222-222222222222';
    const XIMENA = '33333333-3333-4333-8333-333333333333';
    const SIN_NOMBRE = '44444444-4444-4444-8444-444444444444';
    const PAGO = '55555555-5555-4555-8555-555555555555';

    function withLessorPayment(lessors: unknown[], write: () => Promise<unknown> = () => Promise.resolve({ id: 'comp-1' })) {
      let loads = 0;
      apiClient.mockImplementation((path: string, init?: { method?: string }) => {
        if (init?.method) return write();
        if (path.startsWith('/persons?search=')) {
          return Promise.resolve({ items: [{ id: XIMENA, firstName: 'Ximena', lastName: 'Otra' }] });
        }
        if (path === '/liquidaciones/l-1') {
          loads += 1;
          return Promise.resolve(
            liquidacion({
              status: 'Enviada',
              contract: { id: 'c-1', property: { id: 'p-1', title: 'Depto de prueba' }, lessors },
              payments: [
                {
                  id: PAGO,
                  amount: '100000',
                  method: 'Transferencia',
                  paidAt: '2026-11-05T12:00:00.000Z',
                  receivedBy: 'Locador',
                  account: null,
                  receipt: null,
                  compensations: [
                    { id: 'c-a', fromLessorId: XIMENA, toLessorId: ANA, amount: '46500' },
                    { id: 'c-b', fromLessorId: ANA, toLessorId: BETO, amount: '1000' },
                  ],
                },
                { id: 'pay-2', amount: '500', method: 'Efectivo', paidAt: '2026-11-06T12:00:00.000Z', receivedBy: 'Inmobiliaria' },
              ],
            }),
          );
        }
        return Promise.resolve({});
      });
      return { loads: () => loads };
    }

    const writes = () => apiClient.mock.calls.filter(([, init]) => init?.method);

    it('lista las compensaciones del pago y registra una nueva con la custodia de quien cobró', async () => {
      const api = withLessorPayment([
        { personId: ANA, person: { firstName: 'Ana', lastName: 'Ejemplo' } },
        { personId: BETO, person: { firstName: 'Beto', lastName: 'Prueba' } },
        { personId: ANA, person: { firstName: 'Ana', lastName: 'Ejemplo' } },
        { personId: SIN_NOMBRE, person: null },
      ]);
      const user = await mount();
      const list = screen.getByRole('list', { name: 'Compensaciones del pago' });
      expect(nb(list.textContent)).toContain('Compensación: otro locador cubre a Ana Ejemplo por $ 46.500,00');
      expect(nb(list.textContent)).toContain('Compensación: Ana Ejemplo cubre a Beto Prueba por $ 1.000,00');
      // Solo el pago que recibió un locador se compensa.
      expect(screen.getAllByRole('button', { name: 'Registrar compensación' })).toHaveLength(1);

      await user.click(screen.getByRole('button', { name: 'Registrar compensación' }));
      const dialog = await screen.findByRole('dialog');
      const to = within(dialog).getByLabelText(/A qué locador le correspondía/);
      expect(within(to).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Elegí un locador',
        'Ana Ejemplo',
        'Beto Prueba',
        SIN_NOMBRE,
      ]);

      await user.click(within(dialog).getByRole('button', { name: 'Registrar' }));
      expect(await within(dialog).findByText('Elegí quién recibió el cobro')).toBeInTheDocument();
      expect(within(dialog).getByText(/Elegí a qué locador le correspondía/)).toBeInTheDocument();
      expect(writes()).toHaveLength(0);

      await user.type(within(dialog).getByLabelText('Quién recibió el cobro'), 'Xi');
      await user.click(await within(dialog).findByRole('button', { name: /Ximena Otra/ }));
      await user.selectOptions(to, ANA);
      await user.type(within(dialog).getByLabelText(/^Importe/), '1000,5');
      await user.click(within(dialog).getByLabelText(/Pagar con la custodia de quien recibió/));
      await user.type(within(dialog).getByLabelText('Nota'), 'Acuerdo entre hermanos');
      const before = api.loads();
      await user.click(within(dialog).getByRole('button', { name: 'Registrar' }));

      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()[0][0]).toBe('/compensations');
      expect(JSON.parse(writes()[0][1].body)).toEqual({
        paymentId: PAGO,
        fromLessorId: XIMENA,
        toLessorId: ANA,
        amount: '1000.50',
        fromCustody: true,
        note: 'Acuerdo entre hermanos',
      });
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Compensación registrada'));
      await waitFor(() => expect(api.loads()).toBeGreaterThan(before));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('sin importe compensa su parte; un error de la API se explica en el diálogo', async () => {
      withLessorPayment([{ personId: ANA, person: { firstName: 'Ana', lastName: 'Ejemplo' } }], () =>
        Promise.reject(new ApiRequestError(400, 'COMPENSATION_EXCEEDS_PAYMENT', 'exceeds')),
      );
      const user = await mount();
      await user.click(screen.getByRole('button', { name: 'Registrar compensación' }));
      const dialog = await screen.findByRole('dialog');
      // Con un solo locador queda elegido.
      expect(within(dialog).getByLabelText(/A qué locador le correspondía/)).toHaveValue(ANA);
      await user.type(within(dialog).getByLabelText('Quién recibió el cobro'), 'Xi');
      await user.click(await within(dialog).findByRole('button', { name: /Ximena Otra/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Registrar' }));

      expect(await within(dialog).findByText('La compensación supera lo que le correspondía en ese cobro.')).toBeInTheDocument();
      expect(JSON.parse(writes()[0][1].body)).toEqual({ paymentId: PAGO, fromLessorId: XIMENA, toLessorId: ANA });
      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('un importe inválido se marca y no se manda', async () => {
      withLessorPayment([{ personId: ANA, person: { firstName: 'Ana', lastName: 'Ejemplo' } }]);
      const user = await mount();
      await user.click(screen.getByRole('button', { name: 'Registrar compensación' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText('Quién recibió el cobro'), 'Xi');
      await user.click(await within(dialog).findByRole('button', { name: /Ximena Otra/ }));
      await user.type(within(dialog).getByLabelText(/^Importe/), 'mucho');
      await user.click(within(dialog).getByRole('button', { name: 'Registrar' }));
      expect(await within(dialog).findByText(/Escribí el número así/)).toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('un rol sin caja ve las compensaciones pero no las registra', async () => {
      auth.role = 'Ventas';
      withLessorPayment([{ personId: ANA, person: { firstName: 'Ana', lastName: 'Ejemplo' } }]);
      await mount();
      expect(screen.getByRole('list', { name: 'Compensaciones del pago' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Registrar compensación' })).not.toBeInTheDocument();
    });
  });
});
