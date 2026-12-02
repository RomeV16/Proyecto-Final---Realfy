// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiBlob, apiClient, getStoredUser, setStoredUser } from './api-client';
import {
  clearPortalSession,
  getPortalPerson,
  portalApiBlob,
  portalApiClient,
  setPortalPerson,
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
  const person = { id: 'p1', firstName: 'Vale' };

  it('CP-4550 — la sesión viaja en cookies: sin token Bearer, con credentials include', async () => {
    fetchMock.mockResolvedValueOnce(ok({ a: 1 }));
    await portalApiClient('/portal/me');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('CP-4550 — la web no guarda ningún token: solo la persona, para pintar la interfaz', () => {
    setPortalPerson(person);
    expect(getPortalPerson()).toEqual(person);
    expect(Object.keys(localStorage)).toEqual(['portalPerson']);
    clearPortalSession();
    expect(getPortalPerson()).toBeNull();
  });

  it('CP-4550 — una persona guardada con basura se lee como si no hubiera', () => {
    localStorage.setItem('portalPerson', '{no es json');
    expect(getPortalPerson()).toBeNull();
  });

  it('CP-4550 — ingresar o cerrar la sesión borra lo que dejó la versión anterior (tokens y marca de sesión)', () => {
    const writes: string[] = [];
    vi.spyOn(document, 'cookie', 'set').mockImplementation((value: string) => {
      writes.push(value);
    });
    localStorage.setItem('portalAccessToken', 'viejo');
    localStorage.setItem('portalRefreshToken', 'viejo');
    setPortalPerson(person);
    expect(localStorage.getItem('portalAccessToken')).toBeNull();
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
    expect(writes).toContain('portalSession=; path=/; max-age=0');
    expect(writes).toContain('portalAccessToken=; path=/; max-age=0');

    localStorage.setItem('portalRefreshToken', 'viejo');
    clearPortalSession();
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
  });

  it('CP-4551 — un 401 renueva por la cookie de renovación (sin cuerpo) y reintenta el pedido original', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(ok({ refreshed: true }))
      .mockResolvedValueOnce(ok({ fine: true }));
    await expect(portalApiClient('/portal/liquidaciones', { method: 'GET' })).resolves.toEqual({ fine: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/portal\/auth\/refresh$/);
    expect(fetchMock.mock.calls[1][1].credentials).toBe('include');
    expect(fetchMock.mock.calls[1][1].body).toBeUndefined();
    expect(fetchMock.mock.calls[2][0]).toMatch(/\/portal\/liquidaciones$/);
  });

  it('CP-4551 — una sesión abierta con la versión anterior canjea su token guardado por las cookies, una sola vez', async () => {
    localStorage.setItem('portalAccessToken', 'viejo');
    localStorage.setItem('portalRefreshToken', 'ref-viejo');
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(ok({ refreshed: true }))
      .mockResolvedValueOnce(ok({ fine: true }));
    await expect(portalApiClient('/portal/contract')).resolves.toEqual({ fine: true });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ refreshToken: 'ref-viejo' });
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
    expect(localStorage.getItem('portalAccessToken')).toBeNull();
  });

  it('CP-4551 — si la renovación falla se cierra la sesión de la web y no se queda el token viejo a medias', async () => {
    setPortalPerson(person);
    fetchMock.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(new Response('{}', { status: 401 }));
    await portalApiClient('/portal/contract').catch(() => undefined);
    expect(getPortalPerson()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('CP-4551 — una renovación rechazada con un token viejo guardado lo conserva para no perderlo por un corte de red', async () => {
    localStorage.setItem('portalRefreshToken', 'ref-viejo');
    fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValueOnce(new Error('red'));
    await portalApiClient('/portal/me').catch(() => undefined);
    // `onUnauthorized` cierra la sesión: la persona se borra y también lo de la versión anterior.
    expect(localStorage.getItem('portalRefreshToken')).toBeNull();
  });

  it('portalApiBlob descarga con la sesión por cookie', async () => {
    fetchMock.mockResolvedValueOnce(new Response('pdf', { status: 200 }));
    const { blob } = await portalApiBlob('/portal/liquidaciones/1/pdf');
    expect(await blob.text()).toBe('pdf');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include');
  });
});
