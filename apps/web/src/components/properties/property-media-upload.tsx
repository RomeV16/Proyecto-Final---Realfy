'use client';

import { useTranslations } from 'next-intl';
import { newRequestId } from '@/lib/money';
import { useState, useRef, useCallback, type DragEvent } from 'react';
import { apiClient } from '@/lib/api-client';
import { useErrorText } from '@/lib/use-error-text';
import { cn } from '@/lib/cn';
import { PhotoImage } from '@/components/properties/photo-image';
import { Badge } from '@/components/ui/badge';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { EmptyState } from '@/components/ui/empty-state';

/* ──────────── Types ──────────── */

interface MediaItem {
  id: string;
  url?: string | null;
  thumbnailUrl?: string | null;
  fileId?: string | null;
  isPrimary: boolean;
  sortOrder: number;
}

interface UploadingFile {
  id: string;
  file: File;
  preview: string;
  error?: string;
}

/** Acepta la lista nueva o una función de la lista actual (como un `setState`). */
type MediaUpdate = MediaItem[] | ((prev: MediaItem[]) => MediaItem[]);

interface PropertyMediaUploadProps {
  propertyId: string;
  media: MediaItem[];
  onMediaChange: (update: MediaUpdate) => void;
  readOnly?: boolean;
}

/** La primera imagen de la lista es la portada y `sortOrder` sigue la posición. */
function normalize(items: MediaItem[]): MediaItem[] {
  return items.map((m, i) => ({ ...m, sortOrder: i, isPrimary: i === 0 }));
}

/* ──────────── Component ──────────── */

