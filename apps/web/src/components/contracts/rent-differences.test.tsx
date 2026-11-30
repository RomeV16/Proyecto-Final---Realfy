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
import { RentDifferences, type RentDifferenceReport, type RentDifferenceReview } from './rent-differences';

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

function serve(initial: RentDifferenceReport[], onSettle?: (body: unknown, path: string) => unknown, review: RentDifferenceReview[] = []) {
  apiClient.mockImplementation(async (path: string, init?: { method?: string; body?: string }) => {
    if (path === '/contracts/c-1/adjustments?pendingTrueUp=true') return initial;
    if (path === '/liquidaciones/rent-differences/review?contractId=c-1') return review;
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
      throw new ApiRequestError(409, 'NOTHING_TO_SETTLE', 'El mes 2026-11 no tiene una diferencia de alquiler pendiente.', { params: { period: '2026-11', reason: 'none' } });
    });
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await user.click(await screen.findByRole('button', { name: 'Dar por saldada' }));
    await user.type(screen.getByLabelText('Motivo'), 'Motivo de prueba');
    await user.click(screen.getAllByRole('button', { name: 'Dar por saldada' }).at(-1)!);
    expect(await screen.findByRole('alert')).toHaveTextContent('El mes de noviembre de 2026 no tiene una diferencia de alquiler pendiente.');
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

  const LEGACY: RentDifferenceReview = {
    period: '2026-12',
    liquidacionId: 'liq-dec',
    emitted: '100000.00',
    provisionalRent: '104550',
    officialRent: '105060',
    generatedThen: '100000.00',
    expectedNow: '105060.00',
    lateAdjustments: [{ id: 'adj-prov', adjustmentDate: '2026-12-01T00:00:00.000Z', newAmount: '104550' }],
    alreadyCollected: [{ kind: 'charge', id: 'pc-1', liquidacionId: null, documentPeriod: null, amount: '4550.00', status: 'Imputado', description: 'diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12' }],
    possible: [],
    collectedBefore: '4550.00',
    suggested: '510.00',
    coveredByOld: false,
  };
  const CLEAN: RentDifferenceReview = { ...LEGACY, period: '2027-01', lateAdjustments: [], alreadyCollected: [], collectedBefore: '0.00', suggested: '510.00', generatedThen: '104550.00' };
  const COVERED = (period: string): RentDifferenceReview => ({
    ...LEGACY,
    period,
    lateAdjustments: [],
    alreadyCollected: [{ kind: 'line', id: `li-${period}`, liquidacionId: 'liq-mar', documentPeriod: '2027-03', amount: '510.00', description: 'Corrección de ajuste provisorio (2026-12 a 2027-02)' }],
    collectedBefore: '510.00',
    suggested: '0.00',
    coveredByOld: true,
  });

  it('CP-2807 — los meses aprobados antes del cambio se listan aparte, con lo probablemente ya cobrado de ese mes y la sugerencia', async () => {
    serve([], undefined, [LEGACY]);
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    expect(await screen.findByText('A revisar a mano: meses aprobados antes del cambio')).toBeInTheDocument();
    const text = nb(screen.getByRole('region').textContent);
    expect(text).toContain('Emitido $ 100.000,00; el sistema generaba $ 100.000,00; hoy correspondería $ 105.060,00.');
    expect(text).toContain('Provisorio $ 104.550,00, definitivo $ 105.060,00.');
    expect(text).toContain('Probablemente ya cobrado: $ 4.550,00 por el cargo «diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12».');
    expect(text).toContain('Diferencia sugerida (no es una deuda): $ 510,00.');
    expect(screen.queryByText('No queda ninguna diferencia pendiente.')).not.toBeInTheDocument();
  });

  it('CP-2815 — con algo del mecanismo anterior en el mes, el diálogo no trae el importe: muestra el cálculo y pide escribirlo', async () => {
    let sent: { body: any; path: string } | undefined;
    serve(
      [],
      (body, path) => {
        sent = { body, path };
        return [];
      },
      [LEGACY],
    );
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/Diferencia sugerida/);
    await user.click(screen.getByRole('button', { name: 'Convertir en un cargo' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText(/Importe/);
    expect(amount).toHaveValue('');
    const breakdown = nb(dialog.textContent);
    expect(breakdown).toContain('Corresponde hoy$ 105.060,00');
    expect(breakdown).toContain('Se emitió$ 100.000,00');
    expect(breakdown).toContain('Probablemente ya cobrado$ 4.550,00');
    expect(breakdown).toContain('Sugerido$ 510,00');
    const submit = within(dialog).getByRole('button', { name: 'Crear el cargo' });
    await user.type(within(dialog).getByLabelText('Motivo'), 'Revisado con la inmobiliaria');
    expect(submit).toBeDisabled();
    await user.type(amount, '510');
    await user.click(submit);
    expect(sent).toEqual({ path: '/liquidaciones/rent-differences/charge', body: { contractId: 'c-1', period: '2026-12', reason: 'Revisado con la inmobiliaria', amount: '510.00' } });
    expect(await screen.findByText('La diferencia de 12/2026 quedó como un cargo al inquilino.')).toBeInTheDocument();
    expect(screen.queryByText(/Diferencia sugerida/)).not.toBeInTheDocument();
  });

  it('CP-2807 — sin nada del mecanismo anterior, el importe viene con la sugerencia y se puede cambiar', async () => {
    let sent: any;
    serve(
      [],
      (body) => {
        sent = body;
        return [];
      },
      [CLEAN],
    );
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/Diferencia sugerida/);
    await user.click(screen.getByRole('button', { name: 'Convertir en un cargo' }));
    const amount = screen.getByLabelText(/Importe/);
    expect(amount).toHaveValue('510');
    const submit = screen.getByRole('button', { name: 'Crear el cargo' });
    await user.type(screen.getByLabelText('Motivo'), 'Revisado');
    await user.clear(amount);
    await user.type(amount, '0');
    expect(submit).toBeDisabled();
    await user.clear(amount);
    await user.type(amount, '400');
    await user.click(submit);
    expect(sent).toEqual({ contractId: 'c-1', period: '2027-01', reason: 'Revisado', amount: '400.00' });
  });

  it('CP-2816 — los meses que lo anterior ya cubrió se agrupan y se saldan en 0 de a varios, con un motivo común', async () => {
    let sent: { body: any; path: string } | undefined;
    serve(
      [],
      (body, path) => {
        sent = { body, path };
        return [];
      },
      [COVERED('2026-12'), COVERED('2027-01'), COVERED('2027-02')],
    );
    const user = userEvent.setup();
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    expect(await screen.findByText('Cubiertos por lo cobrado antes del cambio')).toBeInTheDocument();
    expect(screen.queryByText('A revisar a mano: meses aprobados antes del cambio')).not.toBeInTheDocument();
    expect(nb(screen.getByRole('region').textContent)).toContain('Probablemente ya cobrado: $ 510,00 por el renglón de la liquidación de 03/2027.');
    await user.click(screen.getByRole('checkbox', { name: 'Elegir 01/2027' }));
    await user.click(screen.getByRole('button', { name: 'Saldar en 0 los elegidos (2)' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Motivo'), 'Cobrado en marzo');
    await user.click(within(dialog).getByRole('button', { name: 'Saldar en 0' }));
    expect(sent).toEqual({ path: '/liquidaciones/rent-differences/settle-covered', body: { contractId: 'c-1', periods: ['2026-12', '2027-02'], reason: 'Cobrado en marzo' } });
    expect(await screen.findByText('Se saldaron en 0 2 meses.')).toBeInTheDocument();
  });

  it('CP-2807 — darlo por saldado manda solo el motivo; Liquidaciones lo ve sin acciones; Ventas no pide la lista', async () => {
    let sent: any;
    serve(
      [],
      (body) => {
        sent = body;
        return [];
      },
      [LEGACY],
    );
    const user = userEvent.setup();
    const { unmount } = renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/Diferencia sugerida/);
    await user.click(screen.getByRole('button', { name: 'Dar por saldada' }));
    expect(screen.queryByLabelText(/Importe/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Motivo'), 'Cobrado en marzo');
    await user.click(screen.getAllByRole('button', { name: 'Dar por saldada' }).at(-1)!);
    expect(sent).toEqual({ contractId: 'c-1', period: '2026-12', reason: 'Cobrado en marzo' });
    unmount();

    auth.role = 'Liquidaciones';
    serve([], undefined, [LEGACY]);
    const second = renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/Diferencia sugerida/);
    expect(screen.queryByRole('button', { name: 'Convertir en un cargo' })).not.toBeInTheDocument();
    expect(screen.getByText('Dar por saldada la diferencia de un mes, o convertirla en un cargo, lo hace Admin o Gerente.')).toBeInTheDocument();
    second.unmount();

    auth.role = 'Ventas';
    apiClient.mockReset();
    serve([report([PENDING])], undefined, [LEGACY]);
    renderEs(<RentDifferences contractId="c-1" currency="ARS" />);
    await screen.findByText(/Se cobran/);
    expect(apiClient.mock.calls.map(([path]) => path)).not.toContain('/liquidaciones/rent-differences/review?contractId=c-1');
  });
});
