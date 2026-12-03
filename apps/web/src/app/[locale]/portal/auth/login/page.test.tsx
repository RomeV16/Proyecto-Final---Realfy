// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { push, assignLocation, login } = vi.hoisted(() => ({ push: vi.fn(), assignLocation: vi.fn(), login: vi.fn() }));

vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ push }),
}));
vi.mock('@/lib/hard-navigation', () => ({ assignLocation, replaceLocation: vi.fn() }));
vi.mock('@/lib/portal-auth-context', () => ({ usePortalAuth: () => ({ login }) }));

import { ApiRequestError } from '@/lib/api-client';
import PortalLoginPage from './page';

async function signIn() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Correo electrónico'), 'ines@correo.test');
  await user.type(screen.getByLabelText('Contraseña'), 'secreta123');
  await user.click(screen.getByRole('button', { name: /Ingresar/ }));
}

describe('ingreso al portal', () => {
  beforeEach(() => {
    push.mockReset();
    assignLocation.mockReset();
    login.mockReset().mockResolvedValue(undefined);
    window.history.replaceState(null, '', '/es/portal/auth/login');
  });

  it('sin destino previo entra al inicio del portal', async () => {
    renderEs(<PortalLoginPage />);
    await signIn();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/portal'));
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('CP-2206 — si lo mandaron al ingreso desde una pantalla del portal, vuelve a ella', async () => {
    window.history.replaceState(null, '', '/es/portal/auth/login?redirect=%2Fes%2Fportal%2Fliquidaciones');
    renderEs(<PortalLoginPage />);
    await signIn();
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/es/portal/liquidaciones'));
    expect(push).not.toHaveBeenCalled();
  });

  it('un destino que apunta a otro sitio se ignora', async () => {
    window.history.replaceState(null, '', '/es/portal/auth/login?redirect=https%3A%2F%2Fotro.example');
    renderEs(<PortalLoginPage />);
    await signIn();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/portal'));
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('CP-4581 — un acceso sin verificar lo dice, ofrece reenviar la verificación y confirma igual exista o no la cuenta', async () => {
    login.mockRejectedValue(new ApiRequestError(403, 'EMAIL_NOT_VERIFIED', 'x'));
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    renderEs(<PortalLoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Todavía no confirmaste tu correo');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reenviar el correo de verificación' }));
    expect(await screen.findByText(/te mandamos el correo de nuevo/)).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: 'ines@correo.test' });
    expect(push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('CP-4581 — con credenciales inválidas no ofrece reenviar la verificación', async () => {
    login.mockRejectedValue(new ApiRequestError(401, 'INVALID_CREDENTIALS', 'x'));
    renderEs(<PortalLoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciales inválidas');
    expect(screen.queryByRole('button', { name: 'Reenviar el correo de verificación' })).toBeNull();
  });
});
