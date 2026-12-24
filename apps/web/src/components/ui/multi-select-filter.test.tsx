// @vitest-environment jsdom
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';
import { MultiSelectFilter, exclusiveOption, joinMulti, parseMulti } from './multi-select-filter';

const OPTIONS = [
  { value: 'A', label: 'Alfa' },
  { value: 'B', label: 'Beta' },
  { value: 'C', label: 'Gamma' },
];

function Harness({ initial = [], onChange }: { initial?: string[]; onChange?: (v: string[]) => void }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <MultiSelectFilter
      label="Estado"
      options={OPTIONS}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('MultiSelectFilter', () => {
  it('parseMulti y joinMulti convierten entre texto separado por comas y lista', () => {
    expect(parseMulti('')).toEqual([]);
    expect(parseMulti('A,B')).toEqual(['A', 'B']);
    expect(joinMulti(['A', 'B'])).toBe('A,B');
  });

  it('CP-1496 — permite elegir varias opciones, las marca y cuenta', async () => {
    const onChange = vi.fn();
    renderEs(<Harness onChange={onChange} />);
    const user = userEvent.setup();
    expect(screen.getByRole('group', { name: 'Estado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alfa' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Gamma' }));
    await user.click(screen.getByRole('button', { name: 'Alfa' }));
    expect(onChange).toHaveBeenLastCalledWith(['A', 'C']);
    expect(screen.getByRole('button', { name: 'Alfa' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('2 elegidas')).toBeInTheDocument();
  });

  it('una opción elegida se quita al volver a pulsarla', async () => {
    const onChange = vi.fn();
    renderEs(<Harness initial={['B']} onChange={onChange} />);
    expect(screen.getByText('1 elegida')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.queryByText(/elegida/)).not.toBeInTheDocument();
  });

  it('CP-1509 — el botón de limpiar solo aparece con elegidos, tiene nombre accesible y vacía la selección', async () => {
    const onChange = vi.fn();
    renderEs(<Harness initial={['A', 'B']} onChange={onChange} />);
    const clear = screen.getByRole('button', { name: 'Limpiar selección de Estado' });
    await userEvent.setup().click(clear);
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.queryByRole('button', { name: /Limpiar selección/ })).not.toBeInTheDocument();
    // El botón desapareció: el foco queda en la primera opción, no en el body.
    expect(screen.getByRole('button', { name: 'Alfa' })).toHaveFocus();
  });

  it('se maneja con el teclado: Tab llega a la opción y Espacio la activa', async () => {
    const onChange = vi.fn();
    renderEs(<Harness onChange={onChange} />);
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Alfa' })).toHaveFocus();
    await user.keyboard(' ');
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['A', 'B']);
  });

  it('CP-4929 — deshabilitado no deja cambiar ni limpiar la selección', async () => {
    const onChange = vi.fn();
    renderEs(<MultiSelectFilter label="Estado" options={OPTIONS} value={['A']} onChange={onChange} disabled />);
    expect(screen.getByRole('button', { name: 'Alfa' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Limpiar/ })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('CP-4929 — el atajo reemplaza a las opciones y elegir otra lo quita', () => {
    expect(exclusiveOption([], ['A'], 'T')).toEqual(['A']);
    expect(exclusiveOption(['A', 'B'], ['T', 'A', 'B'], 'T')).toEqual(['T']);
    expect(exclusiveOption(['T'], ['T', 'A'], 'T')).toEqual(['A']);
    expect(exclusiveOption(['T'], [], 'T')).toEqual([]);
  });
});
