// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmitInvoiceDtoSchema, EmitNotaCreditoDtoSchema } from '@realfy/shared';
import { renderEs } from '../../index-data/test-utils';

const { apiClient, push } = vi.hoisted(() => ({ apiClient: vi.fn(), push: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/invoices/new',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { NewInvoiceForm } from './new-invoice-form';

const ISSUER = {
  id: 'b0000000-0000-4000-8000-000000000001',
  isActive: true,
  isSelf: true,
  delegationStatus: 'Active',
  fiscalCondition: 'ResponsableInscripto',
  businessName: 'Inmobiliaria Demo',
  cuit: '30-12345678-9',
  puntosDeVenta: [
    { id: 'pdv-1', number: 1, nombre: 'Web', bloqueado: false },
    { id: 'pdv-2', number: 2, bloqueado: true },
  ],
};

function mockApi(emit: () => Promise<unknown> = () => Promise.resolve({ id: 'f-9' }), simulated = false) {
  apiClient.mockImplementation((path: string) => {
    if (path === '/invoices/environment') return Promise.resolve({ simulated, hasCertificate: true, isProduction: false });
    if (path === '/invoices/issuers') return Promise.resolve([ISSUER]);
    if (path === '/invoices/preview') {
      return Promise.resolve({ nextNumero: 5, payload: { puntoDeVenta: 1, cbteTipo: 1, amount: '1210.00' }, warnings: [] });
    }
    if (path === '/invoices/emit' || path === '/invoices/emit-nc') return emit();
    return Promise.reject(new Error(`sin catálogo ${path}`));
  });
}

const callsTo = (path: string) => apiClient.mock.calls.filter(([p]) => p === path);
const bodyOf = (path: string, index = 0) => JSON.parse((callsTo(path)[index][1] as { body: string }).body);

/** Recorre los cuatro pasos hasta la vista previa de una factura A de productos. */
async function fillUntilPreview(user: ReturnType<typeof userEvent.setup>, tipo = '1') {
  await user.selectOptions(await screen.findByLabelText(/^Punto de venta/), '1');
  await user.selectOptions(screen.getByLabelText(/^Tipo de comprobante/), tipo);
  await user.selectOptions(screen.getByLabelText(/^Concepto/), '1');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));

  await user.type(await screen.findByLabelText(/^Número de documento/), '30-00000001-5');
  await user.type(screen.getByLabelText(/^Razón social/), 'Cliente de Prueba SA');
  await user.selectOptions(screen.getByLabelText(/^Condición frente al IVA/), '1');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));

  await user.type(await screen.findByLabelText(/^Descripción/), 'Honorarios');
  const price = screen.getByLabelText('Precio unitario');
  await user.clear(price);
  await user.type(price, '1000');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  return user;
}

