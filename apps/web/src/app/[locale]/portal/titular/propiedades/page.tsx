'use client';

import { useTranslations } from 'next-intl';
import { RowList } from '@/components/ui/card-grid';
import { EmptyState } from '@/components/ui/empty-state';
import { EntityRow } from '@/components/ui/entity-card';
import { Badge } from '@/components/ui/badge';
import { Plate } from '@/components/portal/portal-primitives';
import { formatShare, useOwnerProperties } from '@/components/portal/portal-owner-data';

/** Propiedades del titular: de una compartida solo se muestra la parte propia, nunca los otros titulares. */
export default function OwnerPropertiesPage() {
  const t = useTranslations();
  const { data, isPending, isError } = useOwnerProperties();

  if (isError) return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;

  return (
    <div>
      <header>
        <p className="eyebrow">{t('portal.owner.brand')}</p>
        <h1 className="h2 mt-2">{t('portal.owner.properties.title')}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">{t('portal.owner.properties.subtitle')}</p>
      </header>
      <div className="mt-4">
        <RowList
          items={data?.items ?? []}
          loading={isPending}
          skeletonCount={3}
          keyOf={(p) => p.id}
          renderItem={(p) => {
            const share = formatShare(p.sharePct);
            return (
              <EntityRow
                label={p.property.label}
                leading={<Plate icon="building" tone="brand" size="md" />}
                title={p.property.label}
                subtitle={[p.property.street && `${p.property.street} ${p.property.number ?? ''}`.trim(), p.property.city].filter(Boolean).join(', ') || undefined}
                meta={
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={p.shared ? 'info' : 'neutral'} dot>
                      {p.shared
                        ? share
                          ? t('portal.owner.properties.shared', { pct: share })
                          : t('portal.owner.properties.sharedNoPct')
                        : t('portal.owner.properties.whole')}
                    </Badge>
                    {p.title && <span className="text-xs text-[var(--color-muted)]">{p.title}</span>}
                  </div>
                }
              />
            );
          }}
          empty={<EmptyState iconName="building" title={t('portal.owner.properties.empty')} subtitle={t('portal.owner.properties.emptySubtitle')} />}
        />
      </div>
    </div>
  );
}
