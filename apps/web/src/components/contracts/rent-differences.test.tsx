// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Gerente' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { RentDifferences, type RentDifferenceReport } from './rent-differences';

const nb = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ');

function report(months: RentDifferenceReport['months']): RentDifferenceReport {
  return {
    adjustmentId: 'adj-final',
    provisionalAdjustmentId: 'adj-prov',
    periodNumber: 1,
    effectiveFrom: '2026-12',
    provisionalRent: '104550',
    officialRent: '105060',
    monthlyDelta: '510.00',
    months,
    total: '510.00',
  };
}

const PENDING = { period: '2026-12', status: 'pending' as const, delta: '459.00', expected: '94554.00', emitted: '94095.00', charged: '0.00' };
const WAITING = { period: '2026-11', status: 'waiting' as const, delta: '0.00', expected: '94554.00', emitted: null, charged: '0.00' };
const CREDIT = { period: '2027-01', status: 'pending' as const, delta: '-300.00', expected: '94554.00', emitted: '94854.00', charged: '0.00' };

function serve(initial: RentDifferenceReport[], onSettle?: (body: unknown) => unknown) {
  apiClient.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === '/contracts/c-1/adjustments?pendingTrueUp=true') return initial;
    if (path === '/liquidaciones/rent-differences/settle' && init?.method === 'POST') return onSettle?.(JSON.parse(init.body ?? '{}'));
    throw new Error(`inesperado: ${path}`);
  });
}

describe('RentDifferences', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Gerente';
  });

  it('CP-2411 — lista cada mes con lo que falta cobrar o acreditar y los que esperan una liquidación emitida', async () => {
    serve([report([WAITING, PENDING, CREDIT])]);
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    const section = await screen.findByRole('region', { name: 'Correcciones de ajustes provisorios' });
    const text = nb(section.textContent);
    expect(text).toContain('Desde 12/2026: provisorio $ 104.550,00, definitivo $ 105.060,00.');
    expect(text).toContain('11/2026Espera una liquidación emitida de ese mes.');
    expect(text).toContain('12/2026Se cobran $ 459,00 en la próxima liquidación.');
    expect(text).toContain('01/2027Se acreditan $ 300,00 en la próxima liquidación.');
    expect(within(section).getAllByRole('button', { name: 'Dar por saldada' })).toHaveLength(3);
  });

  it('CP-2411 — Admin o Gerente da por saldado un mes con su motivo y la lista se actualiza', async () => {
    let sent: unknown;
    serve([report([WAITING, PENDING])], (body) => {
      sent = body;
      return [report([PENDING])];
    });
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/11\/2026/);
    await user.click(screen.getAllByRole('button', { name: 'Dar por saldada' })[0]);
    expect(await screen.findByText('Dar por saldada la diferencia de 11/2026')).toBeInTheDocument();
    const submit = screen.getAllByRole('button', { name: 'Dar por saldada' }).at(-1)!;
    // Sin motivo no se puede.
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('Motivo'), 'Se cobró antes de cargar el contrato');
    await user.click(submit);
    expect(sent).toEqual({ contractId: 'c-1', period: '2026-11', reason: 'Se cobró antes de cargar el contrato' });
    expect(await screen.findByRole('status')).toHaveTextContent('Se dio por saldada la diferencia de 11/2026.');
    expect(screen.queryByText(/11\/2026Espera/)).not.toBeInTheDocument();
    expect(nb(screen.getByRole('region').textContent)).toContain('12/2026Se cobran');
  });

  it('CP-2411 — si la API lo rechaza, el motivo queda en el diálogo', async () => {
    serve([report([WAITING])], () => {
      throw new ApiRequestError(409, 'NOTHING_TO_SETTLE', 'El mes 2026-11 no tiene una diferencia de alquiler pendiente.');
    });
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await user.click(await screen.findByRole('button', { name: 'Dar por saldada' }));
    await user.type(screen.getByLabelText('Motivo'), 'Motivo de prueba');
    await user.click(screen.getAllByRole('button', { name: 'Dar por saldada' }).at(-1)!);
    expect(await screen.findByRole('alert')).toHaveTextContent('El mes 2026-11 no tiene una diferencia de alquiler pendiente.');
    expect(screen.getByLabelText('Motivo')).toHaveValue('Motivo de prueba');
  });

  it('CP-2411 — Liquidaciones ve los meses pero no los da por saldados', async () => {
    auth.role = 'Liquidaciones';
    serve([report([WAITING])]);
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    expect(await screen.findByText(/Espera una liquidación emitida/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dar por saldada' })).not.toBeInTheDocument();
    expect(screen.getByText('Dar por saldada la diferencia de un mes lo hace Admin o Gerente.')).toBeInTheDocument();
  });

  it('CP-2411 — sin correcciones pendientes no muestra nada, y un error se avisa', async () => {
    serve([]);
    const { container, unmount } = renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await vi.waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    unmount();

    apiClient.mockReset();
    apiClient.mockRejectedValue(new ApiRequestError(500, 'INTERNAL_ERROR', 'falló'));
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
