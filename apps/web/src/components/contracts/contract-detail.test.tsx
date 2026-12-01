// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts/c-1',
}));
vi.mock('./closure-summary', () => ({ ClosureSummary: () => null }));
vi.mock('./contract-rules', () => ({ ContractRules: () => null }));
vi.mock('@/components/follow-ups/contract-expiration', () => ({ ContractExpiration: () => null }));
vi.mock('./contract-charge-rules', () => ({ ContractChargeRules: () => null }));
vi.mock('@/components/fees/contract-fees', () => ({ ContractFees: () => null }));
vi.mock('@/components/collections/contract-collection', () => ({ ContractCollection: () => null }));
vi.mock('./commission-config', () => ({ CommissionConfig: () => null }));
vi.mock('./generate-document-modal', () => ({ GenerateDocumentModal: () => null }));
vi.mock('./adjustment-timeline', () => ({ AdjustmentTimeline: () => null }));

import { ApiRequestError } from '@/lib/api-client';
import { ContractDetailView } from './contract-detail';

function contract(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    contractType: 'Alquiler',
    status: 'Borrador',
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2028-01-01T00:00:00.000Z',
    rentAmount: '100000',
    rentCurrency: 'ARS',
    isActive: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    property: { id: 'p-1', title: 'Depto de prueba' },
    persons: [],
    guarantees: [],
    adjustments: [],
    schedules: [],
    ...overrides,
  };
}

/** Responde GET con el contrato y delega el resto en `onPost`. */
function mockApi(
  getContract: () => unknown,
  onPost: () => Promise<unknown> = () => Promise.resolve({}),
) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return onPost();
    if (path === '/contracts/c-1') return Promise.resolve(getContract());
    return Promise.resolve({});
  });
}

async function renderDetail() {
  renderEs(<ContractDetailView contractId="c-1" />);
  await screen.findByRole('heading', { name: 'Depto de prueba' });
  return userEvent.setup();
}

const activateButton = () => screen.queryByRole('button', { name: 'Activar contrato' });

