'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { PersonDocumentKind, PortalAudience } from '@realfy/shared';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { downloadFile } from '@/lib/download';
import { formatLocalDate } from '@/lib/format';
import { EntityRow } from '@/components/ui/entity-card';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { Select } from '@/components/ui/select';

/** Un documento de la ficha como lo devuelve la API: el archivo vive cifrado y solo se abre por `/files/:id`. */
export interface PersonDocument {
  id: string;
  kind: PersonDocumentKind;
  mimeType: string;
  /** Tamaño en bytes (la API puede no tenerlo). */
  sizeBytes?: number | null;
  uploadedAt: string;
  /** Archivo del almacén cifrado; nulo en un documento anterior, que conserva su nombre y su enlace. */
  fileId?: string | null;
  fileName?: string | null;
  url?: string | null;
  sharedWith?: PortalAudience[];
  /** Si el rol de quien mira puede abrir el archivo (la API lo decide de nuevo al abrirlo). */
  canOpen?: boolean;
}

export function formatFileSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const KINDS = Object.values(PersonDocumentKind);
const AUDIENCES = Object.values(PortalAudience);

interface Props {
  personId: string;
  documents: PersonDocument[];
  onDocumentsChange: (docs: PersonDocument[]) => void;
  /** Puede subir, cambiar y eliminar (los mismos roles que la API). */
  canEdit: boolean;
  /** Puede abrir los archivos (`persons.files`): solo entonces puede compartirlos con el portal. */
  canShare: boolean;
}

/**
 * Documentos de una persona (ADR-0024). Cada uno lleva su tipo y, si se comparte, con quién del portal. El archivo se
 * descarga con la sesión por la API; no hay enlaces al almacenamiento. Quien no puede abrir los archivos ve tipo,
 * tamaño y fecha. Los documentos anteriores al almacén cifrado conservan su nombre y su enlace hasta que se migren.
 */
