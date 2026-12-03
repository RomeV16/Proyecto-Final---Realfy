// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { push, apiClient } = vi.hoisted(() => ({ push: vi.fn(), apiClient: vi.fn() }));

vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ push }),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient,
}));

import RegisterPage from './page';

const ana = { id: 'u1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Prueba', role: 'Admin', tenantId: 't1', locale: 'es' };

async function register() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Nombre'), 'Ana');
  await user.type(screen.getByLabelText('Apellido'), 'Prueba');
  await user.type(screen.getByLabelText('Correo electrónico'), 'ana@example.test');
  await user.type(screen.getByLabelText('Contraseña'), 'secreta123');
  await user.type(screen.getByLabelText('Confirmar contraseña'), 'secreta123');
  await user.click(screen.getByRole('button', { name: 'Registrarse' }));
}

describe('registro: idioma de la cuenta nueva', () => {
  beforeEach(() => {
    push.mockReset();
    apiClient.mockReset();
    localStorage.clear();
  });

  it('CP-3495 — registrándose en español no cambia el idioma de la cuenta', async () => {
    window.history.replaceState(null, '', '/es/auth/register');
    apiClient.mockResolvedValue({ user: ana, tokens: {} });
    renderEs(<RegisterPage />);
    await register();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(apiClient).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('user')!).locale).toBe('es');
  });

  it('CP-3495 — registrándose con la pantalla en inglés guarda el inglés en la cuenta nueva', async () => {
    window.history.replaceState(null, '', '/en/auth/register');
    apiClient.mockResolvedValueOnce({ user: ana, tokens: {} }).mockResolvedValueOnce({ locale: 'en' });
    renderEs(<RegisterPage />);
    await register();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(apiClient).toHaveBeenLastCalledWith('/auth/locale', { method: 'PATCH', body: JSON.stringify({ locale: 'en' }) });
    expect(JSON.parse(localStorage.getItem('user')!).locale).toBe('en');
  });

  it('CP-3495 — si no se pudo guardar el idioma, el registro igual termina', async () => {
    window.history.replaceState(null, '', '/en/auth/register');
    apiClient.mockResolvedValueOnce({ user: ana, tokens: {} }).mockRejectedValueOnce(new Error('sin red'));
    renderEs(<RegisterPage />);
    await register();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(JSON.parse(localStorage.getItem('user')!).locale).toBe('es');
  });

  it('una cuenta sin verificar no abre sesión: avisa que llegó el correo y no guarda el usuario', async () => {
    window.history.replaceState(null, '', '/en/auth/register');
    apiClient.mockResolvedValue({ user: ana, emailVerificationPending: true, emailQueued: true });
    renderEs(<RegisterPage />);
    await register();
    expect(await screen.findByText(/Te mandamos un enlace a ana@example.test/)).toBeTruthy();
    expect(apiClient).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('si el correo de verificación no pudo salir, lo dice y manda al ingreso para pedir el reenvío', async () => {
    window.history.replaceState(null, '', '/es/auth/register');
    apiClient.mockResolvedValue({ user: ana, emailVerificationPending: true, emailQueued: false });
    renderEs(<RegisterPage />);
    await register();
    expect(await screen.findByText(/no pudo salir/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ir al ingreso' })).toBeTruthy();
  });
});
