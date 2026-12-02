'use client';

import { useTranslations } from 'next-intl';
import { RowList } from '@/components/ui/card-grid';
import { EmptyState } from '@/components/ui/empty-state';
import { EntityRow } from '@/components/ui/entity-card';
import { OwnerPageError, OwnerPageHeader } from '@/components/portal/owner-page';
import { Plate } from '@/components/portal/portal-primitives';
import { formatShare, useOwnerContracts } from '@/components/portal/portal-owner-data';
import { formatDate, formatMoney } from '@/lib/format';

/** Contratos en curso del titular: alquiler, ajuste, su porcentaje de cobro y el nombre del inquilino (sin contacto). */
export default function OwnerContractsPage() {
  const t = useTranslations();
  const { data, isPending, isError } = useOwnerContracts();

  if (isError) return <OwnerPageError />;

  return (
    <div>
      <OwnerPageHeader title={t('portal.owner.contracts.title')} subtitle={t('portal.owner.contracts.subtitle')} />
      <div className="mt-4">
        <RowList
          items={data?.items ?? []}
          loading={isPending}
          skeletonCount={3}
          keyOf={(c) => c.id}
          renderItem={(c) => {
            const tenants = c.tenants.map((p) => `${p.firstName} ${p.lastName}`.trim()).join(', ');
            const share = formatShare(c.payoutPct);
            return (
              <EntityRow
                label={c.property.label}
                leading={<Plate icon="contracts" tone="brand" size="md" />}
                title={c.property.label}
                subtitle={t('portal.owner.contracts.period', { start: formatDate(c.startDate), end: formatDate(c.endDate) })}
                meta={
                  <div className="space-y-0.5 text-xs text-[var(--color-muted)]">
                    {tenants && <p>{t('portal.owner.contracts.tenant', { names: tenants })}</p>}
                    <p>
                      {t('portal.owner.contracts.adjustment', {
                        type: t(`contracts.adjustmentTypes.${c.adjustmentType}` as Parameters<typeof t>[0]),
                        period: t(`contracts.adjustmentPeriods.${c.adjustmentPeriod}` as Parameters<typeof t>[0]),
                      })}
                      {c.nextAdjustmentDate && ` · ${t('portal.owner.contracts.nextAdjustment', { date: formatDate(c.nextAdjustmentDate) })}`}
                    </p>
                    {share && <p>{t('portal.owner.contracts.payoutPct', { pct: share })}</p>}
                  </div>
                }
                trailing={<EntityRow.Amount value={formatMoney(c.rentAmount, c.rentCurrency)} hint={t('portal.owner.contracts.rent')} />}
              />
            );
          }}
          empty={<EmptyState iconName="contracts" title={t('portal.owner.contracts.empty')} subtitle={t('portal.owner.contracts.emptySubtitle')} />}
        />
      </div>
    </div>
  );
}
