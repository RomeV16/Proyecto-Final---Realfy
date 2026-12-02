// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, toast } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/reports',
}));

import { ApiRequestError } from '@/lib/api-client';
import { ReportSchedulingSection } from './report-scheduling';

const TYPES = ['ownerStatement', 'propertyProfitability', 'cashFlow', 'commissionSummary', 'pipelineAnalytics', 'morosidad'];
const OWNER = { id: 'own-1', firstName: 'Ana', lastName: 'Torres' };

function schedule(overrides: Record<string, unknown> = {}) {
  return {
    id: 's-1',
    reportType: 'cashFlow',
    frequency: 'monthly',
    recipients: ['gerencia@inmo.test'],
    format: 'excel',
    isActive: true,
    nextRunAt: '2026-12-01T12:00:00.000Z',
    lastRunAt: null,
    lastAttemptAt: null,
    lastStatus: null,
    lastError: null,
    filters: {},
    ...overrides,
  };
}

let schedules: ReturnType<typeof schedule>[];
let writes: Array<{ path: string; method: string; body: Record<string, unknown> }>;
let failWrite: ApiRequestError | null;

beforeEach(() => {
  apiClient.mockReset();
  toast.success.mockReset();
  schedules = [];
  writes = [];
  failWrite = null;
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET' && path === '/report-schedules') return Promise.resolve(structuredClone(schedules));
    if (method === 'GET' && path.startsWith('/persons')) return Promise.resolve({ items: [OWNER] });
    if (method === 'GET' && path.startsWith('/pipelines')) return Promise.resolve([{ id: 'pip-1', name: 'Alquileres' }]);
    writes.push({ path, method, body: init?.body ? JSON.parse(init.body) : {} });
    return failWrite ? Promise.reject(failWrite) : Promise.resolve({});
  });
});

async function open() {
  const user = userEvent.setup();
  renderEs(<ReportSchedulingSection reportTypes={TYPES} />);
  await user.click(screen.getByRole('button', { name: /Envío programado/ }));
  return user;
}

describe('ReportSchedulingSection — parámetros de cada reporte (CP-2023, CP-2024)', () => {
  it('CP-2023 — el estado de cuenta del locador pide el locador y lo manda en los filtros', async () => {
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Crear programación' }));
    await user.selectOptions(screen.getByLabelText('Tipo de reporte'), 'ownerStatement');
    await user.type(screen.getByLabelText('Destinatarios'), 'gerencia@inmo.test');

    // Sin locador no se guarda: el envío nunca podría generarse.
    await user.click(screen.getAllByRole('button', { name: 'Crear programación' }).at(-1)!);
    expect(await screen.findByText('Elegí el locador: sin él el estado de cuenta no se puede generar.')).toBeInTheDocument();
    expect(writes).toHaveLength(0);

    await user.type(screen.getByLabelText('Locador'), 'Ana');
    await user.click(await screen.findByRole('button', { name: /Ana Torres/ }));
    await user.click(screen.getAllByRole('button', { name: 'Crear programación' }).at(-1)!);

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      path: '/report-schedules',
      method: 'POST',
      body: { reportType: 'ownerStatement', filters: { ownerId: 'own-1' }, recipients: ['gerencia@inmo.test'] },
    });
    expect(toast.success).toHaveBeenCalledWith('Programación guardada');
  });

  it('un reporte sin dato obligatorio se programa con filtros vacíos y cambiar de tipo descarta el locador elegido', async () => {
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Crear programación' }));
    await user.selectOptions(screen.getByLabelText('Tipo de reporte'), 'ownerStatement');
    await user.type(screen.getByLabelText('Locador'), 'Ana');
    await user.click(await screen.findByRole('button', { name: /Ana Torres/ }));
    await user.selectOptions(screen.getByLabelText('Tipo de reporte'), 'cashFlow');
    expect(screen.queryByLabelText('Locador')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Destinatarios'), 'a@inmo.test');
    await user.click(screen.getAllByRole('button', { name: 'Crear programación' }).at(-1)!);

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ reportType: 'cashFlow', filters: {} });
  });

  it('CP-2024 — el motivo real del rechazo llega al formulario, no un "no se pudo guardar"', async () => {
    failWrite = new ApiRequestError(400, 'VALIDATION_ERROR', 'Invalid report schedule payload');
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Crear programación' }));
    await user.selectOptions(screen.getByLabelText('Tipo de reporte'), 'cashFlow');
    await user.type(screen.getByLabelText('Destinatarios'), 'a@inmo.test');
    await user.click(screen.getAllByRole('button', { name: 'Crear programación' }).at(-1)!);
    // El rechazo de la API se muestra como aviso con su código, no como un texto fijo.
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No se pudo guardar la programación')).not.toBeInTheDocument();
  });

  it('editar un envío conserva el locador ya guardado sin volver a elegirlo', async () => {
    schedules = [schedule({ id: 's-9', reportType: 'ownerStatement', filters: { ownerId: 'own-1' } })];
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen.getByText('Se conserva el locador ya elegido; elegí otro para cambiarlo.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[0]);

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ path: '/report-schedules/s-9', method: 'PATCH', body: { filters: { ownerId: 'own-1' } } });
  });
});

