'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { RowList } from '@/components/ui/card-grid';
import { EntityRow } from '@/components/ui/entity-card';
import { Plate } from '@/components/portal/portal-primitives';
import { useOwnerLedger } from '@/components/portal/portal-owner-data';
import { formatDate, formatMoney } from '@/lib/format';

/**
 * Cuenta corriente del titular, hasta el cierre del último estado de cuenta emitido: lo posterior todavía no pasó por
 * la inmobiliaria y no se muestra. El saldo es el de ese cierre.
 */
export default function OwnerLedgerPage() {
  const t = useTranslations();
  const [currency, setCurrency] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const { data, isPending, isError } = useOwnerLedger(currency, page);

  if (isError) return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;

  return (
    <div>
      <header>
        <p className="eyebrow">{t('portal.owner.brand')}</p>
        <h1 className="h2 mt-2">{t('portal.owner.ledger.title')}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">
          {data?.cutoff ? t('portal.owner.ledger.cutoff', { date: formatDate(data.cutoff) }) : t('portal.owner.ledger.subtitle')}
        </p>
      </header>

      {data && data.currencies.length > 1 && (
        <div className="mt-4 flex gap-2" role="group" aria-label={t('portal.owner.ledger.currency')}>
          {data.currencies.map((c) => (
            <Button
              key={c}
              variant={c === data.currency ? 'primary' : 'secondary'}
              onClick={() => {
                setCurrency(c);
                setPage(1);
              }}
            >
              {c}
            </Button>
          ))}
        </div>
      )}

      {data?.lastStatement && (
        <section aria-label={t('portal.owner.ledger.closing')} className="mb-5 mt-4 rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3">
          <p className="text-sm text-[var(--color-muted)]">{t('portal.owner.ledger.closing')}</p>
          <p className="text-lg font-semibold tabular-nums text-[var(--color-text)]">{formatMoney(data.closing, data.currency)}</p>
        </section>
      )}

      <div className="mt-4">
        <RowList
          items={data?.items ?? []}
          loading={isPending}
          skeletonCount={5}
          keyOf={(e) => e.id}
          renderItem={(e) => (
            <EntityRow
              label={e.description}
              leading={<Plate icon="wallet" tone={Number(e.amount) < 0 ? 'warning' : 'success'} size="md" />}
              title={t(`ownerAccounts.types.${e.type}` as Parameters<typeof t>[0])}
              subtitle={[formatDate(e.date), e.property].filter(Boolean).join(' · ')}
              meta={<span className="text-xs text-[var(--color-muted)]">{e.description}</span>}
              trailing={
                <EntityRow.Amount
                  value={formatMoney(e.amount, data?.currency)}
                  hint={t('portal.owner.ledger.balance', { amount: formatMoney(e.balance, data?.currency) })}
                  tone={Number(e.amount) < 0 ? 'danger' : 'default'}
                />
              }
            />
          )}
          empty={<EmptyState iconName="wallet" title={t('portal.owner.ledger.empty')} subtitle={t('portal.owner.ledger.emptySubtitle')} />}
        />
      </div>

      {data && data.totalPages > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button variant="secondary" onClick={() => setPage((p) => p - 1)} disabled={page <= 1}>
            {t('portal.owner.ledger.previous')}
          </Button>
          <span className="text-sm text-[var(--color-muted)]">{t('portal.owner.ledger.page', { page: data.page, pages: data.totalPages })}</span>
          <Button variant="secondary" onClick={() => setPage((p) => p + 1)} disabled={page >= data.totalPages}>
            {t('portal.owner.ledger.next')}
          </Button>
        </div>
      )}
    </div>
  );
}
