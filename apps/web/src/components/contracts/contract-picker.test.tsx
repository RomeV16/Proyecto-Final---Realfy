// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ContractPicker, contractLabel, type PickerContract } from './contract-picker';

const ROW = {
  id: 'c-1',
  startDate: '2026-01-01T00:00:00.000Z',
  property: { id: 'p-1', title: 'Unidad 150' },
  persons: [
    { role: 'Propietario', person: { firstName: 'Ana', lastName: 'Locadora' } },
    { role: 'Inquilino', person: { firstName: 'Ines', lastName: 'Inquilina' } },
  ],
};

function Harness({ status, onPick }: { status?: string; onPick?: (c: PickerContract | null) => void }) {
  const [value, setValue] = useState<PickerContract | null>(null);
  return (
    <ContractPicker
      label="Contrato"
      value={value}
      status={status}
      onChange={(c) => {
        setValue(c);
        onPick?.(c);
      }}
    />
  );
}

describe('ContractPicker (DEF-259, CP-1847)', () => {
  beforeEach(() => apiClient.mockReset());

  it('arma el nombre con la propiedad, el inquilino y el mes de inicio', () => {
    expect(contractLabel(ROW)).toBe('Unidad 150 · Ines Inquilina · 2026-01');
    expect(contractLabel({ id: 'c-2' })).toBe('c-2');
  });

  it('busca en el servidor sin tope de 100: el contrato 150 se encuentra y queda elegido', async () => {
    apiClient.mockResolvedValue({ items: [ROW] });
    const onPick = vi.fn();
    renderEs(<Harness onPick={onPick} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Contrato/), 'In');
    const option = await screen.findByRole('button', { name: 'Unidad 150 · Ines Inquilina · 2026-01' });
    expect(apiClient).toHaveBeenLastCalledWith('/contracts?search=In&limit=8&status=Activo');
    await user.click(option);
    expect(onPick).toHaveBeenCalledWith({ id: 'c-1', label: 'Unidad 150 · Ines Inquilina · 2026-01', propertyId: 'p-1' });
    await user.click(screen.getByRole('button', { name: 'Cambiar el contrato Unidad 150 · Ines Inquilina · 2026-01' }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it('sin estado busca en todos los contratos; avisa si no hay resultados o si la búsqueda falla', async () => {
    apiClient.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(new Error('red'));
    renderEs(<Harness status="" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Contrato/), 'zz');
    expect(await screen.findByText('No hay contratos que coincidan.')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith('/contracts?search=zz&limit=8');
    await user.type(screen.getByLabelText(/Contrato/), 'z');
    expect(await screen.findByText('No se pudo buscar contratos. Volvé a intentar.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Contrato/));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
