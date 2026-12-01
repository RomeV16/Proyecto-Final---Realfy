// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { replaceLocation, assignLocation, apiClient } = vi.hoisted(() => ({
  replaceLocation: vi.fn(),
  assignLocation: vi.fn(),
  apiClient: vi.fn(),
}));
vi.mock('./hard-navigation', () => ({ replaceLocation, assignLocation }));
vi.mock('./api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api-client')>()),
  apiClient,
}));

import { STAFF_FORBIDDEN_EVENT, getStoredUser, safeRedirectTarget, setStoredUser } from './api-client';
import { AuthProvider, useAuth, useOptionalAuth } from './auth-context';

const ana = { id: 'u1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Prueba', role: 'Admin', roles: ['Admin'], tenantId: 't1' };

function Probe() {
  const { user, isLoading, isAuthenticated, updateUser, login, logout } = useAuth();
  return (
    <div>
      <p>{isLoading ? 'cargando' : 'listo'}</p>
      <p>{isAuthenticated ? `${user!.firstName} ${user!.lastName}` : 'sin usuario'}</p>
      <button onClick={() => updateUser({ firstName: 'Anita' })}>renombrar</button>
      <button onClick={() => void login('ana@example.test', 'secreta')}>ingresar</button>
      <button onClick={() => void logout()}>salir</button>
    </div>
  );
}

