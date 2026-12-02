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
import { OWNER_PAGE_SIZE } from '@/components/portal/portal-owner-data';
import { formatPeriod } from '@/lib/format';

/** Encabezado común de las pantallas del portal del titular. */
export function OwnerPageHeader({ title, subtitle }: Readonly<{ title: string; subtitle: string }>) {
  const t = useTranslations();
  return (
    <header>
      <p className="eyebrow">{t('portal.owner.brand')}</p>
      <h1 className="h2 mt-2">{title}</h1>
      <p className="mt-1.5 text-sm text-[var(--color-muted)]">{subtitle}</p>
    </header>
  );
}

/** Pantalla de error común de las pantallas del portal del titular. */
export function OwnerPageError() {
  const t = useTranslations();
  return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;
}

interface PdfListQuery<T> {
  data?: { items: T[]; total: number };
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
}

interface OwnerPdfListPageProps<T extends { id: string; period: string }> {
  /** Clave de textos bajo `portal.owner.` (title, subtitle, empty, emptySubtitle, downloadPdfFor). */
  scope: 'statements' | 'renditions';
  useItems: (limit: number) => PdfListQuery<T>;
  pdfPath: (item: T) => string;
  fileName: (item: T) => string;
  downloadOptions: { portal: true; preferServerName?: boolean };
  plateTone: 'brand' | 'neutral';
  badgeVariant: 'success' | 'neutral';
  subtitleOf: (item: T) => string | undefined;
  statusOf: (item: T) => string;
  amountOf: (item: T) => { value: string; hint: string };
}

/** Listado paginado de documentos con PDF del titular (estados de cuenta y rendiciones). */
export function OwnerPdfListPage<T extends { id: string; period: string }>(props: Readonly<OwnerPdfListPageProps<T>>) {
  const { scope, useItems, pdfPath, fileName, downloadOptions, plateTone, badgeVariant, subtitleOf, statusOf, amountOf } = props;
  const t = useTranslations();
  const [limit, setLimit] = useState(OWNER_PAGE_SIZE);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { data, isPending, isFetching, isError } = useItems(limit);

  const handleDownload = async (item: T) => {
    setDownloadingId(item.id);
    try {
      await downloadFile(pdfPath(item), fileName(item), downloadOptions);
    } catch {
      toast.error(t('common.downloadFailed'));
    } finally {
      setDownloadingId(null);
    }
  };

  if (isError) return <OwnerPageError />;

  const items = data?.items ?? [];
  const text = (key: string, values?: Record<string, string>) => t(`portal.owner.${scope}.${key}` as Parameters<typeof t>[0], values);
  return (
    <div>
      <OwnerPageHeader title={text('title')} subtitle={text('subtitle')} />
      <div className="mt-4">
        <RowList
          items={items}
          loading={isPending}
          busy={isFetching && !isPending}
          skeletonCount={4}
          keyOf={(item) => item.id}
          renderItem={(item) => {
            const period = formatPeriod(item.period);
            const amount = amountOf(item);
            const downloading = downloadingId === item.id;
            return (
              <EntityRow
                label={period}
                leading={<Plate icon="invoices" tone={plateTone} size="md" />}
                title={period}
                subtitle={subtitleOf(item)}
                meta={
                  <Badge variant={badgeVariant} dot>
                    {statusOf(item)}
                  </Badge>
                }
                trailing={<EntityRow.Amount value={amount.value} hint={amount.hint} />}
                actions={
                  <EntityRow.Action
                    variant="ghost"
                    icon={downloading ? undefined : 'download'}
                    onClick={() => void handleDownload(item)}
                    disabled={downloading}
                    aria-label={text('downloadPdfFor', { period })}
                  >
                    {downloading && <Spinner className="h-3.5 w-3.5" />}
                    <span className="hidden sm:inline">{t('portal.owner.pdf')}</span>
                  </EntityRow.Action>
                }
              />
            );
          }}
          empty={<EmptyState iconName="invoices" title={text('empty')} subtitle={text('emptySubtitle')} />}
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

