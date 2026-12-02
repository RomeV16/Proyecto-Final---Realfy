// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs, renderEsWithQuery } from '@/components/index-data/test-utils';

const { me, pathname } = vi.hoisted(() => ({
  me: { current: { data: undefined, isLoading: true } as { data?: unknown; isLoading: boolean } },
  pathname: { current: '/portal' },
}));

vi.mock('@/components/portal/portal-me', () => ({ usePortalMe: () => me.current }));
const replace = vi.hoisted(() => vi.fn());
vi.mock('@/i18n/navigation', () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ replace }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/portal-auth-context', () => ({
  PortalAuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePortalAuth: () => ({ person: { id: 'p', firstName: 'Vera', lastName: 'Titular' }, isLoading: false, logout: vi.fn() }),
}));
vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: vi.fn() }));
vi.mock('@/components/layout/language-switcher', () => ({ LanguageSwitcher: () => null }));
// El inicio del inquilino se arma con estos datos: con error, muestra el aviso de error (prueba de que se armó).
vi.mock('@/components/portal/portal-data', () => ({
  usePortalOverview: () => ({ overview: {}, invoices: [], claims: [], isLoading: false, isError: true }),
  usePortalPaths: () => ({}),
}));

import PortalLayout from './layout';
import PortalHomePage from './page';

const ACCESS = (inquilino: boolean, titular: boolean) => ({
  data: { person: { firstName: 'Vera', lastName: 'Titular' }, access: { inquilino, titular } },
  isLoading: false,
});

describe('secciones del portal según el acceso (/portal/me)', () => {
  beforeEach(() => {
    me.current = { data: undefined, isLoading: true };
    pathname.current = '/portal';
    replace.mockReset();
  });

  it('CP-4461 — quien es inquilino ve el menú completo', () => {
    me.current = ACCESS(true, false);
    renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Facturas' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reclamos' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Documentos' })).toHaveAttribute('href', '/portal/documentos');
  });

  it('CP-4461 — mientras no se sabe, o si falla la consulta, se muestra el menú de siempre', () => {
    renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.getByRole('link', { name: 'Facturas' })).toBeInTheDocument();
  });

  it('CP-4461 — quien solo es titular no ve las secciones del inquilino sino las suyas', () => {
    me.current = ACCESS(false, true);
    pathname.current = '/portal/titular';
    renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.queryByRole('link', { name: 'Facturas' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Reclamos' })).toBeNull();
    for (const name of ['Resumen', 'Propiedades', 'Contratos', 'Cuenta corriente', 'Estados de cuenta', 'Rendiciones', 'Documentos']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: 'Elegí tu portal' })).toBeNull();
  });

  it('CP-4612 — quien tiene los dos portales elige entre ellos y ve el menú del que está', () => {
    me.current = ACCESS(true, true);
    const { unmount } = renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.getByRole('group', { name: 'Elegí tu portal' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Titular' })).toHaveAttribute('href', '/portal/titular');
    expect(screen.getByRole('link', { name: 'Facturas' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Propiedades' })).toBeNull();
    unmount();

    pathname.current = '/portal/titular/propiedades';
    renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.getByRole('link', { name: 'Inquilino' })).toHaveAttribute('href', '/portal');
    expect(screen.getByRole('link', { name: 'Propiedades' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Facturas' })).toBeNull();
  });

  it('CP-4612 — el inicio de quien solo es titular lo lleva a su portal', () => {
    me.current = ACCESS(false, true);
    const { container } = renderEs(<PortalHomePage />);
    expect(container.textContent).toBe('');
    expect(replace).toHaveBeenCalledWith('/portal/titular');
  });

  it('CP-4461 — el inicio de quien no tiene ningún acceso explica que todavía no hay nada, sin pedir lo del inquilino', () => {
    me.current = ACCESS(false, false);
    renderEs(<PortalHomePage />);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText('Todavía no hay nada para ver acá')).toBeInTheDocument();
    expect(screen.queryByText('Ocurrió un error. Intentá nuevamente.')).toBeNull();
  });

  it('CP-4461 — el inicio de quien es inquilino arma las secciones del inquilino', () => {
    me.current = ACCESS(true, false);
    renderEsWithQuery(<PortalHomePage />);
    expect(screen.queryByText('Todavía no hay nada para ver acá')).toBeNull();
    expect(screen.getByText('Ocurrió un error. Intentá nuevamente.')).toBeInTheDocument();
  });

  it('CP-4461 — mientras se lee el acceso, el inicio no pide nada', () => {
    const { container } = renderEs(<PortalHomePage />);
    expect(container.textContent).toBe('');
  });
});
