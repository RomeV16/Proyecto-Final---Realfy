// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs, renderEsWithQuery } from '@/components/index-data/test-utils';

const { me, pathname } = vi.hoisted(() => ({
  me: { current: { data: undefined, isLoading: true } as { data?: unknown; isLoading: boolean } },
  pathname: { current: '/portal' },
}));

vi.mock('@/components/portal/portal-me', () => ({ usePortalMe: () => me.current }));
vi.mock('@/i18n/navigation', () => ({
  usePathname: () => pathname.current,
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

  it('CP-4461 — quien solo es titular no ve las secciones del inquilino', () => {
    me.current = ACCESS(false, true);
    renderEs(<PortalLayout>contenido</PortalLayout>);
    expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Facturas' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Reclamos' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Documentos' })).toBeNull();
  });

  it('CP-4461 — el inicio de quien no es inquilino explica que todavía no hay nada, sin pedir lo del inquilino', () => {
    me.current = ACCESS(false, true);
    renderEs(<PortalHomePage />);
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
