// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { push, assignLocation, start } = vi.hoisted(() => ({
  push: vi.fn(),
  assignLocation: vi.fn(),
  start: vi.fn(),
}));

vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ push }),
}));
vi.mock('@/lib/hard-navigation', () => ({ assignLocation, replaceLocation: vi.fn() }));
vi.mock('@/lib/transition-store', () => ({ transition: { start, end: vi.fn() } }));

import LoginPage from './page';

const ana = { id: 'u1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Prueba', role: 'Gerente', tenantId: 't1' };
const fetchMock = vi.fn();

async function signIn() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Correo electrónico'), 'ana@example.test');
  await user.type(screen.getByLabelText('Contraseña'), 'secreta123');
  await user.click(screen.getByRole('button', { name: 'Ingresar' }));
}

describe('ingreso', () => {
  beforeEach(() => {
    push.mockReset();
    assignLocation.mockReset();
    start.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    localStorage.clear();
    window.history.replaceState(null, '', '/es/auth/login');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ofrece recuperar la contraseña y crear una cuenta, y titula la pestaña', () => {
    renderEs(<LoginPage />);
    expect(screen.getByRole('link', { name: '¿Olvidaste tu contraseña?' })).toHaveAttribute(
      'href',
      '/es/auth/password-reset',
    );
    expect(screen.getByRole('link', { name: /Crear cuenta/ })).toHaveAttribute('href', '/es/auth/register');
    expect(screen.getByText('Ingresá con el correo y la contraseña de tu cuenta.')).toBeInTheDocument();
    expect(document.title).toBe('Iniciar sesión · Realfy');
  });

  it('al ingresar guarda el usuario y abre el panel con la transición', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ user: ana }), { status: 200 }));
    renderEs(<LoginPage />);
    await signIn();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
    expect(start).toHaveBeenCalledWith({ firstName: 'Ana', lastName: 'Prueba', roles: ['Gerente'] });
    expect(JSON.parse(localStorage.getItem('user')!).id).toBe('u1');
    expect(assignLocation).not.toHaveBeenCalled();
  });

  it('si venía de una pantalla del panel vuelve a ella', async () => {
    window.history.replaceState(null, '', '/es/auth/login?redirect=%2Fes%2Fpagos');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ user: ana }), { status: 200 }));
    renderEs(<LoginPage />);
    await signIn();
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/es/pagos'));
    expect(push).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('con credenciales inválidas avisa y deja reintentar', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    renderEs(<LoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciales inválidas');
    expect(screen.getByRole('button', { name: 'Ingresar' })).toBeEnabled();
  });

  it('CP-2205 — un límite de intentos o una falla del servidor no se informan como credenciales inválidas', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 429 }));
    renderEs(<LoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Hiciste demasiados intentos');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Credenciales inválidas');

    fetchMock.mockResolvedValue(new Response('{}', { status: 503 }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ingresar' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('problema del servidor'));
  });

  it('un corte de red tampoco dice que las credenciales son inválidas', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderEs(<LoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).not.toHaveTextContent('Credenciales inválidas');
  });

  it('CP-3482 — con un idioma guardado distinto del de la pantalla, lleva al panel en ese idioma', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ user: { ...ana, locale: 'en' } }), { status: 200 }));
    renderEs(<LoginPage />);
    await signIn();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard', { locale: 'en' }));
    expect(document.cookie).toContain('NEXT_LOCALE=en');
    expect(JSON.parse(localStorage.getItem('user')!).locale).toBe('en');
  });

  it('CP-3482 — con un idioma guardado y una pantalla de origen, vuelve a ella en el idioma guardado', async () => {
    window.history.replaceState(null, '', '/es/auth/login?redirect=%2Fes%2Fpagos');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ user: { ...ana, locale: 'en' } }), { status: 200 }));
    renderEs(<LoginPage />);
    await signIn();
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/en/pagos'));
  });

  it('valida el correo antes de llamar a la API', async () => {
    renderEs(<LoginPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ingresar' }));
    expect(screen.getByText('El correo electrónico es obligatorio')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('CP-4572 — una cuenta sin verificar se rechaza con su propio aviso y «Reenviar» pide el correo de verificación, con confirmación igual exista o no la cuenta', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/auth/login')
        ? new Response(JSON.stringify({ error: 'EMAIL_NOT_VERIFIED' }), { status: 403 })
        : new Response('{"message":"ok"}', { status: 202 }),
    );
    renderEs(<LoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Todavía no confirmaste tu correo');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Credenciales inválidas');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reenviar el correo de verificación' }));
    expect(await screen.findByText('Si la cuenta espera confirmación, te mandamos el correo de nuevo.')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/access/verification/resend'))!;
    expect(call[1].method).toBe('POST');
    expect(JSON.parse(call[1].body)).toEqual({ email: 'ana@example.test' });
  });

  it('CP-4572 — si el pedido de reenvío falla por la red igual confirma sin revelar nada, y un 403 distinto no ofrece reenviar', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/auth/login')) return new Response(JSON.stringify({ error: 'EMAIL_NOT_VERIFIED' }), { status: 403 });
      throw new TypeError('Failed to fetch');
    });
    renderEs(<LoginPage />);
    await signIn();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Reenviar el correo de verificación' }));
    expect(await screen.findByText(/te mandamos el correo de nuevo/)).toBeInTheDocument();
  });

  it('CP-4572 — un 403 que no es de verificación se informa como credenciales inválidas', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'OTRO' }), { status: 403 }));
    renderEs(<LoginPage />);
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciales inválidas');
    expect(screen.queryByRole('button', { name: 'Reenviar el correo de verificación' })).toBeNull();
  });
});
