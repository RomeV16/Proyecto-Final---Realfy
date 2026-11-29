// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { PropertyPicker, propertyLabel, type PickerProperty } from './property-picker';

const casa: PickerProperty = { id: 'p1', title: 'Casa Prueba', street: 'Calle Ficticia', city: 'Ciudad Demo' };

function Harness({ excludeIds, initial = null }: { excludeIds?: string[]; initial?: PickerProperty | null }) {
  const [value, setValue] = useState<PickerProperty | null>(initial);
  return <PropertyPicker label="Propiedad" value={value} onChange={setValue} excludeIds={excludeIds} required />;
}

describe('PropertyPicker', () => {
  beforeEach(() => apiClient.mockReset());

  it('no busca con menos de dos letras', async () => {
    renderEs(<Harness />);
    await userEvent.type(screen.getByLabelText(/Propiedad/), 'c');
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-1544 busca en el servidor, fija la elegida y permite cambiarla', async () => {
    apiClient.mockResolvedValue({ items: [casa] });
    renderEs(<Harness />);
    await userEvent.type(screen.getByLabelText(/Propiedad/), 'cas');
    const option = await screen.findByRole('button', { name: /Casa Prueba/ });
    expect(apiClient).toHaveBeenLastCalledWith('/properties?search=cas&limit=8');
    await userEvent.click(option);
    expect(screen.getByText('Casa Prueba — Calle Ficticia, Ciudad Demo')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar la propiedad Casa Prueba' }));
    expect(screen.getByLabelText(/Propiedad/)).toBeInTheDocument();
  });

  it('avisa cuando no hay resultados y descarta los excluidos', async () => {
    apiClient.mockResolvedValue({ items: [casa] });
    renderEs(<Harness excludeIds={['p1']} />);
    await userEvent.type(screen.getByLabelText(/Propiedad/), 'cas');
    expect(await screen.findByText('No hay propiedades que coincidan.')).toBeInTheDocument();
  });

  it('avisa cuando la búsqueda falla', async () => {
    apiClient.mockImplementation((path?: string) =>
      path?.startsWith('/properties?') ? Promise.reject(new Error('boom')) : Promise.resolve({}),
    );
    renderEs(<Harness />);
    await userEvent.type(screen.getByLabelText(/Propiedad/), 'cas');
    expect(await screen.findByText(/No se pudo buscar propiedades/)).toBeInTheDocument();
  });

  it('descarta la respuesta vieja si llegó otra búsqueda después', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    apiClient
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({ items: [{ id: 'p2', title: 'Depto Nuevo' }] });
    renderEs(<Harness />);
    const input = screen.getByLabelText(/Propiedad/);
    await userEvent.type(input, 'ca');
    await userEvent.type(input, 's');
    await screen.findByRole('button', { name: /Depto Nuevo/ });
    resolveFirst({ items: [casa] });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Casa Prueba/ })).toBeNull());
  });

  it('no deja cambiar el valor si está deshabilitado y arma la etiqueta con título solo', () => {
    expect(propertyLabel({ id: 'x', title: 'Solo' })).toBe('Solo');
    renderEs(<PropertyPicker label="Propiedad" value={casa} onChange={() => {}} disabled />);
    expect(screen.queryByRole('button', { name: /Cambiar/ })).toBeNull();
  });
});
