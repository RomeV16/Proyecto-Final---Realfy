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

const nb = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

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

const PENDING = { period: '2026-12', status: 'pending' as const, delta: '459.00', expected: '94554.00', base: '94095.00', charged: '0.00' };
const WAITING = { period: '2026-11', status: 'waiting' as const, delta: '0.00', expected: '94554.00', base: null, charged: '0.00' };
const CREDIT = { period: '2027-01', status: 'pending' as const, delta: '-300.00', expected: '94554.00', base: '94854.00', charged: '0.00' };

function serve(initial: RentDifferenceReport[], onSettle?: (body: unknown, path: string) => unknown) {
  apiClient.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === '/contracts/c-1/adjustments?pendingTrueUp=true') return initial;
    if (String(path).startsWith('/liquidaciones/rent-differences/') && init?.method === 'POST') return onSettle?.(JSON.parse(init.body ?? '{}'), path);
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
    expect(screen.getByText('Dar por saldada la diferencia de un mes, o convertirla en un cargo, lo hace Admin o Gerente.')).toBeInTheDocument();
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

  it('CP-2738 — muestra los meses saldados con quién y por qué, los anulados con lo ya cobrado, y Admin deshace un saldo con motivo', async () => {
    auth.role = 'Admin';
    const SETTLED = {
      period: '2026-10',
      status: 'settled' as const,
      delta: '0.00',
      expected: '94554.00',
      base: '94095.00',
      charged: '0.00',
      settlement: { reason: 'Se cobró antes del sistema', settledAt: '2026-11-29T15:00:00.000Z', settledBy: { id: 'u2', name: 'Gina Gerente' } },
    };
    const ANNULLED = { period: '2026-09', status: 'annulled' as const, delta: '0.00', expected: '94554.00', base: null, charged: '459.00' };
    let path = '';
    serve([report([ANNULLED, SETTLED])], (_body, p) => {
      path = p;
      return [report([{ ...SETTLED, status: 'pending', delta: '459.00', settlement: null }])];
    });
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    const section = await screen.findByRole('region', { name: 'Correcciones de ajustes provisorios' });
    const text = nb(section.textContent);
    expect(text).toContain('09/2026Su liquidación se anuló: ya se cobraron $ 459,00 por este mes en otra liquidación.');
    expect(text).toMatch(/10\/2026Saldada por Gina Gerente el .*2026: «Se cobró antes del sistema»/);
    await user.click(within(section).getByRole('button', { name: 'Deshacer el saldo' }));
    await user.type(screen.getByLabelText('Motivo'), 'Se cargó por error');
    await user.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Se deshizo el saldo de 10/2026.');
    expect(path).toBe('/liquidaciones/rent-differences/unsettle');
  });

  it('CP-2739 — sin próxima liquidación avisa y ofrece convertir la diferencia en un cargo; Gerente no deshace saldos', async () => {
    const sent: unknown[] = [];
    serve([{ ...report([PENDING]), nextBillable: false }], (body, p) => {
      sent.push([p, body]);
      return [];
    });
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" pendingOnly />);
    const section = await screen.findByRole('region', { name: 'Diferencias de alquiler pendientes' });
    expect(within(section).getByRole('alert')).toHaveTextContent('El contrato ya no tiene una próxima liquidación');
    await user.click(within(section).getByRole('button', { name: 'Convertir en un cargo' }));
    await user.type(screen.getByLabelText('Motivo'), 'Se cobra al egreso');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo' }));
    expect(await screen.findByRole('status')).toHaveTextContent('La diferencia de 12/2026 quedó como un cargo al inquilino.');
    expect(sent).toEqual([['/liquidaciones/rent-differences/charge', { contractId: 'c-1', period: '2026-12', reason: 'Se cobra al egreso' }]]);
    expect(screen.queryByRole('button', { name: 'Deshacer el saldo' })).not.toBeInTheDocument();
  });

  it('CP-2739 — en el cierre no muestra nada si no hay nada pendiente', async () => {
    serve([report([WAITING])]);
    const { container } = renderEs(<RentDifferences contractId="c-1" currency="ARS" pendingOnly />);
    await vi.waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('CP-2752 — un mes con un saldo deshecho muestra quién lo deshizo, cuándo y por qué', async () => {
    serve([
      report([
        {
          ...PENDING,
          history: [
            { reason: 'Acordado', settledBy: { id: 'u2', name: 'Gina Gerente' }, revokedAt: '2026-11-29T18:00:00.000Z', revokedBy: { id: 'u1', name: 'Ada Admin' }, revokeReason: 'Se cargó por error' },
          ],
        },
      ]),
    ]);
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    expect(await screen.findByText(/Ada Admin deshizo el .* el saldo de Gina Gerente \(«Acordado»\): «Se cargó por error»\./)).toBeInTheDocument();
  });
});
