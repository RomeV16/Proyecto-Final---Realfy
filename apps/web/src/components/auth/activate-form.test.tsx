// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, push, setStoredUser, setPortalPerson, assignLocation } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  push: vi.fn(),
  setStoredUser: vi.fn(),
  setPortalPerson: vi.fn(),
  assignLocation: vi.fn(),
}));

vi.mock('@/lib/portal-api-client', () => ({ setPortalPerson: (...args: unknown[]) => setPortalPerson(...args) }));
vi.mock('@/lib/hard-navigation', () => ({ assignLocation: (...args: unknown[]) => assignLocation(...args), replaceLocation: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
  setStoredUser: (...args: unknown[]) => setStoredUser(...args),
}));
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ApiRequestError } from '@/lib/api-client';
import ActivatePage from '@/app/[locale]/activar/page';
import { ActivateForm } from './activate-form';

const GOOD = 'ClaveSegura123';
const INSPECTION = { purpose: 'StaffInvitation', agencyName: 'Inmobiliaria Sur', emailMasked: 'n***@example.test', needsName: true };

describe('ActivateForm (/activar)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    setStoredUser.mockReset();
  });

  async function fill(user: ReturnType<typeof userEvent.setup>, password = GOOD, confirm = GOOD) {
    await user.type(await screen.findByLabelText(/^Nombre/), ' Nuria ');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.type(screen.getByLabelText(/^Contraseña/), password);
    await user.type(screen.getByLabelText(/^Repetí la contraseña/), confirm);
  }

  it('CP-4034 — sin token avisa que falta el enlace y no llama a la API', () => {
    renderEs(<ActivateForm token={null} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Falta el enlace de acceso');
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-4035 — muestra para quién es el enlace (inmobiliaria y correo tapado) con el token en el cuerpo, no en la dirección', async () => {
    apiClient.mockResolvedValue(INSPECTION);
    renderEs(<ActivateForm token="tok" />);
    expect(await screen.findByText(/Inmobiliaria Sur te invitó/)).toHaveTextContent('n***@example.test');
    expect(apiClient.mock.calls[0][0]).toBe('/access/inspect');
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ token: 'tok' });
  });

  it.each([
    ['ACCESS_LINK_INVALID', 'no es válido'],
    ['ACCESS_LINK_EXPIRED', 'venció'],
    ['ACCESS_LINK_USED', 'ya se usó'],
  ])('CP-4036 — un enlace %s dice el motivo y pide uno nuevo a la inmobiliaria', async (code, text) => {
    apiClient.mockRejectedValue(new ApiRequestError(400, code, 'x'));
    renderEs(<ActivateForm token="tok" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByText('Pedile a la inmobiliaria un enlace nuevo.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Activar mi cuenta' })).not.toBeInTheDocument();
  });

  it('CP-4037 — valida nombre y contraseña antes de enviar', async () => {
    apiClient.mockResolvedValue(INSPECTION);
    const user = userEvent.setup();
    renderEs(<ActivateForm token="tok" />);
    await user.click(await screen.findByRole('button', { name: 'Activar mi cuenta' }));
    expect(screen.getAllByText('Este campo es obligatorio')).toHaveLength(2);
    await fill(user, 'corta', 'corta');
    await user.click(screen.getByRole('button', { name: 'Activar mi cuenta' }));
    expect(screen.getByText('La contraseña debe tener al menos 8 caracteres')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledTimes(1);
  });

  it('CP-4038 — activa con contraseña, guarda al usuario y entra al panel', async () => {
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path === '/access/inspect' ? INSPECTION : { user: { id: 'u1' } }),
    );
    const user = userEvent.setup();
    renderEs(<ActivateForm token="tok" />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Activar mi cuenta' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    const complete = apiClient.mock.calls.find(([p]) => p === '/access/complete')!;
    expect(JSON.parse(complete[1].body)).toEqual({ token: 'tok', password: GOOD, firstName: 'Nuria', lastName: 'Prueba' });
    expect(setStoredUser).toHaveBeenCalledWith({ id: 'u1' });
  });

  it('CP-4039 — si el correo ya tiene cuenta lo dice solo acá y no entra', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/access/inspect' ? Promise.resolve(INSPECTION) : Promise.reject(new ApiRequestError(409, 'EMAIL_IN_USE', 'x')),
    );
    const user = userEvent.setup();
    renderEs(<ActivateForm token="tok" />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Activar mi cuenta' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Este correo ya tiene una cuenta');
    expect(push).not.toHaveBeenCalled();
  });

  it('la página lee el token del fragmento y lo borra de la dirección', async () => {
    apiClient.mockResolvedValue(INSPECTION);
    window.history.replaceState(null, '', '/es/activar#t=abc%2Bdef');
    renderEs(<ActivatePage />);
    expect(await screen.findByRole('button', { name: 'Activar mi cuenta' })).toBeInTheDocument();
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ token: 'abc+def' });
    expect(window.location.hash).toBe('');
    expect(document.querySelector('meta[name="referrer"]')).not.toBeNull();
  });

  describe('cambio de correo del equipo', () => {
    const EMAIL_CHANGE = { purpose: 'StaffEmailChange', agencyName: 'Inmobiliaria Sur', emailMasked: 'n***@example.test', needsName: false };

    it('muestra la confirmación sin pedir contraseña ni nombre', async () => {
      apiClient.mockResolvedValue(EMAIL_CHANGE);
      renderEs(<ActivateForm token="tok" />);
      expect(await screen.findByText('Confirmá el correo nuevo de tu cuenta en Inmobiliaria Sur.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar el correo' })).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Contraseña/)).not.toBeInTheDocument();
    });

    it('confirma con solo el token, no abre sesión y ofrece iniciar sesión', async () => {
      apiClient.mockImplementation((path: string) =>
        Promise.resolve(path === '/access/inspect' ? EMAIL_CHANGE : { purpose: 'StaffEmailChange', emailChanged: true }),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.click(await screen.findByRole('button', { name: 'Confirmar el correo' }));
      expect(await screen.findByRole('status')).toHaveTextContent('desde ahora ingresás con tu correo nuevo');
      const complete = apiClient.mock.calls.find(([p]) => p === '/access/complete')!;
      expect(JSON.parse(complete[1].body)).toEqual({ token: 'tok' });
      expect(setStoredUser).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '/auth/login');
    });

    it('si falla muestra el motivo y deja reintentar', async () => {
      apiClient.mockImplementation((path: string) =>
        path === '/access/inspect' ? Promise.resolve(EMAIL_CHANGE) : Promise.reject(new ApiRequestError(409, 'EMAIL_IN_USE', 'x')),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.click(await screen.findByRole('button', { name: 'Confirmar el correo' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Este correo ya tiene una cuenta');
      expect(screen.getByRole('button', { name: 'Confirmar el correo' })).toBeEnabled();
    });
  });

  describe('verificación del correo', () => {
    const VERIFICATION = { purpose: 'EmailVerification', agencyName: 'Inmobiliaria Sur', emailMasked: 'n***@example.test', needsName: false };

    it('CP-4572 — el enlace de verificación pide solo confirmar, sin contraseña, y al confirmar ofrece iniciar sesión', async () => {
      apiClient.mockImplementation((path: string) =>
        Promise.resolve(path === '/access/inspect' ? VERIFICATION : { purpose: 'EmailVerification', emailVerified: true }),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      expect(await screen.findByText('Confirmá que el correo de tu cuenta en Inmobiliaria Sur es tuyo.')).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Contraseña/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Confirmar el correo' }));
      expect(await screen.findByRole('status')).toHaveTextContent('ya podés iniciar sesión con tu contraseña');
      const complete = apiClient.mock.calls.find(([p]) => p === '/access/complete')!;
      expect(JSON.parse(complete[1].body)).toEqual({ token: 'tok' });
      expect(setStoredUser).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '/auth/login');
    });

    it('CP-4572 — si el enlace ya se usó muestra el motivo y deja reintentar', async () => {
      apiClient.mockImplementation((path: string) =>
        path === '/access/inspect' ? Promise.resolve(VERIFICATION) : Promise.reject(new ApiRequestError(400, 'ACCESS_LINK_USED', 'x')),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.click(await screen.findByRole('button', { name: 'Confirmar el correo' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('ya se usó');
    });

    it('CP-4572 — activar el equipo con un enlace copiado deja la contraseña pero no entra: avisa que falta confirmar el correo', async () => {
      apiClient.mockImplementation((path: string) =>
        Promise.resolve(path === '/access/inspect' ? INSPECTION : { emailVerificationPending: true }),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Activar mi cuenta' }));
      expect(await screen.findByText('Falta confirmar tu correo')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Te mandamos un enlace a tu dirección');
      expect(setStoredUser).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Ir a iniciar sesión' })).toHaveAttribute('href', '/auth/login');
    });

    it('CP-4581 — activar el portal con un enlace copiado no guarda ninguna sesión y avisa que falta confirmar el correo', async () => {
      setPortalPerson.mockReset();
      assignLocation.mockReset();
      apiClient.mockImplementation((path: string) =>
        Promise.resolve(
          path === '/access/inspect'
            ? { purpose: 'PortalInvitation', agencyName: 'Inmobiliaria Sur', emailMasked: 'v***@example.test', needsName: false, portals: { inquilino: true, titular: false } }
            : { emailVerificationPending: true },
        ),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.type(await screen.findByLabelText(/^Contraseña/), GOOD);
      await user.type(screen.getByLabelText(/^Repetí la contraseña/), GOOD);
      await user.click(screen.getByRole('button', { name: 'Activar mi acceso' }));
      expect(await screen.findByText('Falta confirmar tu correo')).toBeInTheDocument();
      expect(setPortalPerson).not.toHaveBeenCalled();
      expect(assignLocation).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Ir a iniciar sesión' }).getAttribute('href')).toMatch(/\/portal\/auth\/login$/);
    });
  });

  describe('portal', () => {
    const PORTAL = {
      purpose: 'PortalInvitation',
      agencyName: 'Inmobiliaria Sur',
      emailMasked: 'v***@example.test',
      needsName: false,
      portals: { inquilino: false, titular: true },
    };
    const SESSION = {
      person: { id: 'per-1', email: 'vera@example.test', firstName: 'Vera', lastName: 'Invitada', tenantId: 't1', locale: 'es' },
    };

    beforeEach(() => {
      setPortalPerson.mockReset();
      assignLocation.mockReset();
      localStorage.clear();
    });

    it('CP-4458 — la invitación del portal dice a qué portal entra, no pide nombre y avisa con qué correo entra', async () => {
      apiClient.mockResolvedValue(PORTAL);
      renderEs(<ActivateForm token="tok" />);
      expect(await screen.findByText(/te invitó al portal de titulares de Realfy/)).toHaveTextContent('v***@example.test');
      expect(screen.queryByLabelText(/^Nombre/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Activar mi acceso' })).toBeInTheDocument();
    });

    it('CP-4458 — con los dos portales habla del portal de clientes', async () => {
      apiClient.mockResolvedValue({ ...PORTAL, portals: { inquilino: true, titular: true } });
      renderEs(<ActivateForm token="tok" />);
      expect(await screen.findByText(/portal de clientes de Realfy/)).toBeInTheDocument();
    });

    it('CP-4458 — activa solo con la contraseña, guarda la sesión del portal y entra al portal con una carga completa', async () => {
      apiClient.mockImplementation((path: string) => Promise.resolve(path === '/access/inspect' ? PORTAL : SESSION));
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.type(await screen.findByLabelText(/^Contraseña/), GOOD);
      await user.type(screen.getByLabelText(/^Repetí la contraseña/), GOOD);
      await user.click(screen.getByRole('button', { name: 'Activar mi acceso' }));
      await waitFor(() => expect(assignLocation).toHaveBeenCalled());
      const complete = apiClient.mock.calls.find(([p]) => p === '/access/complete')!;
      expect(JSON.parse(complete[1].body)).toEqual({ token: 'tok', password: GOOD });
      expect(setPortalPerson).toHaveBeenCalledWith(expect.objectContaining({ id: 'per-1', firstName: 'Vera', tenantId: 't1' }));
      // La API dejó la sesión en cookies: la respuesta no trae tokens y la web no guarda ninguno.
      expect(localStorage.getItem('portalRefreshToken')).toBeNull();
      expect(assignLocation.mock.calls[0][0]).toMatch(/\/portal$/);
      expect(setStoredUser).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });

    it('CP-4458 — el restablecimiento tiene su título y su botón, y valida que las contraseñas coincidan', async () => {
      apiClient.mockResolvedValue({ ...PORTAL, purpose: 'PortalPasswordReset' });
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      expect(await screen.findByRole('heading', { name: 'Elegí una contraseña nueva' })).toBeInTheDocument();
      await user.type(screen.getByLabelText(/^Contraseña/), GOOD);
      await user.type(screen.getByLabelText(/^Repetí la contraseña/), 'OtraClave123');
      await user.click(screen.getByRole('button', { name: 'Guardar la contraseña' }));
      expect(await screen.findByText('Las contraseñas no coinciden')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledTimes(1);
    });

    it('CP-4458 — si el correo ya da acceso a otra persona lo dice y no entra', async () => {
      apiClient.mockImplementation((path: string) =>
        path === '/access/inspect' ? Promise.resolve(PORTAL) : Promise.reject(new ApiRequestError(409, 'EMAIL_IN_USE', 'x')),
      );
      const user = userEvent.setup();
      renderEs(<ActivateForm token="tok" />);
      await user.type(await screen.findByLabelText(/^Contraseña/), GOOD);
      await user.type(screen.getByLabelText(/^Repetí la contraseña/), GOOD);
      await user.click(screen.getByRole('button', { name: 'Activar mi acceso' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Este correo ya tiene una cuenta');
      expect(assignLocation).not.toHaveBeenCalled();
      expect(setPortalPerson).not.toHaveBeenCalled();
    });
  });
});
