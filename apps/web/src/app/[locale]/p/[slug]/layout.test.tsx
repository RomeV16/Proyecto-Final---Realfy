// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestHeaders, publicPortal, permanentRedirect } = vi.hoisted(() => ({
  requestHeaders: { value: new Headers() },
  publicPortal: { getRealtorProfile: vi.fn() },
  permanentRedirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

vi.mock('next/headers', () => ({ headers: async () => requestHeaders.value }));
vi.mock('next/navigation', () => ({
  permanentRedirect,
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/public-portal', () => publicPortal);

import { REQUEST_PATH_HEADER, currentAddress } from '@/lib/microsite-host';
import PublicPortalLayout from './layout';

const params = (slug: string) => Promise.resolve({ locale: 'es', slug });

describe('layout del micrositio: identificador anterior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('MICROSITE_BASE_DOMAIN', 'sitios.realfy.test');
    requestHeaders.value = new Headers({ host: 'app.realfy.test' });
    publicPortal.getRealtorProfile.mockResolvedValue({ name: 'Inmobiliaria Demo', slug: 'vigente' });
  });

  it('CP-2225 — un enlace con un identificador anterior redirige, de forma permanente, a la dirección vigente', async () => {
    await expect(PublicPortalLayout({ children: null, params: params('anterior') })).rejects.toThrow('NEXT_REDIRECT:/es/p/vigente');
    expect(permanentRedirect).toHaveBeenCalledTimes(1);
  });

  it('CP-2236 — conserva la ruta y los parámetros pedidos', async () => {
    requestHeaders.value = new Headers({ host: 'app.realfy.test', [REQUEST_PATH_HEADER]: '/es/p/anterior/propiedades/123?foto=2' });
    await expect(PublicPortalLayout({ children: null, params: params('anterior') })).rejects.toThrow(
      'NEXT_REDIRECT:/es/p/vigente/propiedades/123?foto=2',
    );
  });

  it('CP-2236 — la dirección nueva nunca sale del sitio ni sale de la ruta pedida', () => {
    expect(currentAddress('/es/p/anterior/propiedades/1?x=1', 'es', 'anterior', 'vigente')).toBe('/es/p/vigente/propiedades/1?x=1');
    expect(currentAddress('/es/p/anterior', 'es', 'anterior', 'vigente')).toBe('/es/p/vigente');
    expect(currentAddress('/es/p/anterior//evil.com', 'es', 'anterior', 'vigente')).toBe('/es/p/vigente//evil.com');
    expect(currentAddress('//evil.com/es/p/anterior', 'es', 'anterior', 'vigente')).toBe('/es/p/vigente');
    expect(currentAddress('/es/p/anteriorx/a', 'es', 'anterior', 'vigente')).toBe('/es/p/vigente');
    expect(currentAddress(null, 'es', 'anterior', 'vigente')).toBe('/es/p/vigente');
  });

  it('con el identificador vigente no redirige', async () => {
    await expect(PublicPortalLayout({ children: null, params: params('vigente') })).resolves.toBeTruthy();
    expect(permanentRedirect).not.toHaveBeenCalled();
  });

  it('en un subdominio del sitio la dirección la fija el host: no redirige', async () => {
    requestHeaders.value = new Headers({ host: 'anterior.sitios.realfy.test' });
    await expect(PublicPortalLayout({ children: null, params: params('anterior') })).resolves.toBeTruthy();
    expect(permanentRedirect).not.toHaveBeenCalled();
  });

  it('un identificador inexistente da 404', async () => {
    publicPortal.getRealtorProfile.mockResolvedValue(null);
    await expect(PublicPortalLayout({ children: null, params: params('nada') })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
