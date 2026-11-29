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
});