export function PersonDocuments({ personId, documents, onDocumentsChange, canEdit, canShare }: Props) {
  const t = useTranslations('persons.documents');
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [kind, setKind] = useState<PersonDocumentKind>(PersonDocumentKind.Otro);
  const [shareOnUpload, setShareOnUpload] = useState<PortalAudience[]>([]);

  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiRequestError ? err : fallback);
  const replace = (doc: PersonDocument) => onDocumentsChange(documents.map((d) => (d.id === doc.id ? { ...d, ...doc } : d)));

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('kind', kind);
      if (shareOnUpload.length) formData.append('sharedWith', shareOnUpload.join(','));
      // El cliente de la API renueva la sesión si venció y devuelve el motivo real del rechazo.
      const res = await apiClient<PersonDocument>(`/persons/${personId}/documents`, { method: 'POST', body: formData });
      onDocumentsChange([...documents, res]);
    } catch (err) {
      fail(err, t('uploadError'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDelete(docId: string) {
    const ok = await confirm({ body: t('deleteConfirm'), confirmLabel: t('delete'), tone: 'danger' });
    if (!ok) return;
    setBusyId(docId);
    setError(null);
    try {
      await apiClient(`/persons/${personId}/documents/${docId}`, { method: 'DELETE' });
      onDocumentsChange(documents.filter((d) => d.id !== docId));
    } catch (err) {
      fail(err, t('deleteError'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleChange(doc: PersonDocument, body: { kind?: PersonDocumentKind; sharedWith?: PortalAudience[] }) {
    setBusyId(doc.id);
    setError(null);
    try {
      const updated = await apiClient<PersonDocument>(`/persons/${personId}/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      replace(updated);
    } catch (err) {
      fail(err, t('updateError'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownload(doc: PersonDocument) {
    setBusyId(doc.id);
    setError(null);
    try {
      await downloadFile(`/files/${doc.fileId}`, t(`kinds.${doc.kind}`), { preferServerName: true });
    } catch (err) {
      fail(err, t('downloadError'));
    } finally {
      setBusyId(null);
    }
  }

  const toggle = (list: PortalAudience[], audience: PortalAudience) =>
    list.includes(audience) ? list.filter((a) => a !== audience) : [...list, audience];

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5">
      <h3 className="text-base font-semibold text-slate-900 pb-2 mb-4 border-b border-slate-100">{t('title')}</h3>

      {error != null && <ErrorNotice error={error} className="mb-3" />}

      {documents.length === 0 ? (
        <p className="text-sm text-slate-400 mb-4">{t('noDocuments')}</p>
      ) : (
        <div className="space-y-2.5 mb-4">
          {documents.map((doc) => {
            const stored = !!doc.fileId;
            const shared = doc.sharedWith ?? [];
            const title = stored ? t(`kinds.${doc.kind}`) : (doc.fileName ?? t(`kinds.${doc.kind}`));
            return (
              <EntityRow
                key={doc.id}
                leading={
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-full"
                    style={{ backgroundColor: 'color-mix(in oklab, var(--color-info) 14%, var(--color-surface))', color: 'var(--color-info)' }}
                  >
                    <Icon name="contracts" className="h-5 w-5" strokeWidth={1.9} />
                  </span>
                }
                title={
                  !stored && doc.url ? (
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="relative z-[2] truncate transition-colors hover:text-[var(--color-brand-600)]"
                    >
                      {title}
                    </a>
                  ) : (
                    title
                  )
                }
                subtitle={`${formatFileSize(doc.sizeBytes)} · ${formatLocalDate(doc.uploadedAt, 'numeric')}${
                  shared.length ? ` · ${t('sharedWith', { who: shared.map((a) => t(`audiences.${a}`)).join(', ') })}` : ''
                }`}
                meta={
                  canEdit && stored ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <Select
                        aria-label={t('kind')}
                        value={doc.kind}
                        disabled={busyId === doc.id}
                        onChange={(e) => void handleChange(doc, { kind: e.target.value as PersonDocumentKind })}
                        className="!w-auto !py-1 text-xs"
                      >
                        {KINDS.map((k) => (
                          <option key={k} value={k}>
                            {t(`kinds.${k}`)}
                          </option>
                        ))}
                      </Select>
                      {canShare &&
                        AUDIENCES.map((a) => (
                          <label key={a} className="flex items-center gap-1.5 text-xs text-slate-600">
                            <input
                              type="checkbox"
                              checked={shared.includes(a)}
                              disabled={busyId === doc.id}
                              onChange={() => void handleChange(doc, { sharedWith: toggle(shared, a) })}
                            />
                            {t('shareWith', { who: t(`audiences.${a}`) })}
                          </label>
                        ))}
                    </div>
                  ) : undefined
                }
                actions={
                  <>
                    {stored && doc.canOpen && (
                      <EntityRow.Action icon="download" variant="ghost" disabled={busyId === doc.id} onClick={() => void handleDownload(doc)}>
                        {t('download')}
                      </EntityRow.Action>
                    )}
                    {!stored && doc.url && (
                      <EntityRow.Action href={doc.url} icon="download" variant="ghost" className="hidden sm:inline-flex">
                        {t('download')}
                      </EntityRow.Action>
                    )}
                    {canEdit && (
                      <EntityRow.Action
                        variant="quiet"
                        disabled={busyId === doc.id}
                        onClick={() => void handleDelete(doc.id)}
                        title={t('delete')}
                        className="text-[var(--color-danger)] hover:bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-surface))]"
                      >
                        {t('delete')}
                      </EntityRow.Action>
                    )}
                  </>
                }
              />
            );
          })}
        </div>
      )}

      {canEdit && (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              {t('kind')}
              <Select
                aria-label={t('kind')}
                value={kind}
                onChange={(e) => setKind(e.target.value as PersonDocumentKind)}
                className="!w-auto !py-1 text-xs"
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </label>
            {canShare &&
              AUDIENCES.map((a) => (
                <label key={a} className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={shareOnUpload.includes(a)} onChange={() => setShareOnUpload(toggle(shareOnUpload, a))} />
                  {t('shareWith', { who: t(`audiences.${a}`) })}
                </label>
              ))}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
            id="doc-upload"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-dashed border-slate-300 text-sm text-slate-600 hover:border-brand-400 hover:text-brand-600 hover:bg-brand-50/50 transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
            </svg>
            {uploading ? '...' : t('upload')}
          </button>
          <p className="text-xs text-slate-400 mt-1.5">{t('uploadHint')}</p>
        </div>
      )}
    </div>
  );
}
