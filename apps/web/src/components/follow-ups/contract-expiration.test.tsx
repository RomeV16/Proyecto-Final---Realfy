// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth, toastSuccess, toastError, downloadFile } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  downloadFile: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => {
  const user = { id: 'u1', firstName: 'Usuario', lastName: 'Demo' };
  return {
    useAuth: () => ({ user: { ...user, role: auth.role } }),
    useOptionalAuth: () => ({ user: { ...user, role: auth.role } }),
  };
});
vi.mock('@/lib/toast', () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a), info: vi.fn() },
}));
vi.mock('@/lib/download', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { ApiRequestError } from '@/lib/api-client';
import { ContractExpiration } from './contract-expiration';

const GARANTE = '0d9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c11';

const FOLLOW_UP = {
  id: 'f1',
  contractId: 'c1',
  kind: 'Renovacion',
  status: 'Abierto',
  outcome: 'Pendiente',
  dueDate: '2026-12-15T00:00:00.000Z',
  assigneeId: null,
  notes: null,
  closedAt: null,
  effectiveEnd: '2026-12-15T00:00:00.000Z',
  signedEnd: '2026-12-15T00:00:00.000Z',
  daysLeft: 43,
  light: 'yellow',
  property: 'Depto Sintético',
  tenantName: 'Inés Ficticia',
  tasks: [{ id: 't1', code: 'VISITA', label: 'Visita', done: true, doneAt: null, doneById: null, dueDate: null }],
  progress: { done: 1, total: 1 },
};

const PERIODS = [
  { id: 'p1', seq: 1, kind: 'Original', startDate: '2025-01-01T00:00:00.000Z', endDate: '2026-12-15T00:00:00.000Z', initialRent: '100000' },
  { id: 'p2', seq: 2, kind: 'Renovacion', startDate: '2026-12-16T00:00:00.000Z', endDate: '2028-12-15T00:00:00.000Z', initialRent: '180000' },
];

const contract = (o: Record<string, unknown> = {}) => ({
  id: 'c1',
  status: 'Activo',
  endDate: '2026-12-15T00:00:00.000Z',
  actualEndDate: null,
  rentAmount: '150000',
  rentCurrency: 'ARS',
  persons: [
    { role: 'Inquilino', person: { id: 'p-i', firstName: 'Inés', lastName: 'Ficticia' } },
    { role: 'Garante', person: { id: GARANTE, firstName: 'Gabriel', lastName: 'Garante' } },
  ],
  ...o,
});

interface Setup {
  followUps?: unknown[];
  periods?: unknown[];
  write?: (path: string, init: { method: string; body: string }) => unknown;
  loadFails?: boolean;
  /** Porcentaje de honorarios de renovación de la inmobiliaria; sin él no hay sugerencia. */
  feePct?: number;
}

function setup(props: Record<string, unknown> = {}, { followUps = [FOLLOW_UP], periods = PERIODS, write, loadFails, feePct }: Setup = {}) {
  const onChanged = vi.fn();
  apiClient.mockImplementation(async (path: string, init?: { method?: string; body: string }) => {
    if (init?.method) return write ? write(path, init as { method: string; body: string }) : {};
    if (loadFails) throw new ApiRequestError(500, 'INTERNAL_ERROR', 'boom');
    if (path.startsWith('/follow-ups?')) return { items: followUps, total: followUps.length, page: 1, limit: 1, totalPages: 1 };
    if (path.endsWith('/periods')) return periods;
    if (path === '/tenants/me/operational-defaults') return feePct === undefined ? {} : { fees: { renovacion: feePct } };
    throw new Error(`unexpected ${path}`);
  });
  renderEs(<ContractExpiration contract={contract(props)} onChanged={onChanged} />);
  return { onChanged };
}

const writes = () => apiClient.mock.calls.filter(([, init]) => init?.method);

beforeEach(() => {
  apiClient.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  downloadFile.mockReset();
  auth.role = 'Admin';
});

describe('Vencimiento del contrato', () => {
  it('muestra el fin, el semáforo, el seguimiento abierto y las renovaciones', async () => {
    setup();
    expect(await screen.findByText('Por vencer')).toBeInTheDocument();
    expect(screen.getByText('Fin pactado')).toBeInTheDocument();
    expect(screen.getByText(/Renovación · 1\/1/)).toBeInTheDocument();
    expect(await screen.findByText('Adenda (PDF)')).toBeInTheDocument();
    expect(screen.queryByText(/prórroga de palabra/)).not.toBeInTheDocument();
  });

  it('con prórroga de palabra marca el fin efectivo', async () => {
    setup({ actualEndDate: '2027-03-31T00:00:00.000Z' }, { followUps: [], periods: [PERIODS[0]] });
    expect(await screen.findByText('Sin seguimiento abierto')).toBeInTheDocument();
    expect(screen.getByText(/prórroga de palabra/)).toBeInTheDocument();
    expect(screen.queryByText('Adenda (PDF)')).not.toBeInTheDocument();
  });

  it('descarga la adenda de una renovación y avisa si falla', async () => {
    const user = userEvent.setup();
    setup();
    downloadFile.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    const button = await screen.findByRole('button', { name: 'Adenda (PDF)' });
    await user.click(button);
    expect(downloadFile).toHaveBeenCalledWith('/contracts/c1/periods/2/addendum', 'adenda-renovacion-2.pdf');
    await user.click(button);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('No se pudo descargar la adenda'));
  });

  it('abre el seguimiento desde el contrato', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Abrir' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Lista de pasos')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('si la carga falla no rompe la tarjeta', async () => {
    setup({}, { loadFails: true });
    expect(await screen.findByText('Sin seguimiento abierto')).toBeInTheDocument();
  });

  it('las acciones son solo de Admin y Gerente y de un contrato activo', async () => {
    auth.role = 'Ventas';
    setup();
    await screen.findByText('Por vencer');
    expect(screen.queryByRole('button', { name: 'Renovar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prórroga de palabra' })).not.toBeInTheDocument();
  });

  it('un contrato rescindido no se renueva', async () => {
    setup({ status: 'Rescindido' });
    await screen.findByText('Por vencer');
    expect(screen.queryByRole('button', { name: 'Renovar' })).not.toBeInTheDocument();
  });

  it('un contrato vencido sí: es la forma de regularizarlo', async () => {
    setup({ status: 'Vencido' });
    expect(await screen.findByRole('button', { name: 'Renovar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prórroga de palabra' })).toBeInTheDocument();
  });
});

