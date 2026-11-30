// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => {
  const value = () => ({ user: { id: 'u1', role: auth.role } });
  return { useAuth: value, useOptionalAuth: value };
});
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { ApiRequestError } from '@/lib/api-client';
import { ContractRules } from './contract-rules';

const TERMS = {
  at: '2026-11-29',
  current: {
    id: 'tv-1',
    validFrom: '2026-01-01T00:00:00.000Z',
    adjustmentType: 'IPC',
    adjustmentPeriod: 'Trimestral',
    adjustmentBase: 'Vigente',
    indexLagMonths: 2,
    fixedInitialMonths: 0,
    customPct: null,
    rentOverride: null,
    discountPct: null,
    discountAmount: null,
    dueDay: 10,
    paymentFlow: 'Partido',
  },
  versions: [],
};
const AGREEMENT = {
  id: 'ag-1',
  kind: 'Rebaja',
  effectiveFrom: '2026-06-01T00:00:00.000Z',
  effectiveTo: null,
  documentUrl: null,
  notes: 'Rebaja por obra',
};

let agreements: unknown[];
let writes: Array<{ path: string; method: string; body?: Record<string, unknown> }>;
let failWrite: ApiRequestError | null;

beforeEach(() => {
  apiClient.mockReset();
  auth.role = 'Admin';
  agreements = [AGREEMENT];
  writes = [];
  failWrite = null;
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET' && path === '/contracts/c-1/terms') return Promise.resolve(TERMS);
    if (method === 'GET' && path === '/contracts/c-1/agreements') return Promise.resolve(agreements);
    // Lo demás que lea la pantalla (las reglas de punitorios, por ejemplo) no es una escritura.
    if (method === 'GET') return Promise.resolve({});
    writes.push({ path, method, body: init?.body ? JSON.parse(init.body) : undefined });
    return failWrite ? Promise.reject(failWrite) : Promise.resolve({});
  });
});

describe('Convenios del contrato (CP-2030 a CP-2034)', () => {
  it('CP-2030 — Admin y Gerente cargan, corrigen y quitan; el resto solo lee', async () => {
    renderEs(<ContractRules contractId="c-1" />);
    expect(await screen.findByRole('button', { name: 'Cargar convenio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Corregir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar' })).toBeInTheDocument();
  });

  it('CP-2030 — Ventas no ve las acciones de convenios', async () => {
    auth.role = 'Ventas';
    renderEs(<ContractRules contractId="c-1" />);
    await screen.findByText('Rebaja por obra');
    expect(screen.queryByRole('button', { name: 'Cargar convenio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quitar' })).not.toBeInTheDocument();
  });

  it('CP-2031 — carga un convenio de cambio de reglas con solo lo que cambia, como texto decimal', async () => {
    const user = userEvent.setup();
    renderEs(<ContractRules contractId="c-1" />);
    await user.click(await screen.findByRole('button', { name: 'Cargar convenio' }));
    const dialog = await screen.findByRole('dialog');

    await user.selectOptions(within(dialog).getByLabelText('Período de ajuste'), 'Semestral');
    await user.type(within(dialog).getByLabelText('Descuento'), '7,5');
    await user.type(within(dialog).getByLabelText('Alquiler acordado'), '1.500');
    await user.type(within(dialog).getByLabelText('Notas'), 'Acuerdo firmado');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].path).toBe('/contracts/c-1/agreements');
    expect(writes[0].method).toBe('POST');
    expect(writes[0].body).toMatchObject({
      kind: 'CambioRegla',
      notes: 'Acuerdo firmado',
      termsPatch: { adjustmentPeriod: 'Semestral', discountPct: '7.5', rentOverride: '1500.00' },
    });
    // Lo que se dejó en blanco no viaja.
    expect(writes[0].body!.termsPatch).not.toHaveProperty('dueDay');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('CP-2032 — un convenio que cambia reglas sin cambiar ninguna no se envía, y los valores inválidos se marcan', async () => {
    const user = userEvent.setup();
    renderEs(<ContractRules contractId="c-1" />);
    await user.click(await screen.findByRole('button', { name: 'Cargar convenio' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(within(dialog).getByText('Este tipo de convenio tiene que cambiar al menos una regla.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Descuento'), '12,345');
    await user.type(within(dialog).getByLabelText('Día de vencimiento'), '40');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(within(dialog).getByText('Tiene demasiados decimales.')).toBeInTheDocument();
    expect(within(dialog).getByText('El día de vencimiento va del 1 al 28.')).toBeInTheDocument();
    expect(writes).toHaveLength(0);
  });

  it('CP-2033 — corrige el fin, el documento y las notas de un convenio sin tocar las reglas que fijó', async () => {
    const user = userEvent.setup();
    renderEs(<ContractRules contractId="c-1" />);
    await user.click(await screen.findByRole('button', { name: 'Corregir' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Tipo de convenio')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Qué cambia')).not.toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/^Rige hasta/), '2026-12-31');
    await user.type(within(dialog).getByLabelText(/^Documento/), 'ftp://x');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(within(dialog).getByText('Escribí una dirección web que empiece con http:// o https://.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Documento/));
    await user.type(within(dialog).getByLabelText(/^Documento/), 'https://docs.test/a.pdf');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      path: '/contracts/c-1/agreements/ag-1',
      method: 'PATCH',
      body: { effectiveTo: '2026-12-31', documentUrl: 'https://docs.test/a.pdf', notes: 'Rebaja por obra' },
    });
  });

  it('CP-2034 — quitar pide confirmación; un rechazo de la API (otro convenio depende de este) se muestra', async () => {
    failWrite = new ApiRequestError(409, 'AGREEMENT_HAS_DEPENDENTS', 'Un convenio posterior depende de este');
    const user = userEvent.setup();
    renderEs(<ContractRules contractId="c-1" />);
    await user.click(await screen.findByRole('button', { name: 'Quitar' }));
    const dialog = await screen.findByRole('dialog');
    expect(writes).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Quitar' }));

    await waitFor(() => expect(writes).toContainEqual({ path: '/contracts/c-1/agreements/ag-1', method: 'DELETE', body: undefined }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('un error al guardar se muestra dentro del diálogo y no lo cierra', async () => {
    failWrite = new ApiRequestError(400, 'VALIDATION_ERROR', 'Datos inválidos');
    const user = userEvent.setup();
    renderEs(<ContractRules contractId="c-1" />);
    await user.click(await screen.findByRole('button', { name: 'Cargar convenio' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Descuento'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
