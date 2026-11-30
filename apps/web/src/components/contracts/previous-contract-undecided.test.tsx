// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { auth } = vi.hoisted(() => ({ auth: { role: 'Admin' } }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('@/lib/today', () => ({ today: () => '2026-11-30' }));

import { ApiRequestError } from '@/lib/api-client';
import { PreviousContractUndecided, previousUndecidedOf } from './previous-contract-undecided';

const PREVIOUS = { id: 'prev-1', startDate: '2025-09-01', endDate: '2026-08-31', tenants: ['Ana Prueba'] };
const INFO = { kind: 'undecided' as const, previous: PREVIOUS, suggested: '2026-08-31' };

beforeEach(() => {
  auth.role = 'Admin';
});

describe('previousUndecidedOf', () => {
  it('lee los 409 PREVIOUS_CONTRACT_UNDECIDED y PREVIOUS_CONTRACT_OPEN, y nada más', () => {
    expect(previousUndecidedOf(new ApiRequestError(409, 'PREVIOUS_CONTRACT_UNDECIDED', 'x', { previous: PREVIOUS, suggestedDeliveredOn: '2026-08-31' }))).toEqual(INFO);
    expect(previousUndecidedOf(new ApiRequestError(409, 'PREVIOUS_CONTRACT_OPEN', 'x', { previous: PREVIOUS, suggestedEndsOn: '2026-08-31' }))).toEqual({ ...INFO, kind: 'open' });
    expect(previousUndecidedOf(new ApiRequestError(409, 'PREVIOUS_CONTRACT_UNDECIDED', 'x', {}))).toBeNull();
    expect(previousUndecidedOf(new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'x', { previous: PREVIOUS, suggestedDeliveredOn: '2026-08-31' }))).toBeNull();
    expect(previousUndecidedOf(new Error('x'))).toBeNull();
  });
});

describe('PreviousContractUndecided (CP-3337)', () => {
  it('avisa con el inquilino y el vencimiento, precarga la fecha sugerida y solo con la casilla confirma la entrega', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderEs(<PreviousContractUndecided info={INFO} startDate="2026-11-15" actionLabel="Registrar la entrega y activar" onConfirm={onConfirm} />);
    expect(screen.getByRole('alert')).toHaveTextContent('inquilino Ana Prueba, vencido el 31/08/2026');
    const date = screen.getByLabelText(/Fecha de entrega del contrato anterior/) as HTMLInputElement;
    expect(date.value).toBe('2026-08-31');
    const button = screen.getByRole('button', { name: 'Registrar la entrega y activar' });
    expect(button).toBeDisabled();

    fireEvent.change(date, { target: { value: '2026-11-10' } });
    await user.click(screen.getByRole('checkbox'));
    await user.click(button);
    expect(onConfirm).toHaveBeenCalledWith({ contractId: 'prev-1', deliveredOn: '2026-11-10' });
  });

  it('una fecha que no es anterior al inicio del contrato nuevo no se manda', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderEs(<PreviousContractUndecided info={INFO} startDate="2026-11-15" actionLabel="Registrar" onConfirm={onConfirm} />);
    fireEvent.change(screen.getByLabelText(/Fecha de entrega del contrato anterior/), { target: { value: '2026-11-15' } });
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Registrar' }));
    expect(screen.getByText('Tiene que ser anterior al inicio de este contrato.')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('CP-3345 — con un activo sin fin real dice que termina en la fecha sugerida, deja elegir una futura y manda `endsOn`', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderEs(
      <PreviousContractUndecided info={{ kind: 'open', previous: { ...PREVIOUS, endDate: '2026-12-31' }, suggested: '2026-12-31' }} startDate="2027-01-01" actionLabel="Registrar" onConfirm={onConfirm} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('termina el 31/12/2026 y no tiene decidido su final');
    const date = screen.getByLabelText(/Fin del contrato vigente/) as HTMLInputElement;
    expect(date.value).toBe('2026-12-31');
    await user.click(screen.getByRole('checkbox', { name: /el contrato vigente termina en esa fecha/ }));
    await user.click(screen.getByRole('button', { name: 'Registrar' }));
    expect(onConfirm).toHaveBeenCalledWith({ contractId: 'prev-1', endsOn: '2026-12-31' });
  });

  it('a quien no puede registrar una entrega le dice a quién pedírselo', () => {
    auth.role = 'Ventas';
    renderEs(<PreviousContractUndecided info={INFO} startDate="2026-11-15" actionLabel="Registrar" onConfirm={vi.fn()} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/Pedile a Admin o Gerente/)).toBeInTheDocument();
  });
});