describe('ContractDetailView — activación', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('%s ve el botón en un borrador', async (role) => {
    auth.role = role;
    mockApi(() => contract());
    await renderDetail();
    expect(activateButton()).toBeInTheDocument();
    expect(screen.getByText(/Este contrato es un borrador/)).toBeInTheDocument();
  });

  it.each(['Lectura', 'Liquidaciones', 'Soporte'])('%s no ve el botón', async (role) => {
    auth.role = role;
    mockApi(() => contract());
    await renderDetail();
    expect(activateButton()).not.toBeInTheDocument();
  });

  it.each(['Activo', 'Vencido', 'Rescindido', 'Archivado'])(
    'no se ofrece activar un contrato %s',
    async (status) => {
      mockApi(() => contract({ status }));
      await renderDetail();
      expect(activateButton()).not.toBeInTheDocument();
    },
  );

  it('pide confirmación, activa y vuelve a leer el contrato', async () => {
    let status = 'Borrador';
    mockApi(
      () => contract({ status }),
      async () => {
        status = 'Activo';
        return {};
      },
    );
    const user = await renderDetail();

    await user.click(activateButton()!);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('la propiedad queda como alquilada');
    expect(apiClient).not.toHaveBeenCalledWith('/contracts/c-1/activate', expect.anything());

    await user.click(screen.getByRole('button', { name: 'Sí, activar' }));

    await waitFor(() => expect(screen.getByText('Contrato activado')).toBeInTheDocument());
    expect(apiClient).toHaveBeenCalledWith('/contracts/c-1/activate', { method: 'POST' });
    await waitFor(() => expect(activateButton()).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('un contrato que no es de alquiler usa el texto sin propiedad alquilada', async () => {
    mockApi(() => contract({ contractType: 'Venta' }));
    const user = await renderDetail();
    await user.click(activateButton()!);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toHaveTextContent('alquilada');
  });

  it('CP-3337 — con el contrato anterior vencido sin entrega, muestra el aviso con la fecha sugerida y, confirmado, activa registrando esa entrega en el mismo pedido', async () => {
    let calls = 0;
    mockApi(
      () => contract(),
      () =>
        ++calls === 1
          ? Promise.reject(
              new ApiRequestError(409, 'PREVIOUS_CONTRACT_UNDECIDED', 'x', {
                previous: { id: 'prev-1', startDate: '2024-01-01', endDate: '2025-12-31', tenants: ['Ana Prueba'] },
                suggestedDeliveredOn: '2025-12-31',
              }),
            )
          : Promise.resolve({}),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));
    expect(await screen.findByText(/inquilino Ana Prueba, vencido el 31\/12\/2025/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Registrar la entrega y activar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/contracts/c-1/activate', {
        method: 'POST',
        body: JSON.stringify({ closePrevious: { contractId: 'prev-1', deliveredOn: '2025-12-31' } }),
      }),
    );
  });

  it('cancelar cierra el diálogo sin llamar a la API', async () => {
    mockApi(() => contract());
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient).not.toHaveBeenCalledWith('/contracts/c-1/activate', expect.anything());
  });

  it('mientras activa, el diálogo queda bloqueado', async () => {
    let release: () => void = () => {};
    mockApi(
      () => contract(),
      () => new Promise((resolve) => (release = () => resolve({}))),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));

    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sí, activar' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('CONTRACT_NOT_ACTIVATABLE muestra la lista de motivos y no el aviso de error', async () => {
    mockApi(
      () => contract(),
      () =>
        Promise.reject(
          new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'no activable', {
            problems: [{ code: 'MISSING_INQUILINO' }, { code: 'LESSOR_SHARES_INVALID' }],
          }),
        ),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se puede activar el contrato:');
    expect(alert).toHaveTextContent('Falta cargar al menos un inquilino.');
    expect(alert).toHaveTextContent('Los locadores tienen que sumar exactamente 100 % del cobro');
    expect(screen.queryByText(/Este contrato es un borrador/)).not.toBeInTheDocument();
    expect(screen.queryByText('no activable')).not.toBeInTheDocument();
    expect(activateButton()).toBeInTheDocument();
  });

  it('otro error de la API muestra su mensaje', async () => {
    mockApi(
      () => contract(),
      () => Promise.reject(new ApiRequestError(400, 'INVALID_TRANSITION', 'Transición inválida', { params: { from: 'Borrador', to: 'Activo' } })),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));
    expect(await screen.findByText('No se puede pasar de Borrador a Activo.')).toBeInTheDocument();
  });

  it('un fallo sin código de la API muestra el mensaje genérico', async () => {
    mockApi(
      () => contract(),
      () => Promise.reject(new Error('red caída')),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));
    expect(await screen.findByText('No se pudo activar el contrato')).toBeInTheDocument();
  });
});

