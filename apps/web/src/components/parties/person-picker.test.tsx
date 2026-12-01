// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { PersonPicker } from './person-picker';

describe('PersonPicker', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  it('CP-2142 — con un rol, la búsqueda del servidor solo ofrece personas con ese rol', async () => {
    apiClient.mockResolvedValue({ items: [{ id: 'pe-9', firstName: 'Marta', lastName: 'Ficticia' }] });
    const onChange = vi.fn();
    renderEs(<PersonPicker label="Titular" value={null} onChange={onChange} role="Propietario" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Titular'), 'Mar');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/persons?search=Mar&limit=8&role=Propietario'));
    await user.click(await screen.findByRole('button', { name: /Marta Ficticia/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'pe-9' }));
  });

  it('sin rol no filtra por rol', async () => {
    apiClient.mockResolvedValue({ items: [] });
    renderEs(<PersonPicker label="Persona" value={null} onChange={vi.fn()} />);
    await userEvent.setup().type(screen.getByLabelText('Persona'), 'Ana');
    await waitFor(() => expect(apiClient).toHaveBeenLastCalledWith('/persons?search=Ana&limit=8'));
    expect(await screen.findByText('No hay personas con ese dato')).toBeInTheDocument();
  });

  it('CP-2142 — si la búsqueda falla lo dice, en lugar de mostrar "no hay personas"', async () => {
    apiClient.mockRejectedValue(new Error('red'));
    renderEs(<PersonPicker label="Persona" value={null} onChange={vi.fn()} />);
    await userEvent.setup().type(screen.getByLabelText('Persona'), 'Ana');
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo buscar personas. Intentá de nuevo.');
    expect(screen.queryByText('No hay personas con ese dato')).not.toBeInTheDocument();
  });

  describe('alta rápida (CP-4370)', () => {
    it('CP-4370 — con onCreateNew ofrece «+ Nueva persona» con lo escrito, junto a los resultados y cuando no hay ninguno', async () => {
      apiClient.mockResolvedValue({ items: [{ id: 'pe-9', firstName: 'Marta', lastName: 'Ficticia' }] });
      const onCreateNew = vi.fn();
      renderEs(<PersonPicker label="Persona" value={null} onChange={vi.fn()} onCreateNew={onCreateNew} />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText('Persona'), 'Mar');
      await screen.findByRole('button', { name: /Marta Ficticia/ });
      await user.click(screen.getByRole('button', { name: '+ Nueva persona «Mar»' }));
      expect(onCreateNew).toHaveBeenCalledWith('Mar');

      apiClient.mockResolvedValue({ items: [] });
      await user.type(screen.getByLabelText('Persona'), 'ta');
      expect(await screen.findByText('No hay personas con ese dato')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '+ Nueva persona «Marta»' })).toBeInTheDocument();
    });

    it('CP-4370 — no la ofrece sin la prop ni antes de buscar', async () => {
      apiClient.mockResolvedValue({ items: [] });
      const view = renderEs(<PersonPicker label="Persona" value={null} onChange={vi.fn()} onCreateNew={vi.fn()} />);
      expect(screen.queryByRole('button', { name: /Nueva persona/ })).not.toBeInTheDocument();
      await userEvent.setup().type(screen.getByLabelText('Persona'), 'A');
      expect(screen.queryByRole('button', { name: /Nueva persona/ })).not.toBeInTheDocument();
      view.unmount();
      renderEs(<PersonPicker label="Persona" value={null} onChange={vi.fn()} />);
      await userEvent.setup().type(screen.getByLabelText('Persona'), 'Ana');
      await screen.findByText('No hay personas con ese dato');
      expect(screen.queryByRole('button', { name: /Nueva persona/ })).not.toBeInTheDocument();
    });
  });
});
