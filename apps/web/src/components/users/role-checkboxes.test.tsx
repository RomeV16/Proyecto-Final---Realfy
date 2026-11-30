// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';
import { RoleCheckboxes } from './role-checkboxes';

function Harness({ initial, onChange }: { initial: string[]; onChange?: (roles: string[]) => void }) {
  const [roles, setRoles] = useState(initial);
  return (
    <RoleCheckboxes
      legend="Roles de Ana"
      value={roles}
      onChange={(next) => {
        setRoles(next);
        onChange?.(next);
      }}
    />
  );
}

describe('RoleCheckboxes (CP-3543)', () => {
  it('CP-3543 — muestra los siete roles con su descripción y marca los elegidos', () => {
    renderEs(<Harness initial={['Ventas']} />);
    const group = screen.getByRole('group', { name: 'Roles de Ana' });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(7);
    expect(screen.getByRole('checkbox', { name: /^Ventas/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Administrador/ })).not.toBeChecked();
    expect(screen.getByText('Tickets y proveedores.')).toBeInTheDocument();
  });

  it('CP-3543 — marcar y desmarcar devuelve la lista en el orden de prioridad', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderEs(<Harness initial={['Ventas']} onChange={onChange} />);
    await user.click(screen.getByRole('checkbox', { name: /^Liquidaciones/ }));
    expect(onChange).toHaveBeenLastCalledWith(['Liquidaciones', 'Ventas']);
    await user.click(screen.getByRole('checkbox', { name: /^Ventas/ }));
    expect(onChange).toHaveBeenLastCalledWith(['Liquidaciones']);
  });

  it('CP-3543 — el resumen dice a qué áreas restringidas entra con la suma de los roles', async () => {
    const user = userEvent.setup();
    renderEs(<Harness initial={['Ventas']} />);
    const summary = screen.getByTestId('roles-summary');
    expect(summary).toHaveTextContent('Además de lo que ve todo el equipo, entra a:');
    expect(summary).not.toHaveTextContent('Usuarios');
    await user.click(screen.getByRole('checkbox', { name: /^Gerente/ }));
    expect(screen.getByTestId('roles-summary')).toHaveTextContent('Usuarios');
  });

  it('CP-3543 — Solo lectura junto a otro rol avisa que no limita; sin roles, lo pide', async () => {
    const user = userEvent.setup();
    renderEs(<Harness initial={['Lectura']} />);
    expect(screen.queryByText(/no limita a los otros roles/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /^Ventas/ }));
    expect(screen.getByText(/no limita a los otros roles/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /^Ventas/ }));
    await user.click(screen.getByRole('checkbox', { name: /^Solo lectura/ }));
    expect(screen.getByText('Elegí al menos un rol')).toBeInTheDocument();
  });
});
