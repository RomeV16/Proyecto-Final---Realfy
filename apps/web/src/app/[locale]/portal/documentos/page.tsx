'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { downloadFile } from '@/lib/download';
import { toast } from '@/lib/toast';
import { formatDate } from '@/lib/format';
import { formatFileSize } from '@/components/persons/person-documents';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { RowList } from '@/components/ui/card-grid';
import { EmptyState } from '@/components/ui/empty-state';
import { EntityRow } from '@/components/ui/entity-card';
import { Spinner } from '@/components/ui/spinner';
import { Plate } from '@/components/portal/portal-primitives';
import { usePortalDocuments, type PortalDocument } from '@/components/portal/portal-documents';

/**
 * Documentos que la inmobiliaria compartió con la persona (DNI, comprobantes, garantías). Son pocos y solo se
 * descargan: el pedido lleva la sesión del portal, así que el archivo se baja como blob y no se enlaza. El nombre
 * original está cifrado en el archivo: se muestra el tipo y el servidor manda el nombre al descargar.
 */
export default function PortalDocumentsPage() {
  const t = useTranslations();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const { data, isPending, isError } = usePortalDocuments();

  const handleDownload = async (doc: PortalDocument) => {
    setDownloadingId(doc.id);
    try {
      await downloadFile(`/portal/files/${doc.id}`, t(`portal.documents.kinds.${doc.kind}`), { portal: true, preferServerName: true });
    } catch {
      toast.error(t('portal.documents.downloadFailed'));
    } finally {
      setDownloadingId(null);
    }
  };

  if (isError) {
    return <EmptyState iconName="alert" title={t('common.error')} subtitle={t('portal.common.error')} />;
  }

  return (
    <div>
      <header>
        <p className="eyebrow">{t('portal.common.brand')}</p>
        <h1 className="h2 mt-2">{t('portal.documents.title')}</h1>
        <p className="mt-1.5 text-sm text-[var(--color-muted)]">{t('portal.documents.subtitle')}</p>
      </header>

      <div className="mt-5">
        <RowList
          items={data ?? []}
          loading={isPending}
          skeletonCount={3}
          keyOf={(doc) => doc.id}
          renderItem={(doc) => {
            const kind = t(`portal.documents.kinds.${doc.kind}`);
            return (
              <EntityRow
                label={kind}
                leading={
                  <Plate tone="neutral" size="md">
                    <Icon name="contracts" className="h-5 w-5" strokeWidth={1.9} />
                  </Plate>
                }
                title={kind}
                subtitle={t('portal.documents.meta', { date: formatDate(doc.uploadedAt), size: formatFileSize(doc.sizeBytes) })}
                actions={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleDownload(doc)}
                    disabled={downloadingId === doc.id}
                    aria-label={t('portal.documents.downloadFor', { kind })}
                  >
                    {downloadingId === doc.id ? <Spinner /> : <Icon name="download" className="h-4 w-4" strokeWidth={1.9} />}
                    {t('portal.documents.download')}
                  </Button>
                }
              />
            );
          }}
          empty={<EmptyState iconName="contracts" title={t('portal.documents.empty')} subtitle={t('portal.documents.emptySubtitle')} />}
        />
      </div>
    </div>
  );
}
