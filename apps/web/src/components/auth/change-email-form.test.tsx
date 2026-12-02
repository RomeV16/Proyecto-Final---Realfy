// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { ChangeEmailForm } from './change-email-form';

describe('ChangeEmailForm', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/^Correo nuevo/), 'nuevo@example.test');
    await user.type(screen.getByLabelText(/^Tu contraseña actual/), 'Actual12345');
  }

  it('valida los dos campos antes de enviar', async () => {
    const user = userEvent.setup();
    renderEs(<ChangeEmailForm />);
    await user.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    expect(screen.getAllByText(/obligatorio|correo/i).length).toBeGreaterThan(0);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('pide el cambio, avisa a qué correo fue el enlace y limpia los campos', async () => {
    apiClient.mockResolvedValue({ newEmail: 'nuevo@example.test', expiresAt: 'x', emailQueued: true });
    const user = userEvent.setup();
    renderEs(<ChangeEmailForm />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Te mandamos un enlace a nuevo@example.test; hasta confirmarlo seguís entrando con el actual.',
    );
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/users/me/email-change');
    expect(JSON.parse(init.body)).toEqual({ newEmail: 'nuevo@example.test', currentPassword: 'Actual12345' });
    expect(screen.getByLabelText(/^Tu contraseña actual/)).toHaveValue('');
  });

  it('muestra el error de la API y oculta el aviso al volver a escribir', async () => {
    const user = userEvent.setup();
    renderEs(<ChangeEmailForm />);
    await fill(user);
    apiClient.mockRejectedValueOnce(new ApiRequestError(400, 'EMAIL_UNCHANGED', 'x'));
    await user.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El correo nuevo es igual al actual.');

    apiClient.mockResolvedValueOnce({ newEmail: 'nuevo@example.test' });
    await user.click(screen.getByRole('button', { name: 'Cambiar correo' }));
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Correo nuevo/), 'x');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('cancela un cambio pendiente y avisa si no había', async () => {
    apiClient.mockResolvedValueOnce({ revoked: 1 });
    const user = userEvent.setup();
    renderEs(<ChangeEmailForm />);
    await user.click(screen.getByRole('button', { name: 'Cancelar un cambio pendiente' }));
    expect(await screen.findByRole('status')).toHaveTextContent('el cambio de correo pendiente quedó cancelado');
    expect(apiClient.mock.calls[0][0]).toBe('/users/me/email-change/revoke');
    apiClient.mockResolvedValueOnce({ revoked: 0 });
    await user.click(screen.getByRole('button', { name: 'Cancelar un cambio pendiente' }));
    expect(await screen.findByText('No había ningún cambio de correo pendiente.')).toBeInTheDocument();
    apiClient.mockRejectedValueOnce(new ApiRequestError(500, 'X', 'x'));
    await user.click(screen.getByRole('button', { name: 'Cancelar un cambio pendiente' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