describe('AuthProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    replaceLocation.mockReset();
    assignLocation.mockReset();
    apiClient.mockReset();
    window.history.replaceState(null, '', '/es/pagos?estado=pendiente');
  });

  it('con el usuario guardado lo muestra y no redirige', async () => {
    setStoredUser(ana);
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText('Ana Prueba')).toBeInTheDocument();
    expect(screen.getByText('listo')).toBeInTheDocument();
    expect(replaceLocation).not.toHaveBeenCalled();
  });

  it('sin usuario guardado pide el ingreso y recuerda la pantalla', async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() =>
      expect(replaceLocation).toHaveBeenCalledWith('/es/auth/login?redirect=%2Fes%2Fpagos%3Festado%3Dpendiente'),
    );
    expect(screen.getByText('sin usuario')).toBeInTheDocument();
  });

  it('un usuario guardado a medias cuenta como ausente', async () => {
    localStorage.setItem('user', JSON.stringify({ firstName: 'Ana' }));
    expect(getStoredUser()).toBeNull();
    localStorage.setItem('user', '"texto"');
    expect(getStoredUser()).toBeNull();
    localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'Admin' }));
    // Formato anterior a los roles múltiples: `role` solo vale como lista de uno (CP-3535).
    expect(getStoredUser()).toEqual({ id: 'u1', role: 'Admin', roles: ['Admin'], email: '', firstName: '', lastName: '', tenantId: '' });
    localStorage.setItem('user', JSON.stringify({ id: 'u1', role: 'Liquidaciones', roles: ['Ventas', 'Liquidaciones', 7] }));
    expect(getStoredUser()).toMatchObject({ role: 'Liquidaciones', roles: ['Ventas', 'Liquidaciones'] });
    localStorage.setItem('user', JSON.stringify({ id: 'u1', roles: ['Ventas'] }));
    expect(getStoredUser()).toMatchObject({ role: 'Ventas', roles: ['Ventas'] });
    localStorage.setItem('user', JSON.stringify({ id: 'u1', roles: [] }));
    expect(getStoredUser()).toBeNull();
    localStorage.setItem('user', '{roto');
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(replaceLocation).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('updateUser y login guardan los datos nuevos', async () => {
    setStoredUser(ana);
    apiClient.mockResolvedValue({ user: { ...ana, firstName: 'Bea', lastName: 'Otra' } });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await screen.findByText('Ana Prueba');
    act(() => screen.getByText('renombrar').click());
    expect(screen.getByText('Anita Prueba')).toBeInTheDocument();
    expect(getStoredUser()?.firstName).toBe('Anita');
    act(() => screen.getByText('ingresar').click());
    expect(await screen.findByText('Bea Otra')).toBeInTheDocument();
    expect(getStoredUser()?.lastName).toBe('Otra');
  });

  it('al salir tapa la pantalla sin vaciar el usuario y recién después abre el ingreso', async () => {
    setStoredUser(ana);
    let finish: () => void = () => undefined;
    apiClient.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </NextIntlClientProvider>,
    );
    await screen.findByText('Ana Prueba');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => screen.getByText('salir').click());
    act(() => screen.getByText('salir').click());
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Ana Prueba')).toBeInTheDocument();
    expect(assignLocation).not.toHaveBeenCalled();
    expect(apiClient.mock.calls.filter(([path]) => path === '/auth/logout')).toHaveLength(1);

    await act(async () => finish());
    expect(assignLocation).toHaveBeenCalledWith('/es/auth/login');
    expect(getStoredUser()).toBeNull();
    expect(screen.getByText('Ana Prueba')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();

    // Página restaurada con "atrás" después de salir.
    const restored = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(restored, 'persisted', { value: true });
    act(() => void window.dispatchEvent(restored));
    expect(replaceLocation).toHaveBeenCalledWith('/es/auth/login');
  });

  it('sale igual aunque la API falle', async () => {
    setStoredUser(ana);
    apiClient.mockRejectedValue(new Error('sin red'));
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </NextIntlClientProvider>,
    );
    await screen.findByText('Ana Prueba');
    act(() => screen.getByText('salir').click());
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/es/auth/login'));
  });

  describe('roles vigentes desde /auth/me (CP-3535)', () => {
    const me = { id: 'u1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Prueba', role: 'Liquidaciones', roles: ['Liquidaciones', 'Ventas'], tenantId: 't1' };

    function Roles() {
      const { user } = useAuth();
      return <p>roles:{user?.roles.join(',') ?? '-'}</p>;
    }

    const mount = () =>
      render(
        <AuthProvider>
          <Roles />
        </AuthProvider>,
      );

    it('CP-3535 — al montar con un usuario guardado (también del formato viejo) consulta /auth/me y guarda los roles vigentes', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'u1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Prueba', role: 'Ventas', tenantId: 't1' }));
      apiClient.mockResolvedValue(me);
      mount();
      expect(screen.getByText('roles:Ventas')).toBeInTheDocument();
      expect(await screen.findByText('roles:Liquidaciones,Ventas')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledWith('/auth/me');
      expect(getStoredUser()).toMatchObject({ role: 'Liquidaciones', roles: ['Liquidaciones', 'Ventas'] });
    });

    it('CP-3535 — al volver el foco vuelve a consultar, como mucho una vez cada 30 segundos', async () => {
      setStoredUser(ana);
      apiClient.mockResolvedValue({ ...ana });
      let now = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      mount();
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
      apiClient.mockResolvedValue(me);
      now += 10_000;
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(apiClient).toHaveBeenCalledTimes(1);
      now += 30_000;
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(await screen.findByText('roles:Liquidaciones,Ventas')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledTimes(2);
      clock.mockRestore();
    });

    it('CP-3535 — tras un 403 de la API vuelve a consultar enseguida (sin esperar el plazo del foco)', async () => {
      setStoredUser(ana);
      apiClient.mockResolvedValue({ ...ana });
      mount();
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
      apiClient.mockResolvedValue({ ...me, roles: ['Lectura'], role: 'Lectura' });
      act(() => void window.dispatchEvent(new CustomEvent(STAFF_FORBIDDEN_EVENT, { detail: { code: 'FORBIDDEN' } })));
      expect(await screen.findByText('roles:Lectura')).toBeInTheDocument();
      expect(apiClient).toHaveBeenCalledTimes(2);
    });

    it('CP-3506 — si el idioma guardado cambió desde otro dispositivo pasa a él una sola vez, con ruta y consulta', async () => {
      setStoredUser({ ...ana, locale: 'es' });
      apiClient.mockResolvedValue({ ...ana, locale: 'en' });
      mount();
      await waitFor(() => expect(replaceLocation).toHaveBeenCalledWith('/en/pagos?estado=pendiente'));
      expect(replaceLocation).toHaveBeenCalledTimes(1);
      expect(getStoredUser()).toMatchObject({ locale: 'en', roles: ['Admin'] });
      // El siguiente refresco ya trae el mismo idioma: no navega otra vez.
      act(() => void window.dispatchEvent(new CustomEvent(STAFF_FORBIDDEN_EVENT)));
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
      expect(replaceLocation).toHaveBeenCalledTimes(1);
    });

    it('CP-3506 — con el mismo idioma guardado no navega', async () => {
      setStoredUser({ ...ana, locale: 'es' });
      apiClient.mockResolvedValue({ ...ana, locale: 'es' });
      mount();
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
      expect(replaceLocation).not.toHaveBeenCalled();
    });

    it('CP-3535 — una respuesta fallida o con otra forma no cambia el usuario', async () => {
      setStoredUser(ana);
      apiClient.mockRejectedValueOnce(new Error('sin red'));
      mount();
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(1));
      apiClient.mockResolvedValueOnce({ id: 'u1', roles: 'Admin' });
      act(() => void window.dispatchEvent(new CustomEvent(STAFF_FORBIDDEN_EVENT)));
      await waitFor(() => expect(apiClient).toHaveBeenCalledTimes(2));
      expect(screen.getByText('roles:Admin')).toBeInTheDocument();
      expect(getStoredUser()).toMatchObject({ roles: ['Admin'] });
    });
  });

  it('useAuth exige el proveedor y useOptionalAuth no', () => {
    function Optional() {
      return <p>{useOptionalAuth() ? 'con' : 'sin'} proveedor</p>;
    }
    render(<Optional />);
    expect(screen.getByText('sin proveedor')).toBeInTheDocument();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
    vi.restoreAllMocks();
  });
});

describe('safeRedirectTarget', () => {
  it('acepta rutas internas del panel', () => {
    expect(safeRedirectTarget('?redirect=%2Fes%2Fpagos%3Festado%3Dpendiente')).toBe('/es/pagos?estado=pendiente');
    expect(safeRedirectTarget('?redirect=/contracts/1')).toBe('/contracts/1');
  });

  it('CP-2233 — descarta destinos externos, de autenticación (del panel y del portal) o ausentes', () => {
    expect(safeRedirectTarget('')).toBeNull();
    expect(safeRedirectTarget('?redirect=https://otro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=//otro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=/%5Cotro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=/%09/otro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=/%0A/otro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=/%20/otro.example')).toBeNull();
    expect(safeRedirectTarget('?redirect=/es/auth/login')).toBeNull();
    expect(safeRedirectTarget('?redirect=/auth/register')).toBeNull();
    // Tampoco al ingreso del portal: volver ahí deja en la pantalla de ingreso.
    expect(safeRedirectTarget('?redirect=/es/portal/auth/login')).toBeNull();
    expect(safeRedirectTarget('?redirect=/portal/auth/set-password')).toBeNull();
    expect(safeRedirectTarget('?redirect=/es/portal/liquidaciones')).toBe('/es/portal/liquidaciones');
  });
});
