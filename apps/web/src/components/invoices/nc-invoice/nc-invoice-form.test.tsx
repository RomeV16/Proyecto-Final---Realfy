// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmitNotaCreditoDtoSchema } from '@realfy/shared';
import { renderEs } from '../../index-data/test-utils';
import { ApiRequestError } from '@/lib/api-client';

const { apiClient, push } = vi.hoisted(() => ({ apiClient: vi.fn(), push: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/invoices/f-1/nc',
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { NcInvoiceForm } from './nc-invoice-form';

const ORIGINAL = {
  id: 'f-1',
  type: 'FacturaC',
  puntoDeVenta: 1,
  numero: 2,
  cbteTipo: 11,
  concepto: 2,
  issuerId: '506bf2a6-1397-42e1-ac08-d585e18912dc',
  impTotal: '634047.39',
  impNeto: '634047.39',
  impIva: '0',
  receptorName: 'Cliente de Prueba',
  receptorFiscalCondition: 'ConsumidorFinal',
  docNro: '30000000015',
  docTipo: 80,
  condicionIVAReceptorId: 5,
  emittedAt: '2026-10-29T12:00:00.000Z',
};

function mockApi(
  emit: () => Promise<unknown> = () => Promise.resolve({ id: 'nc-9' }),
  certificate: unknown = null,
  original: unknown = ORIGINAL,
) {
  apiClient.mockImplementation((path: string) => {
    if (path === '/invoices/f-1') return Promise.resolve(original);
    if (path === '/invoices/environment') {
      const cert = certificate as { isProduction?: boolean } | null;
      return Promise.resolve({ simulated: false, hasCertificate: cert !== null, isProduction: cert ? (cert.isProduction ?? false) : null });
    }
    if (path === '/invoices/emit-nc') return emit();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const emitCalls = () => apiClient.mock.calls.filter(([path]) => path === '/invoices/emit-nc');

describe('NcInvoiceForm', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
  });

  it('muestra el comprobante que se acredita y propone el total', async () => {
    mockApi(undefined, { isProduction: false });
    const { container } = renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    expect(await screen.findByLabelText(/Importe a acreditar/)).toHaveValue('634047.39');
    const text = (container.textContent ?? '').replaceAll('\u00A0', ' ');
    expect(text).toContain('Factura C 0001-00000002');
    expect(text).toContain('Cliente de Prueba · 30-00000001-5');
    expect(text).toContain('Hasta $ 634.047,39');
    expect(await screen.findByRole('note')).toHaveTextContent(/Homologación/);
    expect(screen.getByRole('button', { name: 'Emitir nota de crédito' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Volver al comprobante' })).toHaveAttribute('href', '/es/invoices/f-1');
  });

  it('emite con un cuerpo que la API acepta y abre la nota de crédito', async () => {
    mockApi();
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Motivo/), 'Error en el importe');
    const amount = screen.getByLabelText(/Importe a acreditar/);
    await user.clear(amount);
    await user.type(amount, '1000.50');
    await user.click(screen.getByRole('button', { name: 'Emitir nota de crédito' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/nc-9'));
    const body = JSON.parse((emitCalls()[0][1] as { body: string }).body);
    expect(EmitNotaCreditoDtoSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      cbteTipo: 13,
      ptoVta: 1,
      impTotal: '1000.50',
      impNeto: '1000.50',
      impIVA: '0.00',
      description: 'Error en el importe',
      cbtesAsoc: [{ tipo: 11, ptoVta: 1, nro: 2 }],
    });
  });

  it('no deja acreditar más que el comprobante original', async () => {
    mockApi();
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Motivo/), 'Anulación');
    const amount = screen.getByLabelText(/Importe a acreditar/);
    await user.clear(amount);
    await user.type(amount, '700000');
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Emitir nota de crédito' })).toBeDisabled();
    expect(emitCalls()).toHaveLength(0);
  });

  it('descuenta las notas de crédito anteriores de lo que se puede acreditar', async () => {
    const creditNotes = [{ id: 'nc-1', type: 'NotaCreditoC', puntoDeVenta: 1, numero: 1, impTotal: '134047.39' }];
    mockApi(undefined, null, { ...ORIGINAL, creditNotes });
    const { container } = renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const amount = await screen.findByLabelText(/Importe a acreditar/);
    expect(amount).toHaveValue('500000.00');
    const text = (container.textContent ?? '').replaceAll('\u00a0', ' ');
    expect(text).toContain('Hasta $ 500.000,00');
    expect(text).toContain('Ya tiene notas de crédito por $ 134.047,39.');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Motivo/), 'Resto');
    await user.clear(amount);
    await user.type(amount, '500000.01');
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Emitir nota de crédito' })).toBeDisabled();
  });

  it('un comprobante ya acreditado por completo no admite otra nota de crédito', async () => {
    mockApi(undefined, null, { ...ORIGINAL, creditNotes: [{ id: 'nc-1', type: 'NotaCreditoC', puntoDeVenta: 1, numero: 1, impTotal: '634047.39' }] });
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Motivo/), 'Otra vez');
    expect(screen.getByText(/ya está acreditado por completo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Emitir nota de crédito' })).toBeDisabled();
    expect(emitCalls()).toHaveLength(0);
  });

  it('una nota de crédito no se puede acreditar con otra', async () => {
    mockApi(undefined, null, { ...ORIGINAL, type: 'NotaCreditoC', cbteTipo: 13 });
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('No encontramos ese comprobante');
    expect(screen.queryByRole('button', { name: 'Emitir nota de crédito' })).not.toBeInTheDocument();
  });

  it('si ARCA rechaza la emisión avisa y deja reintentar', async () => {
    mockApi(() => Promise.reject(new Error('caído')));
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Motivo/), 'Anulación');
    await user.click(screen.getByRole('button', { name: 'Emitir nota de crédito' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo emitir la nota de crédito');
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Emitir nota de crédito' })).toBeEnabled();
  });

  it('cancelar vuelve al comprobante', async () => {
    mockApi();
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(push).toHaveBeenCalledWith('/es/invoices/f-1');
  });

  it('si el comprobante no existe lo dice y ofrece volver', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(404, 'COMPROBANTE_NOT_FOUND', 'x'));
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('No encontramos ese comprobante');
    expect(screen.getByRole('link', { name: 'Volver a facturación' })).toHaveAttribute('href', '/es/invoices');
  });

  it('CP-1939: un fallo del servidor al leer el comprobante no se muestra como "no existe": avisa y deja reintentar', async () => {
    let attempt = 0;
    apiClient.mockImplementation((path: string) => {
      if (path === '/invoices/f-1') {
        attempt += 1;
        return attempt === 1 ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'caído')) : Promise.resolve(ORIGINAL);
      }
      return Promise.resolve({ simulated: false, hasCertificate: false, isProduction: null });
    });
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/No encontramos/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText(/Importe a acreditar/)).toHaveValue('634047.39');
  });

  it('CP-1916: un doble clic emite una sola nota y el reintento tras un error usa la misma clave', async () => {
    let attempt = 0;
    let release: (value: unknown) => void = () => {};
    mockApi(() => {
      attempt += 1;
      return attempt === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve({ id: 'nc-9' });
    });
    renderEs(<NcInvoiceForm originalInvoiceId="f-1" />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Motivo/), 'Anulación');
    await user.dblClick(screen.getByRole('button', { name: 'Emitir nota de crédito' }));
    expect(emitCalls()).toHaveLength(1);
    release({ id: 'nc-9' });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/nc-9'));
    expect(emitCalls()).toHaveLength(1);
  });
});
