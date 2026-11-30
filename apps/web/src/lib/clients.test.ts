// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiBlob, apiClient, getStoredUser, setStoredUser } from './api-client';
import {
  clearPortalTokens,
  getPortalAccessToken,
  portalApiBlob,
  portalApiClient,
  setPortalTokens,
} from './portal-api-client';

const fetchMock = vi.fn();
const ok = (body: unknown = {}) =>
  new Response(JSON.stringify(body), { status: 200 });
const unauthorized = () => new Response('{}', { status: 401 });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  // jsdom no implementa la navegación que dispara la redirección al login
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('cliente del personal', () => {
  it('envía cookies y renueva por /auth/refresh', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(ok()) // refresh
      .mockResolvedValueOnce(ok({ done: true }));
    await expect(apiClient('/contracts')).resolves.toEqual({ done: true });
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include');
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/auth\/refresh$/);
  });

  it('si la renovación falla borra el usuario guardado', async () => {
    setStoredUser({ id: '1', email: 'a@b.c', firstName: 'A', lastName: 'B', role: 'Admin', roles: ['Admin'], tenantId: 't' });
    expect(getStoredUser()?.role).toBe('Admin');
    fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValueOnce(new Error('red'));
    await apiClient('/x').catch(() => undefined);
    expect(getStoredUser()).toBeNull();
  });

  it('apiBlob devuelve el archivo', async () => {
    fetchMock.mockResolvedValueOnce(new Response('x', { status: 200 }));
    const { blob } = await apiBlob('/invoices/1/pdf');
    expect(await blob.text()).toBe('x');
  });
});

describe('cliente del portal', () => {
  it('CP-2204 — la marca de sesión que mira el middleware dura lo que la renovación, no los 15 minutos del token', () => {
    const writes: string[] = [];
    vi.spyOn(document, 'cookie', 'set').mockImplementation((value: string) => {
      writes.push(value);
    });
    setPortalTokens('acc', 'ref');
    const mark = writes.find((w) => w.startsWith('portalSession='))!;
    expect(mark).toContain('portalSession=1;');
    expect(mark).toContain(`max-age=${7 * 24 * 60 * 60}`);
    // La marca no lleva el token: ninguna cookie lo contiene y la anterior se borra.
    expect(writes.some((w) => w.includes('acc'))).toBe(false);
    expect(writes).toContain('portalAccessToken=; path=/; max-age=0');
    // Ninguna escritura posterior borra la marca recién puesta.
    expect(writes.slice(writes.indexOf(mark) + 1).some((w) => w.startsWith('portalSession=;'))).toBe(false);
  });

  it('CP-2204 — cerrar la sesión del portal borra la marca', () => {
    const writes: string[] = [];
    vi.spyOn(document, 'cookie', 'set').mockImplementation((value: string) => {
      writes.push(value);
    });
    clearPortalTokens();
    expect(writes).toContain('portalSession=; path=/; max-age=0');
  });

  it('envía el token Bearer guardado', async () => {
    setPortalTokens('acc', 'ref');
    fetchMock.mockResolvedValueOnce(ok({ a: 1 }));
    await portalApiClient('/portal/me');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer acc');
  });

  it('CP-1666: un 401 renueva con el refresh token, guarda el par nuevo y reintenta el pedido original', async () => {
    setPortalTokens('old', 'ref');
    // La API responde `{ accessToken, refreshToken }` sin envoltorio (POST /portal/auth/refresh).
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(ok({ accessToken: 'new', refreshToken: 'ref2' }))
      .mockResolvedValueOnce(ok({ fine: true }));
    await expect(portalApiClient('/portal/liquidaciones', { method: 'GET' })).resolves.toEqual({ fine: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    // 1) el pedido original con el token vencido
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/portal\/liquidaciones$/);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer old');
    // 2) la renovación con el refresh token guardado
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/portal\/auth\/refresh$/);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ refreshToken: 'ref' });
    // 3) el mismo pedido de nuevo, con el token nuevo
    expect(fetchMock.mock.calls[2][0]).toMatch(/\/portal\/liquidaciones$/);
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer new');
    expect(getPortalAccessToken()).toBe('new');
    expect(localStorage.getItem('portalRefreshToken')).toBe('ref2');
  });

  it('CP-1666: una renovación que no trae el par de tokens cuenta como fallida', async () => {
    setPortalTokens('old', 'ref');
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok({ message: 'sin tokens' }));
    await portalApiClient('/portal/contract').catch(() => undefined);
    expect(localStorage.getItem('portalAccessToken')).toBeNull();
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('CP-1676: si otra pestaña ya renovó la sesión, el pedido se reintenta con el token guardado sin renovar otra vez', async () => {
    setPortalTokens('old', 'ref');
    fetchMock
      .mockImplementationOnce(async () => {
        // Mientras este pedido viaja, otra pestaña rota el par y lo guarda.
        localStorage.setItem('portalAccessToken', 'new');
        localStorage.setItem('portalRefreshToken', 'ref2');
        return unauthorized();
      })
      .mockResolvedValueOnce(ok({ fine: true }));
    await expect(portalApiClient('/portal/liquidaciones')).resolves.toEqual({ fine: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.some(([url]) => /\/portal\/auth\/refresh$/.test(url))).toBe(false);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer old');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer new');
    expect(localStorage.getItem('portalRefreshToken')).toBe('ref2');
  });

  it('CP-1676: el token del portal se lee de lo guardado, que otra pestaña pudo cambiar', () => {
    setPortalTokens('mio', 'ref');
    localStorage.setItem('portalAccessToken', 'de-otra-pestana');
    expect(getPortalAccessToken()).toBe('de-otra-pestana');
    localStorage.removeItem('portalAccessToken');
    expect(getPortalAccessToken()).toBeNull();
  });

  it('sin refresh token cierra la sesión del portal', async () => {
    fetchMock.mockResolvedValueOnce(unauthorized());
    await portalApiClient('/portal/me').catch(() => undefined);
    expect(localStorage.getItem('portalAccessToken')).toBeNull();
  });

  it('una renovación rechazada o caída cuenta como fallida', async () => {
    setPortalTokens('a', 'r');
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await portalApiClient('/portal/me').catch(() => undefined);
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();

    setPortalTokens('a', 'r');
    fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValueOnce(new Error('red'));
    await portalApiClient('/portal/me').catch(() => undefined);
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
  });

  it('portalApiBlob descarga con el token', async () => {
    setPortalTokens('acc', 'ref');
    fetchMock.mockResolvedValueOnce(new Response('pdf', { status: 200 }));
    const { blob } = await portalApiBlob('/portal/liquidaciones/1/pdf');
    expect(await blob.text()).toBe('pdf');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer acc');
  });
});
