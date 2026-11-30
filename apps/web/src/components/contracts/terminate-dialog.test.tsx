// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { ApiRequestError } from '@/lib/api-client';
import { TerminateDialog, type TerminationPreview } from './terminate-dialog';

const preview = (o: Partial<TerminationPreview> = {}): TerminationPreview => ({
  terminationDate: '2026-11-10',
  canTerminate: true,
  problem: null,
  settlements: [],
  deposit: null,
  ...o,
});

function setup(answer: (path: string) => unknown) {
  apiClient.mockImplementation(async (path: string) => answer(path));
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderEs(<TerminateDialog contractId="c1" startDate="2026-10-01T00:00:00.000Z" onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved, user: userEvent.setup() };
}

beforeEach(() => apiClient.mockReset());

describe('TerminateDialog (CP-2984)', () => {
  it('CP-3455 — con el fin real ya decidido y pasado, la fecha propuesta es ese fin, no hoy', async () => {
    apiClient.mockImplementation(async () => preview({}));
    renderEs(<TerminateDialog contractId="c1" startDate="2026-10-01T00:00:00.000Z" actualEndDate="2026-10-31T00:00:00.000Z" onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(((await screen.findByLabelText(/Fecha efectiva/)) as HTMLInputElement).value).toBe('2026-10-31');
  });

  it('el mes ya emitido se informa con su enlace y el depósito por devolver se recuerda', async () => {
    setup(() =>
      preview({
        settlements: [{ id: 'l11', period: '2026-11-01', status: 'Enviada', total: '90000', outcome: 'issued' }],
        deposit: { id: 'd1', amount: '90000', currency: 'ARS', status: 'Cobrado' },
      }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/ya emitida \(Enviada\) por el mes completo; no se toca/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Ver liquidación' })).toHaveAttribute('href', '/es/liquidaciones/l11');
    expect(dialog.getByText(/depósito de .* sin devolver/)).toBeInTheDocument();
  });

  it('una fecha anterior al último período emitido dice el mínimo y no deja confirmar', async () => {
    setup(() =>
      preview({
        canTerminate: false,
        problem: { error: 'TERMINATION_TOO_EARLY', minimum: '2026-11-01' },
        settlements: [{ id: 'l11', period: '2026-11-01', status: 'Enviada', total: '90000', outcome: 'beforeMinimum' }],
      }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/anterior al comienzo del último período emitido \(01\/11\/2026\)/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Rescindir' })).toBeDisabled();
  });

  it('sin liquidaciones desde ese mes lo dice; si la vista previa falla lo avisa sin romper el diálogo', async () => {
    let fail = false;
    const { user } = setup((path) => {
      const isPreview = String(path ?? '').includes('/terminate/preview');
      if (fail && isPreview) throw new ApiRequestError(409, 'CONTRACT_NOT_ACTIVE', 'no');
      return isPreview ? preview() : {};
    });
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/no cambia ninguna/)).toBeInTheDocument();
    fail = true;
    const date = dialog.getByLabelText(/Fecha efectiva/);
    await user.clear(date);
    await user.type(date, '2026-11-05');
    await waitFor(() => expect(dialog.getByText('Solo se puede hacer con un contrato activo o vencido.')).toBeInTheDocument());
  });

  it('una fecha futura no se acepta y no pide la vista previa', async () => {
    const { user } = setup(() => preview());
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/no cambia ninguna/);
    apiClient.mockClear();
    const date = dialog.getByLabelText(/Fecha efectiva/);
    await user.clear(date);
    await user.type(date, '2999-01-01');
    expect(await dialog.findByText('Elegí una fecha que no sea futura.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Rescindir' })).toBeDisabled();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('cancelar cierra sin rescindir', async () => {
    const { user, onClose } = setup(() => preview());
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
    expect(apiClient.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method === 'POST')).toBe(false);
  });

  it('CP-3009 — después de rescindir sin las llaves y con un mes que no se pudo recalcular, lo dice y no cierra solo', async () => {
    apiClient.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { termination: { keptPeriods: ['2026-11'], settledMonth: null, deposit: null, postTermination: null, pendingHandover: true } };
      return String(path).includes('/terminate/preview') ? preview() : {};
    });
    const onClose = vi.fn();
    renderEs(<TerminateDialog contractId="c1" startDate="2026-10-01T00:00:00.000Z" onClose={onClose} onSaved={vi.fn()} />);
    const user = userEvent.setup();
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/no cambia ninguna/);
    await user.type(dialog.getByLabelText(/Motivo/), 'Mutuo acuerdo');
    await user.click(dialog.getByRole('radio', { name: 'Todavía no' }));
    await user.click(dialog.getByRole('button', { name: 'Rescindir' }));
    expect(await screen.findByText(/sigue ocupada por este contrato hasta «Registrar entrega»/)).toBeInTheDocument();
    expect(screen.getByText(/No se recalculó: .*2026/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalled();
  });
});
