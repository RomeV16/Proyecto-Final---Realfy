// @vitest-environment jsdom
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { PropertySearch, type PropertyRef } from './property-search';

const labels = { field: 'Propiedad', hint: 'Escribí al menos dos letras', change: 'Cambiar', none: 'Sin resultados', results: 'Encontradas' };

function Host({ initial = null, onPick }: { initial?: PropertyRef | null; onPick?: (p: PropertyRef | null) => void }) {
  const [value, setValue] = useState<PropertyRef | null>(initial);
  return (
    <PropertySearch
      value={value}
      onChange={(p) => {
        setValue(p);
        onPick?.(p);
      }}
      labels={labels}
    />
  );
}

describe('PropertySearch', () => {
  beforeEach(() => apiClient.mockReset());

  it('busca en el servidor desde la segunda letra y fija la propiedad elegida', async () => {
    apiClient.mockResolvedValue({ items: [{ id: 'p1', title: 'Depto luminoso', street: 'Calle Falsa', number: '123' }] });
    const onPick = vi.fn();
    const user = userEvent.setup();
    renderEs(<Host onPick={onPick} />);
    await user.type(screen.getByLabelText('Propiedad'), 'D');
    expect(apiClient).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Propiedad'), 'ep');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/properties?search=Dep&limit=8'));
    await user.click(await screen.findByRole('button', { name: /Calle Falsa 123/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    await user.click(screen.getByRole('button', { name: 'Cambiar' }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it('sin coincidencias lo dice, y si falla la búsqueda no rompe', async () => {
    apiClient.mockResolvedValueOnce({ items: [] });
    const user = userEvent.setup();
    renderEs(<Host />);
    await user.type(screen.getByLabelText('Propiedad'), 'zz');
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
    apiClient.mockRejectedValueOnce(new Error('x'));
    await user.type(screen.getByLabelText('Propiedad'), 'z');
    await waitFor(() => expect(screen.getByText('Sin resultados')).toBeInTheDocument());
  });

  it('con una propiedad ya elegida la muestra y permite cambiarla', () => {
    renderEs(<Host initial={{ id: 'p9', title: 'Casa del lago' }} />);
    expect(screen.getByText('Casa del lago')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cambiar' })).toBeInTheDocument();
  });
});