describe('ContractDetailView — rescisión', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('solo Admin y Gerente ven Rescindir en un contrato activo', async () => {
    auth.role = 'Ventas';
    mockApi(() => contract({ status: 'Activo' }));
    await renderDetail();
    expect(screen.queryByRole('button', { name: 'Rescindir contrato' })).not.toBeInTheDocument();
  });

  /** Responde también la vista previa de la rescisión. */
  function mockWithPreview(getContract: () => unknown, onPost: () => Promise<unknown>, preview: unknown) {
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return onPost();
      if (path === '/contracts/c-1') return Promise.resolve(getContract());
      if (path.startsWith('/contracts/c-1/terminate/preview')) return Promise.resolve(preview);
      return Promise.resolve({});
    });
  }
  const PREVIEW = {
    terminationDate: '2026-11-15',
    canTerminate: true,
    problem: null,
    settlements: [{ id: 'l-11', period: '2026-11-01', status: 'Borrador', total: '90000', outcome: 'prorated' }],
    deposit: null,
  };

  it('CP-2984 — el diálogo pide motivo, muestra qué pasa con cada liquidación y rescinde con la fecha y el motivo', async () => {
    let status = 'Activo';
    mockWithPreview(
      () => contract({ status }),
      async () => {
        status = 'Rescindido';
        return {};
      },
      PREVIEW,
    );
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Rescindir contrato' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/se recalcula prorrateada hasta la fecha/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Rescindir' }));
    expect(await within(dialog).findByText('Escribí el motivo de la rescisión.')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalledWith('/contracts/c-1/terminate', expect.anything());

    expect(within(dialog).getByText('Indicá si las llaves ya se devolvieron.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Motivo/), 'Mutuo acuerdo');
    await user.click(within(dialog).getByRole('radio', { name: 'Todavía no' }));
    expect(within(dialog).getByText(/sigue ocupada por este contrato/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Rescindir' }));
    await waitFor(() => expect(screen.getByText('Contrato rescindido')).toBeInTheDocument());
    const call = apiClient.mock.calls.find(([path]) => path === '/contracts/c-1/terminate')!;
    // Sin las llaves no se manda la entrega: la propiedad sigue ocupada.
    expect(JSON.parse((call[1] as { body: string }).body)).toEqual({ terminationDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), reason: 'Mutuo acuerdo' });
  });

  it('CP-3009 — con las llaves devueltas manda la fecha de entrega (por defecto la de la rescisión) y muestra la ocupación posterior con el cargo sugerido', async () => {
    mockWithPreview(
      () => contract({ status: 'Activo' }),
      async () => ({
        termination: {
          keptPeriods: [],
          settledMonth: null,
          deposit: null,
          pendingHandover: false,
          postTermination: { from: '2026-11-11', to: '2026-11-25', days: 15, suggestedAmount: '45000.00', currency: 'ARS' },
        },
      }),
      PREVIEW,
    );
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Rescindir contrato' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/se recalcula prorrateada/);
    await user.type(within(dialog).getByLabelText(/Motivo/), 'Mutuo acuerdo');
    await user.click(within(dialog).getByRole('radio', { name: 'Sí' }));
    const delivered = within(dialog).getByLabelText(/Fecha de entrega de las llaves/) as HTMLInputElement;
    const termination = (within(dialog).getByLabelText(/Fecha efectiva/) as HTMLInputElement).value;
    expect(delivered.value).toBe(termination);
    await user.click(within(dialog).getByRole('button', { name: 'Rescindir' }));
    expect(await screen.findByText('Ocupación posterior a la rescisión')).toBeInTheDocument();
    const call = apiClient.mock.calls.find(([path]) => path === '/contracts/c-1/terminate')!;
    expect(JSON.parse((call[1] as { body: string }).body)).toMatchObject({ deliveredAt: termination });
  });

  it('CP-2984 — con borradores de meses posteriores no deja confirmar y enlaza a cada uno', async () => {
    mockWithPreview(
      () => contract({ status: 'Activo' }),
      () => Promise.resolve({}),
      {
        ...PREVIEW,
        canTerminate: false,
        problem: { error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS' },
        settlements: [...PREVIEW.settlements, { id: 'l-12', period: '2026-12-01', status: 'Borrador', total: '90000', outcome: 'blocking' }],
      },
    );
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Rescindir contrato' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/anulalas antes de rescindir/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Ver liquidación' })).toHaveAttribute('href', '/es/liquidaciones/l-12');
    expect(within(dialog).getByRole('button', { name: 'Rescindir' })).toBeDisabled();
  });

  it('si la rescisión falla muestra el mensaje de la API', async () => {
    mockWithPreview(
      () => contract({ status: 'Activo' }),
      () => Promise.reject(new ApiRequestError(400, 'X', 'No se pudo')),
      PREVIEW,
    );
    const user = await renderDetail();
    await user.click(screen.getByRole('button', { name: 'Rescindir contrato' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/se recalcula prorrateada/);
    await user.type(within(dialog).getByLabelText(/Motivo/), 'Mutuo acuerdo');
    await user.click(within(dialog).getByRole('radio', { name: 'Todavía no' }));
    await user.click(within(dialog).getByRole('button', { name: 'Rescindir' }));
    expect(await screen.findByText('No se pudo')).toBeInTheDocument();
  });

  it('CP-3009 — un rescindido con la rescisión nueva y sin entrega dice que está pendiente de entrega', async () => {
    mockApi(() =>
      contract({ status: 'Rescindido', terminationDate: '2026-11-15T00:00:00.000Z', terminationReason: 'Mutuo acuerdo', deliveredAt: null, closedAt: '2026-11-15T13:00:00.000Z' }),
    );
    await renderDetail();
    expect(within(screen.getByLabelText('Rescisión')).getByText(/Rescindido, pendiente de entrega/)).toBeInTheDocument();
  });

  it('CP-2984 — la ficha de un rescindido muestra la fecha, el motivo y la entrega de las llaves', async () => {
    mockApi(() =>
      contract({
        status: 'Rescindido',
        terminationDate: '2026-11-15T00:00:00.000Z',
        terminationReason: 'Mutuo acuerdo',
        deliveredAt: '2026-11-20T00:00:00.000Z',
        closedAt: '2026-11-15T13:00:00.000Z',
      }),
    );
    await renderDetail();
    const summary = screen.getByLabelText('Rescisión');
    expect(within(summary).getByText('Mutuo acuerdo')).toBeInTheDocument();
    expect(within(summary).getByText('15 de noviembre de 2026')).toBeInTheDocument();
    expect(within(summary).getByText('20 de noviembre de 2026')).toBeInTheDocument();
  });

  it('CP-2984 — un rescindido de antes sin motivo lo dice, y avisa de los borradores posteriores con la acción de anularlos', async () => {
    let after = [{ id: 'l-12', period: '2026-12-01T00:00:00.000Z', status: 'Borrador' }];
    mockApi(
      () => contract({ status: 'Rescindido', closedAt: '2026-11-27T15:00:00.000Z', settlementsAfterEnd: after }),
      async () => {
        after = [];
        return {};
      },
    );
    const user = await renderDetail();
    expect(screen.getByText(/Sin motivo registrado/)).toBeInTheDocument();
    // Sin fecha de rescisión (de antes) no se muestra «pendiente de entrega».
    expect(screen.queryByText(/pendiente de entrega/)).not.toBeInTheDocument();
    expect(screen.getByText('Liquidaciones posteriores al fin del contrato')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anular' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Anular' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/liquidaciones/l-12/transition', { method: 'POST', body: JSON.stringify({ status: 'Anulada' }) }));
    await waitFor(() => expect(screen.queryByText('Liquidaciones posteriores al fin del contrato')).not.toBeInTheDocument());
  });
});

const CALCULATED = {
  id: 'a-1',
  contractId: 'c-1',
  periodNumber: 1,
  adjustmentDate: '2026-04-01T00:00:00.000Z',
  previousAmount: '100000',
  newAmount: '115000',
  percentage: '15',
  currency: 'ARS',
  indexType: 'FixedPercent',
  indexValues: null,
  notes: null,
  calculatedAt: '2026-03-20T00:00:00.000Z',
  appliedAt: null,
  isProvisional: false,
};
const PENDING_SCHEDULE = {
  id: 's-1',
  contractId: 'c-1',
  periodNumber: 1,
  nextAdjustmentDate: '2026-04-01T00:00:00.000Z',
  status: 'Pending',
};

describe('ContractDetailView — ajustes con la forma de la API (CP-1970, CP-1985)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('ofrece calcular con el cronograma pendiente y aplicar el ajuste calculado, y refresca la ficha', async () => {
    let adjustments: unknown[] = [];
    let schedules: unknown[] = [PENDING_SCHEDULE];
    const posts: string[] = [];
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        posts.push(path);
        if (path.endsWith('/calculate')) {
          adjustments = [CALCULATED];
          schedules = [{ ...PENDING_SCHEDULE, status: 'Calculated' }];
        }
        if (path.endsWith('/apply')) adjustments = [{ ...CALCULATED, appliedAt: '2026-04-01T09:00:00.000Z' }];
        return Promise.resolve({});
      }
      if (path === '/contracts/c-1') return Promise.resolve(contract({ status: 'Activo', adjustments, schedules }));
      return Promise.resolve({});
    });
    const user = await renderDetail();

    expect(screen.queryByRole('button', { name: 'Aplicar ajuste' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Calcular ajuste' }));
    await waitFor(() => expect(posts).toContain('/contracts/c-1/adjustments/calculate'));

    // Calculado: el botón de aplicar aparece (antes no aparecía nunca por leer campos que la API no manda).
    const apply = await screen.findByRole('button', { name: 'Aplicar ajuste' });
    await user.click(apply);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('pasa de $');
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar ajuste' }));

    await waitFor(() => expect(posts).toContain('/contracts/c-1/adjustments/a-1/apply'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Aplicar ajuste' })).not.toBeInTheDocument());
    expect(screen.getByText('Ajuste aplicado exitosamente')).toBeInTheDocument();
  });

  it('cancelar la confirmación no aplica el ajuste', async () => {
    mockApi(() => contract({ status: 'Activo', adjustments: [CALCULATED], schedules: [] }));
    const user = await renderDetail();
    await user.click(await screen.findByRole('button', { name: 'Aplicar ajuste' }));
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalledWith('/contracts/c-1/adjustments/a-1/apply', expect.anything());
  });

  it('un borrador y un contrato activo se pueden editar desde la ficha; uno cerrado, no', async () => {
    mockApi(() => contract());
    await renderDetail();
    expect(screen.getByRole('link', { name: 'Editar' })).toHaveAttribute('href', '/es/contracts/c-1/edit');
  });

  it('un contrato cerrado no ofrece editar', async () => {
    mockApi(() => contract({ status: 'Rescindido' }));
    await renderDetail();
    expect(screen.queryByRole('link', { name: 'Editar' })).not.toBeInTheDocument();
  });

  it('cada motivo de una activación fallida lleva a la sección que lo corrige', async () => {
    mockApi(
      () => contract(),
      () =>
        Promise.reject(
          new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'no activable', {
            problems: [{ code: 'MISSING_INQUILINO' }, { code: 'INVALID_DATES' }, { code: 'LESSOR_SHARES_INVALID' }],
          }),
        ),
    );
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));

    const alert = await screen.findByRole('alert');
    // Inquilino y locadores tienen su sección en la misma ficha; las fechas se corrigen en la edición.
    const sections = within(alert)
      .getAllByRole('link', { name: 'Ir a la sección' })
      .map((link) => link.getAttribute('href'));
    expect(sections).toEqual(['#contract-persons', '#contract-lessors']);
    const edits = within(alert)
      .getAllByRole('link', { name: 'Corregir' })
      .map((link) => link.getAttribute('href'));
    expect(edits).toEqual(['/es/contracts/c-1/edit#fechas']);
  });
});