export function PropertyMediaUpload({
  propertyId,
  media,
  onMediaChange,
  readOnly = false,
}: PropertyMediaUploadProps) {
  const t = useTranslations('properties.media');
  const confirm = useConfirm();
  const errorText = useErrorText();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<UploadingFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragSourceId, setDragSourceId] = useState<string | null>(null);
  const [error, setError] = useState('');

  /* ── Upload logic ── */

  /**
   * Sube un archivo con el cliente de la API (renueva la sesión si venció y trae el mensaje
   * real del servidor). Se agrega a la lista actual, no a la que había al elegir los archivos.
   */
  const uploadFile = useCallback(async (file: File) => {
    const tempId = `upload-${newRequestId()}`;
    const preview = URL.createObjectURL(file);

    setUploading((prev) => [...prev, { id: tempId, file, preview }]);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const newMedia = await apiClient<MediaItem>(`/properties/${propertyId}/media`, {
        method: 'POST',
        body: formData,
      });

      setUploading((prev) => prev.filter((u) => u.id !== tempId));
      URL.revokeObjectURL(preview);
      onMediaChange((prev) => [...prev, newMedia]);
    } catch (err) {
      const message = errorText(err, t('uploadError'), { apiMessage: false });
      setUploading((prev) => prev.map((u) => (u.id === tempId ? { ...u, error: message } : u)));
    }
  }, [propertyId, onMediaChange, t, errorText]);

  /** Las fotos se suben de a una: así cada una toma su posición y solo la primera es portada. */
  async function uploadInOrder(files: File[]) {
    for (const file of files) await uploadFile(file);
  }

  function handleFiles(files: FileList | null) {
    if (!files) return;
    setError('');
    const valid: File[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) {
        setError(t('invalidType'));
      } else if (file.size > 10 * 1024 * 1024) {
        setError(t('fileTooLarge'));
      } else {
        valid.push(file);
      }
    }
    if (valid.length > 0) void uploadInOrder(valid);
  }

  /* ── Drag-drop zone ── */

  function handleDragEnter(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }
  function handleDragLeave(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }
  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
  }
  function handleDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    handleFiles(e.dataTransfer.files);
  }

  /* ── Actions ── */

  async function handleDelete(mediaId: string) {
    const ok = await confirm({ body: t('deleteConfirm'), confirmLabel: t('delete'), tone: 'danger' });
    if (!ok) return;
    try {
      await apiClient(`/properties/${propertyId}/media/${mediaId}`, { method: 'DELETE' });
      // Si se borra la portada, la siguiente imagen pasa a serlo (igual que en el servidor).
      onMediaChange((prev) => normalize(prev.filter((m) => m.id !== mediaId)));
    } catch (err) {
      setError(errorText(err, t('deleteError')));
    }
  }

  /** Guarda el orden (la primera es la portada) y se queda con lo que dejó el servidor. */
  async function saveOrder(ordered: MediaItem[], previous: MediaItem[]) {
    onMediaChange(normalize(ordered));
    try {
      const saved = await apiClient<MediaItem[]>(`/properties/${propertyId}/media/reorder`, {
        method: 'PATCH',
        body: JSON.stringify({ mediaIds: ordered.map((m) => m.id) }),
      });
      if (Array.isArray(saved)) onMediaChange(saved);
    } catch (err) {
      onMediaChange(previous);
      setError(errorText(err, t('reorderError')));
    }
  }

  async function handleSetPrimary(mediaId: string) {
    const current = [...media].sort((a, b) => a.sortOrder - b.sortOrder);
    const chosen = current.find((m) => m.id === mediaId);
    if (!chosen) return;
    await saveOrder([chosen, ...current.filter((m) => m.id !== mediaId)], media);
  }

  /** Mueve una foto una posición (alternativa al arrastre, que no sirve con teclado ni en el celular). */
  async function handleMove(mediaId: string, delta: -1 | 1) {
    const current = [...media].sort((a, b) => a.sortOrder - b.sortOrder);
    const from = current.findIndex((m) => m.id === mediaId);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= current.length) return;
    const [moved] = current.splice(from, 1);
    current.splice(to, 0, moved);
    await saveOrder(current, media);
  }

  function dismissUploadError(uploadId: string) {
    setUploading((prev) => prev.filter((u) => u.id !== uploadId));
  }

  /* ── Reorder via drag ── */

  function handleMediaDragStart(mediaId: string) {
    setDragSourceId(mediaId);
  }

  async function handleMediaDrop(targetId: string) {
    if (!dragSourceId || dragSourceId === targetId) {
      setDragSourceId(null);
      return;
    }
    const items = [...media].sort((a, b) => a.sortOrder - b.sortOrder);
    const srcIdx = items.findIndex((m) => m.id === dragSourceId);
    const tgtIdx = items.findIndex((m) => m.id === targetId);
    setDragSourceId(null);
    if (srcIdx === -1 || tgtIdx === -1) return;

    const [moved] = items.splice(srcIdx, 1);
    items.splice(tgtIdx, 0, moved);
    await saveOrder(items, media);
  }

  /* ── Render ── */

  const sortedMedia = [...media].sort((a, b) => a.sortOrder - b.sortOrder);
  const primaryId = sortedMedia.find((m) => m.isPrimary)?.id ?? sortedMedia[0]?.id;
  const isEmpty = sortedMedia.length === 0 && uploading.length === 0;

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[color-mix(in_oklab,var(--color-danger)_28%,var(--color-border))] bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-surface))] px-3 py-2.5 text-sm text-[color-mix(in_oklab,var(--color-danger)_75%,var(--color-text))]">
          <span className="flex min-w-0 items-center gap-2">
            <Icon name="alert" className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span className="truncate">{error}</span>
          </span>
          <button
            onClick={() => setError('')}
            className="shrink-0 rounded-full p-1 text-current/70 transition-colors hover:bg-black/5"
            aria-label={t('dismiss')}
          >
            <Icon name="close" className="h-3.5 w-3.5" strokeWidth={2.25} />
          </button>
        </div>
      )}

      {/* Drop zone */}
      {!readOnly && (
        <div
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={cn(
            'relative flex flex-col items-center justify-center gap-3 rounded-[var(--radius-2xl)] border-2 border-dashed px-6 py-8 cursor-pointer transition-all duration-200',
            dragOver
              ? 'border-[var(--color-brand-400)] bg-[color-mix(in_oklab,var(--color-brand-500)_8%,var(--color-surface))] scale-[1.01]'
              : 'border-[var(--color-border)] bg-[var(--color-bg)] hover:border-[var(--color-brand-300)] hover:bg-[color-mix(in_oklab,var(--color-brand-500)_4%,var(--color-bg))]',
          )}
        >
          <div
            className={cn(
              'flex h-12 w-12 items-center justify-center rounded-[var(--radius-xl)] transition-colors',
              dragOver
                ? 'bg-[var(--color-brand-100)] text-[var(--color-brand-600)]'
                : 'bg-[var(--color-surface)] text-[var(--color-muted)]',
            )}
          >
            <Icon name="image" className="h-6 w-6" strokeWidth={1.5} />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-[var(--color-text)]">{t('dropOrClick')}</p>
            <p className="mt-1 text-xs text-[var(--color-muted)]">{t('formats')}</p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
        </div>
      )}

      {/* Uploading files — skeleton tiles with per-file progress */}
      {uploading.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {uploading.map((u) => (
            <div
              key={u.id}
              className="relative aspect-[4/3] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-bg)]"
            >
              {!u.error && <div className="absolute inset-0 skeleton" aria-hidden="true" />}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={u.preview}
                alt=""
                className={cn('h-full w-full object-cover transition-opacity', u.error ? 'opacity-30' : 'opacity-60')}
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/10 p-2">
                {u.error ? (
                  <>
                    <Icon name="alert" className="h-5 w-5 text-white drop-shadow" strokeWidth={2} />
                    <span className="text-center text-[10px] leading-tight text-white drop-shadow">{u.error}</span>
                    <button
                      onClick={() => dismissUploadError(u.id)}
                      className="mt-0.5 text-[11px] font-medium text-white underline underline-offset-2"
                    >
                      {t('dismiss')}
                    </button>
                  </>
                ) : (
                  <span className="w-9/12 max-w-[8rem]" role="status" aria-label={t('uploading')}>
                    <span className="block h-1 w-full overflow-hidden rounded-full bg-white/30">
                      <span className="block h-full w-1/2 animate-pulse rounded-full bg-white" />
                    </span>
                  </span>
                )}
              </div>
              {/* Truncated filename chip anchors the tile even while it's a plain preview */}
              {!u.error && (
                <span className="absolute bottom-1.5 left-1.5 right-1.5 truncate rounded-full bg-black/45 px-2 py-0.5 text-center text-[10px] text-white backdrop-blur-sm">
                  {u.file.name}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Gallery — primary tile dominant, rest in a tidy grid */}
      {sortedMedia.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {sortedMedia.map((m, index) => {
            const isPrimary = m.id === primaryId;
            return (
              <div
                key={m.id}
                draggable={!readOnly}
                onDragStart={() => handleMediaDragStart(m.id)}
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void handleMediaDrop(m.id); }}
                className={cn(
                  'group relative overflow-hidden rounded-[var(--radius-lg)] bg-[var(--color-bg)] transition-all duration-150',
                  isPrimary
                    ? 'col-span-2 row-span-2 aspect-[4/3] ring-2 ring-[var(--color-brand-400)] ring-offset-1 ring-offset-[var(--color-surface)] sm:aspect-[16/11]'
                    : 'aspect-[4/3] border border-[var(--color-border)]',
                  !readOnly && 'cursor-grab active:cursor-grabbing',
                  dragSourceId === m.id && 'opacity-40',
                )}
              >
                <PhotoImage
                  photo={m}
                  variant="thumb"
                  alt=""
                  fallback={
                    <div className="flex h-full w-full items-center justify-center bg-[var(--color-bg)] text-[var(--color-muted)]">
                      <Icon name="image" className="h-6 w-6" strokeWidth={1.5} />
                    </div>
                  }
                />

                {/* Primary badge */}
                {isPrimary && (
                  <div className="absolute left-2 top-2 z-[1]">
                    <Badge onCover>
                      <svg className="h-3 w-3" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                      </svg>
                      {t('primaryBadge')}
                    </Badge>
                  </div>
                )}

                {/* Hover actions */}
                {!readOnly && (
                  <div className="absolute inset-0 z-[1] flex items-center justify-center gap-2 bg-black/0 opacity-0 transition-all duration-200 group-hover:bg-black/30 group-hover:opacity-100 focus-within:bg-black/30 focus-within:opacity-100">
                    {index > 0 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void handleMove(m.id, -1); }}
                        title={t('moveEarlier')}
                        aria-label={t('moveEarlier')}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
                      >
                        <Icon name="arrowLeft" className="h-4 w-4" strokeWidth={2} />
                      </button>
                    )}
                    {index < sortedMedia.length - 1 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void handleMove(m.id, 1); }}
                        title={t('moveLater')}
                        aria-label={t('moveLater')}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
                      >
                        <Icon name="arrowRight" className="h-4 w-4" strokeWidth={2} />
                      </button>
                    )}
                    {!isPrimary && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void handleSetPrimary(m.id); }}
                        title={t('setPrimary')}
                        aria-label={t('setPrimary')}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-amber-500 shadow-sm transition-colors hover:bg-amber-50"
                      >
                        <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                        </svg>
                      </button>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); void handleDelete(m.id); }}
                      title={t('delete')}
                      aria-label={t('delete')}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-red-500 shadow-sm transition-colors hover:bg-red-50"
                    >
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Empty — only surfaced read-only; editable mode already has the drop zone as its CTA */}
      {isEmpty && readOnly && (
        <EmptyState variant="filtered" iconName="image" title={t('noImages')} />
      )}
    </div>
  );
}
