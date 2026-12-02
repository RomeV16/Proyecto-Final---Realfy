// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';
import { DuplicateNotice, type PersonMatch } from './duplicate-notice';

const ana: PersonMatch = { personId: 'p-1', displayName: 'Ana Familia', field: 'email', roles: ['Inquilino'], deleted: false };

describe('DuplicateNotice (CP-3649)', () => {
  it('CP-3649 — sin coincidencias no muestra nada', () => {
    const { container } = renderEs(<DuplicateNotice blocking={[]} warnings={[]} acknowledged={false} onAcknowledge={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('CP-3649 — lo que bloquea dice con quién choca y lleva a su ficha; si está eliminada, a restaurarla; si no se puede saber quién es, a quién pedírselo', () => {
    const { unmount } = renderEs(
      <DuplicateNotice
        blocking={[{ personId: 'p-2', displayName: 'Beto Uno', field: 'dni', roles: [], deleted: false }]}
        warnings={[]}
        acknowledged={false}
        onAcknowledge={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Ya hay una persona con ese DNI: Beto Uno.');
    expect(screen.getByRole('link', { name: 'Ver ficha' })).toHaveAttribute('href', '/es/persons/p-2');
    unmount();

    const { unmount: unmount2 } = renderEs(
      <DuplicateNotice
        blocking={[{ personId: 'p-3', displayName: 'Ida Vieja', field: 'cuit', roles: [], deleted: true }]}
        warnings={[]}
        acknowledged={false}
        onAcknowledge={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Ya hay una persona eliminada con ese CUIT / CUIL: Ida Vieja.');
    expect(screen.getByRole('link', { name: 'Ver ficha para restaurarla' })).toHaveAttribute('href', '/es/persons/p-3');
    unmount2();

    renderEs(
      <DuplicateNotice
        blocking={[{ personId: null, displayName: null, field: 'dni', roles: [], deleted: false }]}
        warnings={[]}
        acknowledged={false}
        onAcknowledge={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Ya hay otra persona con ese DNI. Pedile a un Admin o a un Gerente que la busque.');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('CP-3649 — lo que advierte lista a cada persona con el dato que coincide y sus roles, y pide confirmar que es otra', async () => {
    const onAcknowledge = vi.fn();
    const onUse = vi.fn();
    const user = userEvent.setup();
    renderEs(
      <DuplicateNotice
        blocking={[]}
        warnings={[ana, { ...ana, personId: 'p-4', displayName: 'Ceci Familia', field: 'phone', roles: [] }]}
        acknowledged={false}
        onAcknowledge={onAcknowledge}
        onUse={onUse}
      />,
    );
    expect(screen.getByText('Ana Familia')).toBeInTheDocument();
    expect(screen.getByText(/mismo correo · Inquilino/)).toBeInTheDocument();
    expect(screen.getByText(/mismo teléfono/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Usar esta persona' })[0]);
    expect(onUse).toHaveBeenCalledWith('p-1');
    await user.click(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' }));
    expect(onAcknowledge).toHaveBeenCalledWith(true);
  });

  it('CP-4374 — con onUse, lo que bloquea (si no está eliminada) también ofrece «Usar esta persona»; con newTab los enlaces abren aparte', async () => {
    const onUse = vi.fn();
    renderEs(
      <DuplicateNotice
        blocking={[
          { personId: 'p-2', displayName: 'Beto Uno', field: 'dni', roles: [], deleted: false },
          { personId: 'p-3', displayName: 'Cora Baja', field: 'cuit', roles: [], deleted: true },
        ]}
        warnings={[ana]}
        acknowledged={false}
        onAcknowledge={vi.fn()}
        onUse={onUse}
        newTab
      />,
    );
    const uses = screen.getAllByRole('button', { name: 'Usar esta persona' });
    expect(uses).toHaveLength(2);
    await userEvent.setup().click(uses[0]);
    expect(onUse).toHaveBeenCalledWith('p-2');
    for (const link of screen.getAllByRole('link')) expect(link).toHaveAttribute('target', '_blank');
  });
});
