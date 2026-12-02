'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PortalAuthProvider, usePortalAuth } from '@/lib/portal-auth-context';
import { Icon, type IconName } from '@/components/ui/icon';
import { cn } from '@/lib/cn';
import { LanguageSwitcher } from '@/components/layout/language-switcher';
import { portalApiClient } from '@/lib/portal-api-client';
import { usePortalMe } from '@/components/portal/portal-me';
import { portalSections } from '@/components/portal/portal-sections';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
      },
    },
  });
}

function PortalHeader() {
  const t = useTranslations();
  const { person, logout } = usePortalAuth();

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="wordmark shrink-0 text-[1.25rem]">Realfy</span>
        {person && (
          <span className="min-w-0 truncate border-l border-[var(--color-border)] pl-3 text-sm font-medium text-[var(--color-text)]">
            {person.firstName} {person.lastName}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
      <LanguageSwitcher
        onSave={
          person
            ? (locale) => portalApiClient('/portal/auth/locale', { method: 'PATCH', body: JSON.stringify({ locale }) })
            : undefined
        }
      />
      {person && (
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-lg)] px-2.5 py-1.5 text-sm text-[var(--color-muted)] transition-colors hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-text)]"
        >
          <Icon name="logout" className="h-4 w-4" strokeWidth={1.9} />
          <span className="hidden sm:inline">{t('portal.nav.logout')}</span>
          <span className="sr-only sm:hidden">{t('portal.nav.logout')}</span>
        </button>
      )}
      </div>
    </div>
  );
}

type NavItem = { href: string; label: string; icon: IconName; exact: boolean };

function PortalNav() {
  const t = useTranslations();
  const pathname = usePathname();
  const me = usePortalMe();
  const { showOwner, switcher } = portalSections(me.data?.access, pathname);
  const tenantSections = me.data?.access?.inquilino !== false;

  const tenantItems: NavItem[] = [
    { href: '/portal', label: t('portal.nav.home'), icon: 'dashboard', exact: true },
    // The route keeps the API's name; the label is the tenant's.
    { href: '/portal/liquidaciones', label: t('portal.nav.invoices'), icon: 'invoices', exact: false },
    { href: '/portal/tickets', label: t('portal.nav.claims'), icon: 'tickets', exact: false },
    { href: '/portal/documentos', label: t('portal.nav.documents'), icon: 'contracts', exact: false },
  ];
  const ownerItems: NavItem[] = [
    { href: '/portal/titular', label: t('portal.owner.nav.home'), icon: 'dashboard', exact: true },
    { href: '/portal/titular/propiedades', label: t('portal.owner.nav.properties'), icon: 'building', exact: false },
    { href: '/portal/titular/contratos', label: t('portal.owner.nav.contracts'), icon: 'contracts', exact: false },
    { href: '/portal/titular/cuenta-corriente', label: t('portal.owner.nav.ledger'), icon: 'wallet', exact: false },
    { href: '/portal/titular/estados-de-cuenta', label: t('portal.owner.nav.statements'), icon: 'invoices', exact: false },
    { href: '/portal/titular/rendiciones', label: t('portal.owner.nav.renditions'), icon: 'invoices', exact: false },
    { href: '/portal/titular/documentos', label: t('portal.owner.nav.documents'), icon: 'contracts', exact: false },
  ];
  // Una persona sin portal de inquilino no ve sus secciones; sin secciones de titular, solo el inicio.
  const items = showOwner ? ownerItems : tenantSections ? tenantItems : tenantItems.slice(0, 1);

  return (
    <nav className="px-2 sm:px-4" aria-label={t('portal.common.brand')}>
      {switcher && (
        <div className="mx-auto flex max-w-4xl items-center gap-1 pt-2" role="group" aria-label={t('portal.owner.switch.label')}>
          {[
            { href: '/portal', label: t('portal.owner.switch.tenant'), active: !showOwner },
            { href: '/portal/titular', label: t('portal.owner.switch.owner'), active: showOwner },
          ].map((option) => (
            <Link
              key={option.href}
              href={option.href}
              aria-current={option.active ? 'true' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                option.active ? 'bg-brand-500 text-white' : 'text-[var(--color-muted)] hover:text-[var(--color-text)]',
              )}
            >
              {option.label}
            </Link>
          ))}
        </div>
      )}
      <div className="mx-auto flex max-w-4xl items-center gap-1 overflow-x-auto">
        {items.map((item) => {
          const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-2 py-3 text-sm font-medium transition-colors',
                active
                  ? 'text-brand-600'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-text)]',
              )}
            >
              <Icon name={item.icon} className="h-4 w-4 shrink-0" strokeWidth={1.9} />
              {item.label}
              {active && (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand-500" />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function PortalChrome({ children }: { children: React.ReactNode }) {
  const { person, isLoading } = usePortalAuth();
  const pathname = usePathname();

  // Auth pages (login / set-password) render their own full-screen surface, también mientras
  // se lee la sesión guardada: si no, el ingreso aparecía un instante dentro del marco del portal.
  if ((!isLoading && !person) || pathname.startsWith('/portal/auth')) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      <div className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <PortalHeader />
        {person && <PortalNav />}
      </div>
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mx-auto w-full max-w-4xl">{children}</div>
      </main>
    </div>
  );
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(makeQueryClient);

  return (
    <PortalAuthProvider>
      <QueryClientProvider client={queryClient}>
        <PortalChrome>{children}</PortalChrome>
      </QueryClientProvider>
    </PortalAuthProvider>
  );
}
