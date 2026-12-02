'use client';

import { useTranslations } from 'next-intl';
import { StatTile, StatTileSkeleton } from '@/components/ui/stat-tile';
import { EmptyState } from '@/components/ui/empty-state';
import { usePortalAuth } from '@/lib/portal-auth-context';
import { useOwnerContracts, useOwnerLedger, useOwnerProperties } from '@/components/portal/portal-owner-data';
import { formatMoney, formatPeriod } from '@/lib/format';

/** Resumen del titular: cuántas propiedades y contratos tiene y el saldo al último estado de cuenta emitido. */
export default function OwnerHomePage() {
  const t = useTranslations();
  const { person } = usePortalAuth();
  const properties = useOwnerProperties();
  const contracts = useOwnerContracts();
  const ledger = useOwnerLedger(undefined, 1);

  if (properties.isError || contracts.isError || ledger.isError) {
    return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;
  }

  const loading = properties.isPending || contracts.isPending || ledger.isPending;
  const last = ledger.data?.lastStatement;

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow">{t('portal.owner.brand')}</p>
        <h1 className="h2 mt-2">{t('portal.owner.home.greeting', { name: person?.firstName || '' })}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">{t('portal.owner.home.subtitle')}</p>
      </header>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatTileSkeleton />
          <StatTileSkeleton />
          <StatTileSkeleton />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatTile label={t('portal.owner.home.properties')} value={properties.data?.items.length ?? 0} icon="building" tone="neutral" href="/portal/titular/propiedades" />
          <StatTile label={t('portal.owner.home.contracts')} value={contracts.data?.items.length ?? 0} icon="contracts" tone="neutral" href="/portal/titular/contratos" />
          <StatTile
            label={t('portal.owner.home.balance')}
            value={last && ledger.data ? formatMoney(ledger.data.closing, ledger.data.currency) : '—'}
            icon="wallet"
            tone="info"
            hint={last ? t('portal.owner.home.lastStatement', { period: formatPeriod(last.period) }) : t('portal.owner.home.noStatement')}
            href="/portal/titular/cuenta-corriente"
          />
        </div>
      )}
    </div>
  );
}