describe('ReportSchedulingSection — filtros ocultos y envíos retenidos (CP-2054, CP-2055)', () => {
  it('CP-2054 — editar un envío conserva los filtros que el formulario no muestra', async () => {
    schedules = [schedule({ id: 's-7', reportType: 'cashFlow', filters: { propertyId: 'prop-9' } })];
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[0]);

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body.filters).toEqual({ propertyId: 'prop-9' });
  });

  it('CP-2055 — un envío retenido por el modo del ambiente se ve como retenido, con su motivo', async () => {
    schedules = [
      schedule({ id: 'h', lastStatus: 'held', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'MESSAGING_OFF' }),
    ];
    await open();
    expect(await screen.findByText(/retenido, no se envió/)).toBeInTheDocument();
    expect(screen.getByText(/El envío de correos está desactivado en este ambiente/)).toBeInTheDocument();
  });

  it('un estado de cuenta cuyo dueño ya no está disponible muestra su motivo', async () => {
    schedules = [
      schedule({ id: 'o', lastStatus: 'failed', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'OWNER_NOT_AVAILABLE' }),
    ];
    await open();
    expect(await screen.findByText(/El locador ya no está disponible/)).toBeInTheDocument();
  });
});

describe('ReportSchedulingSection — destinatarios fuera del equipo (CP-4420)', () => {
  it('un envío desactivado porque un destinatario ya no es usuario activo muestra su motivo', async () => {
    schedules = [
      schedule({ id: 'r', lastStatus: 'failed', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'RECIPIENT_NOT_ALLOWED' }),
    ];
    await open();
    expect(await screen.findByText(/Un destinatario ya no es un usuario activo/)).toBeInTheDocument();
  });
});

describe('ReportSchedulingSection — resultado de cada envío (CP-2025, CP-2026)', () => {
  it('CP-2025 — un envío que falló muestra cuándo y por qué, y uno nunca enviado lo dice', async () => {
    schedules = [
      schedule({ id: 'a', lastStatus: 'failed', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'FILTERS_INVALID: ownerId' }),
      schedule({ id: 'b', lastStatus: 'failed', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'MESSAGING_OFF' }),
      schedule({ id: 'c', lastStatus: 'partial', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastError: 'EMAIL_REJECTED: 1 of 2 recipients' }),
      schedule({ id: 'd', lastStatus: 'ok', lastAttemptAt: '2026-11-28T12:00:00.000Z', lastRunAt: '2026-11-28T12:00:00.000Z' }),
      schedule({ id: 'e' }),
    ];
    await open();

    expect(await screen.findByText(/Falta un dato que el reporte exige \(ownerId\)/)).toBeInTheDocument();
    expect(screen.getByText(/El envío de correos está desactivado en este ambiente/)).toBeInTheDocument();
    expect(screen.getByText(/no llegó a todos/)).toBeInTheDocument();
    expect(screen.getByText(/El correo fue rechazado \(1 de 2 destinatarios\)/)).toBeInTheDocument();
    expect(screen.getAllByText(/Último intento .*: no se envió/)).toHaveLength(2);
    expect(screen.getByText(/enviado/)).toBeInTheDocument();
    expect(screen.getByText('Todavía no se envió.')).toBeInTheDocument();
  });

  it('CP-2026 — una lista que no cargó se avisa con reintento y no como "no hay envíos"', async () => {
    let attempts = 0;
    apiClient.mockImplementation((path: string) => {
      if (path === '/report-schedules') {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló'))
          : Promise.resolve([schedule()]);
      }
      return Promise.resolve({});
    });
    const user = await open();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No hay programaciones configuradas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Flujo de caja mensual')).toBeInTheDocument();
  });

  it('eliminar pide confirmación', async () => {
    schedules = [schedule()];
    const user = await open();
    await user.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('dialog');
    expect(apiClient).not.toHaveBeenCalledWith('/report-schedules/s-1', expect.objectContaining({ method: 'DELETE' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(writes).toContainEqual({ path: '/report-schedules/s-1', method: 'DELETE', body: {} }));
  });
});