describe('ContractDetailView — carga y refresco (CP-2008, CP-2009)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('un error de carga se avisa con reintento y no como "no existe"', async () => {
    let attempts = 0;
    apiClient.mockImplementation((path: string) => {
      if (path !== '/contracts/c-1') return Promise.resolve({});
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló'))
        : Promise.resolve(contract());
    });
    const user = userEvent.setup();
    renderEs(<ContractDetailView contractId="c-1" />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Este contrato no existe o ya no está disponible.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Depto de prueba' })).toBeInTheDocument();
  });

  it('un 404 sí dice que el contrato no existe', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(404, 'CONTRACT_NOT_FOUND', 'no')));
    renderEs(<ContractDetailView contractId="c-1" />);
    expect(await screen.findByText('Este contrato no existe o ya no está disponible.')).toBeInTheDocument();
  });

  it('tras una acción la ficha se refresca sin desmontarse: la cabecera no parpadea', async () => {
    let status = 'Borrador';
    let release: (v: unknown) => void = () => {};
    let reads = 0;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST' || path !== '/contracts/c-1') return Promise.resolve({});
      reads += 1;
      if (reads === 1) return Promise.resolve(contract({ status }));
      // La segunda lectura queda colgada: mientras tanto la ficha tiene que seguir en pantalla.
      return new Promise((resolve) => (release = () => resolve(contract({ status: 'Activo' }))));
    });
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));

    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByRole('heading', { name: 'Depto de prueba' })).toBeInTheDocument();
    status = 'Activo';
    release({});
    await waitFor(() => expect(activateButton()).not.toBeInTheDocument());
  });

  it('si la lectura posterior falla, conserva la ficha y ofrece reintentar', async () => {
    let reads = 0;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST' || path !== '/contracts/c-1') return Promise.resolve({});
      reads += 1;
      return reads === 1
        ? Promise.resolve(contract())
        : Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló'));
    });
    const user = await renderDetail();
    await user.click(activateButton()!);
    await user.click(await screen.findByRole('button', { name: 'Sí, activar' }));

    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Depto de prueba' })).toBeInTheDocument();
  });
});