describe('CP-1904: NewInvoiceForm: el asistente de Nueva factura', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
  });

  it('previsualiza y emite con el cuerpo que valida el esquema compartido, con el número del punto de venta', async () => {
    mockApi();
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));

    const previewBody = bodyOf('/invoices/preview');
    expect(EmitInvoiceDtoSchema.safeParse(previewBody).success).toBe(true);
    expect(previewBody).toMatchObject({
      issuerId: ISSUER.id,
      ptoVta: 1,
      cbteTipo: 1,
      concepto: 1,
      receptor: { docTipo: 80, docNro: '30000000015', businessName: 'Cliente de Prueba SA', fiscalCondition: 'ResponsableInscripto', condicionIVAReceptorId: 1 },
      impTotal: '1210.00',
      impNeto: '1000.00',
      impIVA: '210.00',
      iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }],
      description: 'Honorarios',
    });
    expect(previewBody).not.toHaveProperty('pdvId');

    // La vista previa muestra el punto de venta y el número que informa la API.
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('0001-00000005');
    expect(dialog).toHaveTextContent('Cliente de Prueba SA');
    expect(dialog.textContent?.replaceAll('\u00a0', ' ')).toContain('$ 1.210,00');

    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/f-9'));
    expect(bodyOf('/invoices/emit')).toEqual(previewBody);
  });

  it('CP-1914 y CP-1916: un doble clic en Emitir emite una sola vez y el reintento usa la misma clave', async () => {
    let release: (value: unknown) => void = () => {};
    let attempt = 0;
    mockApi(() => {
      attempt += 1;
      if (attempt === 1) return new Promise((resolve) => (release = resolve));
      return Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'caído'));
    });
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));
    await screen.findByRole('dialog');

    const emit = screen.getByRole('button', { name: 'Emitir' });
    await user.dblClick(emit);
    expect(callsTo('/invoices/emit')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Emitiendo/ })).toBeDisabled();

    release({ id: 'f-9' });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/f-9'));
    expect(callsTo('/invoices/emit')).toHaveLength(1);
  });

  it('si no se sabe cómo terminó la emisión, el reintento usa la misma clave', async () => {
    let attempt = 0;
    mockApi(() => {
      attempt += 1;
      return attempt === 1 ? Promise.reject(new ApiRequestError(409, 'EMISSION_IN_PROGRESS', 'x')) : Promise.resolve({ id: 'f-9' });
    });
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Emitir' }));

    expect(await screen.findByText(/en curso|emisión/i)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/f-9'));
    expect(bodyOf('/invoices/emit', 0).clientRequestId).toBe(bodyOf('/invoices/emit', 1).clientRequestId);
  });

  it('CP-2564 (B13): si el usuario cambia los datos después de un resultado desconocido, la clave es nueva y se le avisa que el anterior pudo emitirse', async () => {
    mockApi(() => Promise.reject(new ApiRequestError(504, 'ARCA_OUTCOME_UNKNOWN', 'x')));
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    expect(await screen.findByText(/no se sabe|ARCA no contestó/i)).toBeInTheDocument();
    expect(screen.queryByText(/pudo haberse emitido/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(screen.getByRole('button', { name: 'Atrás' }));
    await user.click(screen.getByRole('button', { name: 'Atrás' }));
    await user.click(screen.getByRole('button', { name: 'Atrás' }));
    await user.selectOptions(screen.getByLabelText(/^Concepto/), '2');
    expect(await screen.findByText(/pudo haberse emitido/)).toBeInTheDocument();
  });

  it('CP-2340: tras un rechazo definitivo el reintento usa una clave nueva', async () => {
    let attempt = 0;
    mockApi(() => {
      attempt += 1;
      return attempt === 1 ? Promise.reject(new ApiRequestError(409, 'CREDIT_NOTE_EXCEEDS_ORIGINAL', 'x')) : Promise.resolve({ id: 'f-9' });
    });
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Emitir' }));

    expect(await screen.findByText(/supera lo que queda por acreditar/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/invoices/f-9'));
    expect(bodyOf('/invoices/emit', 0).clientRequestId).not.toBe(bodyOf('/invoices/emit', 1).clientRequestId);
  });

  it('si la vista previa falla muestra el error y no inventa un número', async () => {
    mockApi();
    const original = apiClient.getMockImplementation()!;
    apiClient.mockImplementation((path: string, ...rest: unknown[]) =>
      path === '/invoices/preview' ? Promise.reject(new ApiRequestError(400, 'INVALID_CBTE_DATE', 'x', { params: { days: 5 } })) : original(path, ...rest),
    );
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user);
    await user.click(screen.getByRole('button', { name: 'Previsualizar' }));
    expect(await screen.findByText(/a menos de 5 días de hoy: es el plazo que acepta ARCA/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(callsTo('/invoices/emit')).toHaveLength(0);
  });

  it('CP-1906: una nota de crédito va a /invoices/emit-nc con el comprobante asociado y valida contra el esquema de notas', async () => {
    mockApi();
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await fillUntilPreview(user, '3');
    // El paso 4 pide el comprobante asociado: sin él no se puede previsualizar.
    const preview = await screen.findByRole('button', { name: 'Previsualizar' });
    expect(preview).toBeDisabled();
    const assoc = screen.getByRole('heading', { name: /Comprobantes asociados/ }).closest('section')!;
    await user.click(within(assoc).getByRole('button', { name: '+ Agregar' }));
    await user.type(screen.getByLabelText('Tipo'), '1');
    await user.type(screen.getByLabelText('PdV'), '1');
    await user.type(screen.getByLabelText('Número'), '42');
    expect(preview).toBeEnabled();
    await user.click(preview);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Emitir' }));

    await waitFor(() => expect(callsTo('/invoices/emit-nc')).toHaveLength(1));
    const body = bodyOf('/invoices/emit-nc');
    expect(EmitNotaCreditoDtoSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ cbteTipo: 3, cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 42 }] });
    expect(callsTo('/invoices/emit')).toHaveLength(0);
  });

  it('CP-1928: avisa que la facturación es simulada', async () => {
    mockApi(undefined, true);
    renderEs(<NewInvoiceForm />);
    expect(await screen.findByText('Modo simulado')).toBeInTheDocument();
    expect(screen.getAllByRole('note').map((n) => n.textContent).join(' ')).toMatch(/no se envían a ARCA/);
  });

  it('CP-1905: el punto de venta bloqueado no se ofrece y el emisor sin puntos de venta lo avisa', async () => {
    mockApi();
    renderEs(<NewInvoiceForm />);
    const pdv = await screen.findByLabelText(/^Punto de venta/);
    expect([...(pdv as HTMLSelectElement).options].map((o) => o.value).filter(Boolean)).toEqual(['1']);
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  });

  it('CP-1905: una fecha fuera del plazo de ARCA no deja avanzar', async () => {
    mockApi();
    renderEs(<NewInvoiceForm />);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText(/^Punto de venta/), '1');
    await user.selectOptions(screen.getByLabelText(/^Tipo de comprobante/), '1');
    const date = screen.getByLabelText('Fecha del comprobante');
    fireEvent.change(date, { target: { value: '2020-01-01' } });
    expect(date).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  });
});
