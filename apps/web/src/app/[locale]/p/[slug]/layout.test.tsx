// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestHeaders, publicPortal, redirect } = vi.hoisted(() => ({
  requestHeaders: { value: new Headers() },
  publicPortal: { getRealtorProfile: vi.fn() },
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

vi.mock('next/headers', () => ({ headers: async () => requestHeaders.value }));
vi.mock('next/navigation', () => ({
  redirect,
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/public-portal', () => publicPortal);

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

  it('CP-2225 — un enlace con un identificador anterior redirige a la dirección vigente', async () => {
    await expect(PublicPortalLayout({ children: null, params: params('anterior') })).rejects.toThrow('NEXT_REDIRECT:/es/p/vigente');
  });

  it('con el identificador vigente no redirige', async () => {
    await expect(PublicPortalLayout({ children: null, params: params('vigente') })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('en un subdominio del sitio la dirección la fija el host: no redirige', async () => {
    requestHeaders.value = new Headers({ host: 'anterior.sitios.realfy.test' });
    await expect(PublicPortalLayout({ children: null, params: params('anterior') })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('un identificador inexistente da 404', async () => {
    publicPortal.getRealtorProfile.mockResolvedValue(null);
    await expect(PublicPortalLayout({ children: null, params: params('nada') })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
