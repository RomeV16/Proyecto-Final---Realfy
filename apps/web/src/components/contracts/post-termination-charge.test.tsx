// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { PostTerminationCharge } from './post-termination-charge';

const OCCUPANCY = { from: '2026-11-11', to: '2026-11-25', days: 15, suggestedAmount: '45000.00', currency: 'ARS' };

beforeEach(() => {
  apiClient.mockReset();
  auth.role = 'Admin';
});

describe('PostTerminationCharge (CP-3009)', () => {
  it('informa los días y el sugerido; el cargo pide motivo, deja cambiar el importe y lo crea', async () => {
    apiClient.mockResolvedValue({ charge: { id: 'pc-1' }, collectedBy: 'move-out' });
    const user = userEvent.setup();
    renderEs(<PostTerminationCharge contractId="c1" occupancy={OCCUPANCY} />);
    expect(screen.getByText(/15 días después de la fecha de la rescisión/)).toBeInTheDocument();
    const amount = screen.getByLabelText(/Importe del cargo/) as HTMLInputElement;
    // El sugerido se precarga como se escribe en español (sin ceros decimales de más).
    expect(amount.value).toBe('45000');

    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(screen.getByText('Escribí el motivo del cargo.')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();

    await user.clear(amount);
    await user.type(amount, '40.000,5');
    await user.type(screen.getByLabelText(/Motivo/), 'Ocupó hasta el 25');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(await screen.findByText(/lo toma el egreso/)).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/contracts/c1/post-termination-charge', {
      method: 'POST',
      body: JSON.stringify({ amount: '40000.50', reason: 'Ocupó hasta el 25' }),
    });
  });

  it('un importe inválido no se manda; con el egreso confirmado muestra qué hacer', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(409, 'POST_TERMINATION_MOVE_OUT_CONFIRMED', 'confirmed'));
    const user = userEvent.setup();
    renderEs(<PostTerminationCharge contractId="c1" occupancy={OCCUPANCY} />);
    const amount = screen.getByLabelText(/Importe del cargo/);
    await user.clear(amount);
    await user.type(amount, '0');
    await user.type(screen.getByLabelText(/Motivo/), 'Ocupó hasta el 25');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(screen.getByText('El valor debe ser positivo')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
    await user.clear(amount);
    await user.type(amount, '45000');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(await screen.findByText(/cobralo por fuera y registrá el cobro/)).toBeInTheDocument();
  });

  it('CP-3016: lee el importe con el idioma activo: «45.000» se envía 45000.00 y «65.5» se rechaza sin enviar', async () => {
    apiClient.mockResolvedValue({ charge: { id: 'pc-1' }, collectedBy: 'move-out' });
    const user = userEvent.setup();
    renderEs(<PostTerminationCharge contractId="c1" occupancy={OCCUPANCY} />);
    const amount = screen.getByLabelText(/Importe del cargo/);
    await user.type(screen.getByLabelText(/Motivo/), 'Ocupó hasta el 25');

    await user.clear(amount);
    await user.type(amount, '65.5');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(screen.getByText(/«65.5» es ambiguo/)).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();

    await user.clear(amount);
    await user.type(amount, '45.000');
    await user.click(screen.getByRole('button', { name: 'Crear el cargo al inquilino' }));
    expect(await screen.findByText(/lo toma el egreso/)).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledTimes(1);
    expect(apiClient).toHaveBeenCalledWith('/contracts/c1/post-termination-charge', {
      method: 'POST',
      body: JSON.stringify({ amount: '45000.00', reason: 'Ocupó hasta el 25' }),
    });
  });

  it('sin permiso de gerencia solo informa', () => {
    auth.role = 'Ventas';
    renderEs(<PostTerminationCharge contractId="c1" occupancy={OCCUPANCY} />);
    expect(screen.queryByRole('button', { name: 'Crear el cargo al inquilino' })).not.toBeInTheDocument();
    expect(screen.getByText(/lo crea Admin o Gerente/)).toBeInTheDocument();
  });
});
