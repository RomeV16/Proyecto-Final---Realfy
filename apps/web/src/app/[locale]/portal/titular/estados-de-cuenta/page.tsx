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
import { OWNER_PAGE_SIZE, useOwnerStatements, type OwnerStatement } from '@/components/portal/portal-owner-data';
import { formatMoney, formatPeriod } from '@/lib/format';

/** Estados de cuenta emitidos del titular, con su PDF. */
export default function OwnerStatementsPage() {
  const t = useTranslations();
  const [limit, setLimit] = useState(OWNER_PAGE_SIZE);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { data, isPending, isFetching, isError } = useOwnerStatements(limit);

  const handleDownload = async (statement: OwnerStatement) => {
    setDownloadingId(statement.id);
    try {
      await downloadFile(`/portal/titular/estados-de-cuenta/${statement.id}/pdf`, `estado-de-cuenta-${statement.id}.pdf`, { portal: true, preferServerName: true });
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
        <h1 className="h2 mt-2">{t('portal.owner.statements.title')}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">{t('portal.owner.statements.subtitle')}</p>
      </header>
      <div className="mt-4">
        <RowList
          items={items}
          loading={isPending}
          busy={isFetching && !isPending}
          skeletonCount={4}
          keyOf={(s) => s.id}
          renderItem={(s) => {
            const period = formatPeriod(s.period);
            return (
              <EntityRow
                label={period}
                leading={<Plate icon="invoices" tone="brand" size="md" />}
                title={period}
                subtitle={s.currency}
                meta={
                  <Badge variant="success" dot>
                    {t(`ownerAccounts.statuses.${s.status}` as Parameters<typeof t>[0])}
                  </Badge>
                }
                trailing={<EntityRow.Amount value={formatMoney(s.closing, s.currency)} hint={t('portal.owner.statements.closing')} />}
                actions={
                  <EntityRow.Action
                    variant="ghost"
                    icon={downloadingId === s.id ? undefined : 'download'}
                    onClick={() => void handleDownload(s)}
                    disabled={downloadingId === s.id}
                    aria-label={t('portal.owner.statements.downloadPdfFor', { period })}
                  >
                    {downloadingId === s.id && <Spinner className="h-3.5 w-3.5" />}
                    <span className="hidden sm:inline">{t('portal.owner.pdf')}</span>
                  </EntityRow.Action>
                }
              />
            );
          }}
          empty={<EmptyState iconName="invoices" title={t('portal.owner.statements.empty')} subtitle={t('portal.owner.statements.emptySubtitle')} />}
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
