'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { downloadFile } from '@/lib/download';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { RowList } from '@/components/ui/card-grid';
import { EntityRow } from '@/components/ui/entity-card';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { Plate } from '@/components/portal/portal-primitives';
import { OWNER_PAGE_SIZE, useOwnerRenditions, type OwnerRendition } from '@/components/portal/portal-owner-data';
import { formatMoney, formatPeriod } from '@/lib/format';

/** Rendiciones anteriores del titular (las que reemplazó el estado de cuenta), con su PDF. */
export default function OwnerRenditionsPage() {
  const t = useTranslations();
  const [limit, setLimit] = useState(OWNER_PAGE_SIZE);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { data, isPending, isFetching, isError } = useOwnerRenditions(limit);

  const handleDownload = async (rendition: OwnerRendition) => {
    setDownloadingId(rendition.id);
    try {
      await downloadFile(`/portal/titular/rendiciones/${rendition.id}/pdf`, `rendicion-${rendition.id}.pdf`, { portal: true });
    } catch {
      toast.error(t('common.downloadFailed'));
    } finally {
      setDownloadingId(null);
    }
  };

  if (isError) return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;

  const items = data?.items ?? [];
  return (
    <div>
      <header>
        <p className="eyebrow">{t('portal.owner.brand')}</p>
        <h1 className="h2 mt-2">{t('portal.owner.renditions.title')}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">{t('portal.owner.renditions.subtitle')}</p>
      </header>
      <div className="mt-4">
        <RowList
          items={items}
          loading={isPending}
          busy={isFetching && !isPending}
          skeletonCount={4}
          keyOf={(r) => r.id}
          renderItem={(r) => {
            const period = formatPeriod(r.period);
            return (
              <EntityRow
                label={period}
                leading={<Plate icon="invoices" tone="neutral" size="md" />}
                title={period}
                subtitle={r.property?.label}
                meta={
                  <Badge variant="neutral" dot>
                    {t(`renditions.statuses.${r.status}` as Parameters<typeof t>[0])}
                  </Badge>
                }
                trailing={<EntityRow.Amount value={formatMoney(r.netDeposit, r.currency)} hint={t('portal.owner.renditions.net')} />}
                actions={
                  <EntityRow.Action
                    variant="ghost"
                    icon={downloadingId === r.id ? undefined : 'download'}
                    onClick={() => void handleDownload(r)}
                    disabled={downloadingId === r.id}
                    aria-label={t('portal.owner.renditions.downloadPdfFor', { period })}
                  >
                    {downloadingId === r.id && <Spinner className="h-3.5 w-3.5" />}
                    <span className="hidden sm:inline">{t('portal.owner.pdf')}</span>
                  </EntityRow.Action>
                }
              />
            );
          }}
          empty={<EmptyState iconName="invoices" title={t('portal.owner.renditions.empty')} subtitle={t('portal.owner.renditions.emptySubtitle')} />}
        />
      </div>
      {data && items.length < data.total && (
        <div className="mt-5 flex justify-center">
          <Button variant="secondary" onClick={() => setLimit((l) => l + OWNER_PAGE_SIZE)} disabled={isFetching}>
            {t('portal.owner.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