describe('Prórroga de palabra', () => {
  it('registra la prórroga con la fecha y la nota y recarga el contrato', async () => {
    const user = userEvent.setup();
    const { onChanged } = setup();
    await user.click(await screen.findByRole('button', { name: 'Prórroga de palabra' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Sigue hasta/), '2027-03-31');
    await user.type(dialog.getByLabelText(/Qué se acordó/), 'Hablado por teléfono');
    await user.click(dialog.getByRole('button', { name: 'Registrar prórroga' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/contracts/c1/oral-extension');
    expect(JSON.parse(writes()[0][1].body)).toEqual({ until: '2027-03-31', note: 'Hablado por teléfono' });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith('Prórroga registrada');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('no envía sin fecha ni nota y muestra los errores', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Prórroga de palabra' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Registrar prórroga' }));
    expect(await dialog.findByText('Elegí una fecha de fin')).toBeInTheDocument();
    expect(dialog.getByText('Anotá qué se acordó')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it('muestra el error de la API', async () => {
    const user = userEvent.setup();
    setup({}, {
      write: () => {
        throw new ApiRequestError(400, 'EXTENSION_NOT_AFTER_END', 'bad');
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Prórroga de palabra' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Sigue hasta/), '2027-03-31');
    await user.type(dialog.getByLabelText(/Qué se acordó/), 'x');
    await user.click(dialog.getByRole('button', { name: 'Registrar prórroga' }));
    expect(await dialog.findByRole('alert')).toBeInTheDocument();
  });
});

describe('Renovar', () => {
  async function openRenew() {
    const user = userEvent.setup();
    const result = setup();
    await user.click(await screen.findByRole('button', { name: 'Renovar' }));
    const dialog = within(await screen.findByRole('dialog'));
    return { user, dialog, ...result };
  }

  it('propone el período siguiente al fin actual y el alquiler de hoy', async () => {
    const { dialog } = await openRenew();
    expect(dialog.getByLabelText(/Empieza/)).toHaveValue('2026-12-16');
    expect(dialog.getByLabelText(/Termina/)).toHaveValue('2028-12-15');
    expect(dialog.getByLabelText(/Alquiler nuevo/)).toHaveValue('150000');
    expect(dialog.getByLabelText('Gabriel Garante')).not.toBeChecked();
  });

  it('renueva con alquiler, regla, garante y honorarios', async () => {
    const { user, dialog, onChanged } = await openRenew();
    const rent = dialog.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.type(rent, '200.000');
    await user.selectOptions(dialog.getByLabelText('Regla de ajuste'), 'FixedPercent');
    await user.selectOptions(dialog.getByLabelText('Cada cuánto'), 'Semestral');
    await user.type(dialog.getByLabelText(/Porcentaje por ajuste/), '12');
    await user.click(dialog.getByLabelText('Gabriel Garante'));
    await user.type(dialog.getByLabelText('Honorarios de renovación'), '96.000');
    await user.selectOptions(dialog.getByLabelText('Moneda'), 'USD');
    await user.type(dialog.getByLabelText('Notas'), 'Dos años');
    await user.click(dialog.getByRole('button', { name: 'Renovar' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/contracts/c1/renew');
    expect(JSON.parse(writes()[0][1].body)).toEqual({
      start: '2026-12-16',
      end: '2028-12-15',
      rent: '200000.00',
      adjustment: { adjustmentType: 'FixedPercent', adjustmentPeriod: 'Semestral', customPct: '12' },
      guarantorPersonIds: [GARANTE],
      fee: { amount: '96000.00', currency: 'USD' },
      notes: 'Dos años',
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith('Renovación registrada');
  });

  it('con la misma regla no manda ajuste y deja desmarcar un garante', async () => {
    const { user, dialog } = await openRenew();
    await user.click(dialog.getByLabelText('Gabriel Garante'));
    await user.click(dialog.getByLabelText('Gabriel Garante'));
    expect(dialog.queryByLabelText('Cada cuánto')).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Renovar' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(JSON.parse(writes()[0][1].body)).toEqual({ start: '2026-12-16', end: '2028-12-15', rent: '150000.00' });
  });

  it('marca los campos inválidos y no envía', async () => {
    const { user, dialog } = await openRenew();
    const rent = dialog.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.selectOptions(dialog.getByLabelText('Regla de ajuste'), 'FixedPercent');
    await user.click(dialog.getByRole('button', { name: 'Renovar' }));
    expect(await dialog.findByText(/Ingresá un alquiler mayor a cero/)).toBeInTheDocument();
    expect(dialog.getByText('Revisá la regla de ajuste')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it('sugiere los honorarios con el porcentaje de la inmobiliaria y deja de seguir el alquiler al editarlos', async () => {
    const user = userEvent.setup();
    setup({}, { feePct: 5 });
    await user.click(await screen.findByRole('button', { name: 'Renovar' }));
    const dialog = within(await screen.findByRole('dialog'));
    // 150.000 x 24 meses x 5 %
    await waitFor(() => expect(dialog.getByLabelText('Honorarios de renovación')).toHaveValue('180000'));
    expect(dialog.getByText(/Sugerido: 5 %/)).toBeInTheDocument();

    const rent = dialog.getByLabelText(/Alquiler nuevo/);
    await user.clear(rent);
    await user.type(rent, '200000');
    await waitFor(() => expect(dialog.getByLabelText('Honorarios de renovación')).toHaveValue('240000'));

    const fee = dialog.getByLabelText('Honorarios de renovación');
    await user.clear(fee);
    await user.type(fee, '100000');
    await user.clear(rent);
    await user.type(rent, '300000');
    expect(fee).toHaveValue('100000');
    expect(dialog.queryByText(/Sugerido/)).not.toBeInTheDocument();

    await user.click(dialog.getByRole('button', { name: 'Renovar' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(JSON.parse(writes()[0][1].body).fee).toEqual({ amount: '100000.00', currency: 'ARS' });
  });

  it('cancela sin escribir', async () => {
    const { user, dialog } = await openRenew();
    await user.click(dialog.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writes()).toHaveLength(0);
  });
});

describe('Registrar entrega y deshacer la prórroga (CP-2588, CP-2589)', () => {
  it('CP-2588 — registra la entrega con su fecha, explica cuándo usar cada cierre y recarga el contrato', async () => {
    const user = userEvent.setup();
    const { onChanged } = setup();
    expect(await screen.findByText(/Registrar entrega: el inquilino se fue y devolvió la propiedad/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Registrar entrega' }));
    const dialog = within(await screen.findByRole('dialog'));
    // Sin fecha no se envía.
    await user.click(dialog.getByRole('button', { name: 'Registrar entrega' }));
    expect(await dialog.findByText('Elegí la fecha de entrega.')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);

    await user.type(dialog.getByLabelText(/Fecha de entrega/), '2026-11-15');
    await user.click(dialog.getByRole('button', { name: 'Registrar entrega' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/contracts/c1/handover');
    expect(JSON.parse(writes()[0][1].body)).toEqual({ deliveredAt: '2026-11-15' });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith('Entrega registrada');
  });

  it('CP-2588 — la entrega es solo de un contrato activo y de gerencia', async () => {
    setup({ status: 'Vencido' });
    await screen.findByRole('button', { name: 'Renovar' });
    expect(screen.queryByRole('button', { name: 'Registrar entrega' })).not.toBeInTheDocument();
  });

  it('CP-2589 — deshacer la prórroga pide confirmación y llama a su acción; sin prórroga no se ofrece', async () => {
    const user = userEvent.setup();
    const { onChanged } = setup({ actualEndDate: '2027-03-31T00:00:00.000Z' }, { followUps: [], periods: [PERIODS[0]] });
    await user.click(await screen.findByRole('button', { name: 'Deshacer la prórroga' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer prórroga' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/contracts/c1/oral-extension/undo');
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith('Prórroga deshecha');
  });

  it('CP-2589 — sin prórroga cargada no hay nada que deshacer', async () => {
    setup();
    await screen.findByRole('button', { name: 'Renovar' });
    expect(screen.queryByRole('button', { name: 'Deshacer la prórroga' })).not.toBeInTheDocument();
  });
});

describe('Entrega: informe, deshacer y motivos reales (CP-2666, CP-2674)', () => {
  it('CP-2666 — la entrega informa el mes ya emitido y el depósito por devolver, con el enlace al depósito, y se queda a la vista', async () => {
    const user = userEvent.setup();
    const { onChanged } = setup(
      {},
      {
        write: () => ({
          id: 'c1',
          handover: {
            recalculatedPeriods: ['2026-11'],
            keptPeriods: [],
            settledMonth: { liquidacionId: 'l9', period: '2026-12-01', status: 'Enviada' },
            deposit: { id: 'd1', amount: '100000', currency: 'ARS', status: 'Cobrado' },
          },
        }),
      },
    );
    await user.click(await screen.findByRole('button', { name: 'Registrar entrega' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Fecha de entrega/), '2026-11-15');
    await user.click(dialog.getByRole('button', { name: 'Registrar entrega' }));
    expect(await dialog.findByText(/ya se emitió por el mes completo y no se modificó/)).toBeInTheDocument();
    expect(dialog.getByText(/se recalculó hasta la fecha de entrega/)).toBeInTheDocument();
    expect(dialog.getByText(/Hay un depósito por devolver/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Ir al depósito' })).toHaveAttribute('href', '/contracts/c1#deposito');
    expect(onChanged).toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Entendido' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('CP-3454 — un vencido al llegar su fin real (inactivo, sin cierre ni entrega) ofrece registrar la entrega con su fin real propuesto, y no deshacerla', async () => {
    const user = userEvent.setup();
    setup({ status: 'Vencido', isActive: false, closedAt: null, deliveredAt: null, actualEndDate: '2026-10-31T00:00:00.000Z' });
    expect(screen.queryByRole('button', { name: 'Deshacer la entrega' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Registrar entrega' }));
    expect(((await screen.findByLabelText(/Fecha de entrega/)) as HTMLInputElement).value).toBe('2026-10-31');
    expect(screen.getByText(/Propuesta: el fin real ya decidido del contrato/)).toBeInTheDocument();
  });

  it('CP-3463 — un vencido al llegar su fin real ofrece deshacer la prórroga (cargada por error)', async () => {
    const user = userEvent.setup();
    setup({ status: 'Vencido', isActive: false, closedAt: null, deliveredAt: null, actualEndDate: '2026-10-31T00:00:00.000Z' });
    await user.click(await screen.findByRole('button', { name: 'Deshacer la prórroga' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer prórroga' }));
    await waitFor(() => expect(writes().map((w: unknown[]) => w[0])).toContain('/contracts/c1/oral-extension/undo'));
  });

  it('CP-2666 — un vencido sin decisión (activo y sin cierre) ofrece la entrega; uno cerrado por entrega ofrece deshacerla', async () => {
    const user = userEvent.setup();
    const { onChanged } = setup({ status: 'Vencido', isActive: true, closedAt: null });
    expect(await screen.findByRole('button', { name: 'Registrar entrega' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deshacer la entrega' })).not.toBeInTheDocument();
    cleanup();

    setup({ status: 'Vencido', isActive: false, closedAt: '2026-11-16T00:00:00.000Z' });
    expect(screen.queryByRole('button', { name: 'Registrar entrega' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Deshacer la entrega' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer entrega' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/contracts/c1/handover/undo');
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Entrega deshecha'));
    expect(onChanged).toBeDefined();
  });

  it('CP-2674 — deshacer la entrega o la prórroga muestra el motivo real que devolvió el servidor', async () => {
    const user = userEvent.setup();
    setup(
      { status: 'Vencido', isActive: false, closedAt: '2026-11-16T00:00:00.000Z' },
      { write: () => { throw new ApiRequestError(409, 'HANDOVER_HAS_SETTLEMENTS', 'There are settlements'); } },
    );
    await user.click(await screen.findByRole('button', { name: 'Deshacer la entrega' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer entrega' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Hay liquidaciones generadas después de la entrega')));
    cleanup();
    toastError.mockReset();

    setup(
      { actualEndDate: '2027-03-31T00:00:00.000Z' },
      { followUps: [], periods: [PERIODS[0]], write: () => { throw new ApiRequestError(409, 'EXTENSION_HAS_SETTLEMENTS', 'There are settlements'); } },
    );
    await user.click(await screen.findByRole('button', { name: 'Deshacer la prórroga' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer prórroga' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Hay liquidaciones posteriores al fin anterior')));
  });
});

describe('Entrega anterior al último período emitido (CP-2697)', () => {
  it('CP-2697 — el rechazo nombra la liquidación que fija el mínimo y ofrece abrirla', async () => {
    const user = userEvent.setup();
    setup(
      {},
      {
        write: () => {
          throw new ApiRequestError(409, 'HANDOVER_TOO_EARLY', 'The handover cannot be before', { minimum: '2026-11-01', settlement: { id: 'l9', period: '2026-11-01', status: 'Enviada' } });
        },
      },
    );
    await user.click(await screen.findByRole('button', { name: 'Registrar entrega' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Fecha de entrega/), '2026-10-31');
    await user.click(dialog.getByRole('button', { name: 'Registrar entrega' }));
    const link = await dialog.findByRole('link', { name: 'Ver la liquidación que fija el mínimo' });
    expect(link).toHaveAttribute('href', '/liquidaciones/l9');
  });
});

describe('Entrega de las llaves de un contrato rescindido (CP-2984)', () => {
  it('un rescindido sin entrega ofrece registrarla y explica que la propiedad sigue ocupada y la facturación termina en la rescisión; con la entrega ya registrada ofrece deshacerla', async () => {
    const user = userEvent.setup();
    setup({ status: 'Rescindido', isActive: false, closedAt: '2026-11-15T13:00:00.000Z', actualEndDate: '2026-11-15T00:00:00.000Z', deliveredAt: null }, { followUps: [] });
    expect(await screen.findByRole('button', { name: 'Registrar entrega' })).toBeInTheDocument();
    expect(screen.getByText(/pendiente de entrega: la propiedad sigue ocupada/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renovar' })).not.toBeInTheDocument();
    // El fin real de un rescindido no es una prórroga de palabra.
    expect(screen.queryByText(/prórroga de palabra/)).not.toBeInTheDocument();
    cleanup();

    setup({ status: 'Rescindido', isActive: false, closedAt: '2026-11-15T13:00:00.000Z', actualEndDate: '2026-11-15T00:00:00.000Z', deliveredAt: '2026-11-20T00:00:00.000Z' }, { followUps: [] });
    expect(screen.queryByRole('button', { name: 'Registrar entrega' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Deshacer la entrega' }));
    await user.click(await screen.findByRole('button', { name: 'Deshacer entrega' }));
    await waitFor(() => expect(writes()[0][0]).toBe('/contracts/c1/handover/undo'));
  });

  it('la entrega de un rescindido es solo de gerencia', async () => {
    auth.role = 'Ventas';
    setup({ status: 'Rescindido', isActive: false, deliveredAt: null }, { followUps: [] });
    await screen.findByText('Sin seguimiento abierto');
    expect(screen.queryByRole('button', { name: 'Registrar entrega' })).not.toBeInTheDocument();
  });

  it('CP-3009 — la entrega de un rescindido posterior a la rescisión muestra los días de ocupación y ofrece el cargo, sin cobrarlo solo', async () => {
    const user = userEvent.setup();
    setup(
      { status: 'Rescindido', isActive: false, closedAt: '2026-11-10T13:00:00.000Z', actualEndDate: '2026-11-10T00:00:00.000Z', deliveredAt: null },
      {
        followUps: [],
        write: () => ({
          id: 'c1',
          handover: {
            recalculatedPeriods: [],
            keptPeriods: [],
            settledMonth: null,
            deposit: null,
            postTermination: { from: '2026-11-11', to: '2026-11-25', days: 15, suggestedAmount: '45000.00', currency: 'ARS' },
          },
        }),
      },
    );
    await user.click(await screen.findByRole('button', { name: 'Registrar entrega' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Fecha de entrega/), '2026-11-25');
    await user.click(dialog.getByRole('button', { name: 'Registrar entrega' }));
    expect(await screen.findByText('Ocupación posterior a la rescisión')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear el cargo al inquilino' })).toBeInTheDocument();
    expect(writes()).toHaveLength(1);
  });
});
