'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { TicketPriority, TICKET_IMAGE_TYPES, TICKET_IMAGE_MAX_BYTES } from '@realfy/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Reveal } from '@/components/ui/reveal';
import { Spinner } from '@/components/ui/spinner';
import { formatDate } from '@/lib/format';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';
import { roleLabels } from '@/lib/user-roles';
import { useErrorText } from '@/lib/use-error-text';

interface CategoryOption {
  id: string;
  name: string;
}

interface UserOption {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  /** Todos sus roles (la API los manda desde los roles múltiples). */
  roles?: string[];
}

interface ContractOption {
  id: string;
  status: string;
  startDate?: string;
  endDate?: string;
}

interface CreatedTicket {
  id: string;
}

interface PhotoDraft {
  file: File;
  previewUrl: string | null;
}

const MAX_PHOTOS = 5;

const selectClass =
  'h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 text-sm text-[var(--color-text)] hover:border-[var(--color-slate-400)] focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)] transition-[border-color,box-shadow] duration-300';

function previewOf(file: File): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
}

export default function NewTicketPage() {
  const t = useTranslations('tickets');
  const errorText = useErrorText();
  const tRoles = useTranslations('users.roles');
  const tContract = useTranslations('contracts.statuses');
  const locale = useLocale();
  const router = useRouter();

  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsFailed, setOptionsFailed] = useState(false);

  const [property, setProperty] = useState<PickerProperty | null>(null);
  const [contracts, setContracts] = useState<ContractOption[]>([]);
  const [contractId, setContractId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [assignedToUserId, setAssignedToUserId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<string>(TicketPriority.Media);
  const [visibleToTenant, setVisibleToTenant] = useState(false);
  const [photos, setPhotos] = useState<PhotoDraft[]>([]);
  const [photoError, setPhotoError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [titleError, setTitleError] = useState('');
  const [propertyError, setPropertyError] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [pendingPhotos, setPendingPhotos] = useState<PhotoDraft[]>([]);
  const [retrying, setRetrying] = useState(false);

  const loadOptions = useCallback(async () => {
    setLoadingOptions(true);
    setOptionsFailed(false);
    try {
      const [cats, assignable] = await Promise.all([
        apiClient<CategoryOption[]>('/ticket-categories'),
        apiClient<UserOption[]>('/tickets/assignable-users'),
      ]);
      setCategories(Array.isArray(cats) ? cats : []);
      setUsers(Array.isArray(assignable) ? assignable : []);
    } catch {
      setOptionsFailed(true);
    } finally {
      setLoadingOptions(false);
    }
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  // Los contratos se ofrecen según la propiedad elegida.
  useEffect(() => {
    setContractId('');
    setContracts([]);
    if (!property) return;
    let active = true;
    void (async () => {
      try {
        const res = await apiClient<{ items: ContractOption[] }>(
          `/contracts?propertyId=${encodeURIComponent(property.id)}&limit=50`,
        );
        if (active) setContracts(res.items ?? []);
      } catch {
        if (active) setContracts([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [property]);

  function addPhotos(list: FileList | null) {
    if (!list) return;
    setPhotoError('');
    const next = [...photos];
    for (const file of Array.from(list)) {
      if (!TICKET_IMAGE_TYPES.includes(file.type)) {
        setPhotoError(t('form.photosType', { name: file.name }));
        continue;
      }
      if (file.size > TICKET_IMAGE_MAX_BYTES) {
        setPhotoError(t('form.photosSize', { name: file.name }));
        continue;
      }
      if (next.length >= MAX_PHOTOS) {
        setPhotoError(t('form.photosMax', { max: MAX_PHOTOS }));
        break;
      }
      next.push({ file, previewUrl: previewOf(file) });
    }
    setPhotos(next);
  }

  function removePhoto(index: number) {
    const removed = photos[index];
    if (removed?.previewUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(removed.previewUrl);
    setPhotos(photos.filter((_, i) => i !== index));
    setPhotoError('');
  }

  /** La API recibe cada foto como adjunto de un comentario; devuelve las que no se pudieron subir. */
  async function uploadPhotos(ticketId: string, list: PhotoDraft[]): Promise<PhotoDraft[]> {
    const failed: PhotoDraft[] = [];
    for (const photo of list) {
      try {
        const body = new FormData();
        body.append('file', photo.file);
        // El servidor las guarda con la visibilidad del ticket y sin avisar al inquilino por cada una.
        await apiClient(`/tickets/${ticketId}/photos`, { method: 'POST', body });
      } catch {
        failed.push(photo);
      }
    }
    return failed;
  }

  /** Reintenta solo las fotos que fallaron, sobre el ticket ya creado. */
  async function handleRetryPhotos() {
    if (!createdId) return;
    setRetrying(true);
    const failed = await uploadPhotos(createdId, pendingPhotos);
    setRetrying(false);
    if (failed.length === 0) {
      router.push(`/tickets/${createdId}`);
      return;
    }
    setPendingPhotos(failed);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setTitleError('');
    setPropertyError('');

    let invalid = false;
    if (!title.trim()) {
      setTitleError(t('form.titleRequired'));
      invalid = true;
    }
    if (!property) {
      setPropertyError(t('form.propertyRequired'));
      invalid = true;
    }
    if (invalid || !property) return;

    setSubmitting(true);
    let ticket: CreatedTicket;
    try {
      const payload: Record<string, unknown> = {
        propertyId: property.id,
        title: title.trim(),
        priority,
        visibleToTenant,
      };
      if (categoryId) payload.categoryId = categoryId;
      if (assignedToUserId) payload.assignedToUserId = assignedToUserId;
      if (contractId) payload.contractId = contractId;
      if (description.trim()) payload.description = description.trim();

      ticket = await apiClient<CreatedTicket>('/tickets', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      setError(errorText(err, t('form.error')));
      setSubmitting(false);
      return;
    }

    const failed = await uploadPhotos(ticket.id, photos);
    if (failed.length > 0) {
      setCreatedId(ticket.id);
      setPendingPhotos(failed);
      setSubmitting(false);
      return;
    }
    router.push(`/tickets/${ticket.id}`);
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href={'/tickets'}
          className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          aria-label={t('backToList')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <div>
          <p className="eyebrow">{t('form.eyebrow')}</p>
          <h1 className="h2">{t('newTicket')}</h1>
        </div>
      </div>

      <Reveal>
        <form onSubmit={handleSubmit} className="card-lux p-6 space-y-5">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              {error}
            </div>
          )}

          {createdId && (
            <div role="alert" className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm space-y-2">
              <p>{t('form.photosFailed', { count: pendingPhotos.length })}</p>
              <div className="flex gap-2">
                <Button type="button" variant="primary" size="sm" disabled={retrying} aria-busy={retrying} onClick={() => void handleRetryPhotos()}>
                  {retrying ? t('form.retryingPhotos') : t('form.retryPhotos')}
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => router.push(`/tickets/${createdId}`)}>
                  {t('form.goToTicket')}
                </Button>
              </div>
            </div>
          )}

          {loadingOptions && (
            <div className="flex items-center gap-3 text-sm text-slate-500 py-4">
              <Spinner /> {t('form.loadingOptions')}
            </div>
          )}

          {optionsFailed && !loadingOptions && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm space-y-2">
              <p>{t('form.optionsError')}</p>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadOptions()}>
                {t('detail.retry')}
              </Button>
            </div>
          )}

          {/* Title */}
          <Input
            label={`${t('form.title')} *`}
            placeholder={t('form.titlePlaceholder')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            error={titleError || undefined}
            maxLength={500}
          />

          {/* Property */}
          <PropertyPicker
            label={t('form.property')}
            value={property}
            onChange={setProperty}
            error={propertyError || undefined}
            disabled={submitting || Boolean(createdId)}
            required
          />

          {/* Contract */}
          {property && (
            <div className="flex flex-col gap-1">
              <label htmlFor="ticket-contract" className="text-[0.8rem] font-medium text-[var(--color-text)]">
                {t('form.contract')}
              </label>
              <select
                id="ticket-contract"
                value={contractId}
                onChange={(e) => setContractId(e.target.value)}
                className={selectClass}
              >
                <option value="">{t('form.contractAuto')}</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {[
                      tContract.has(c.status) ? tContract(c.status) : c.status,
                      c.startDate ? formatDate(c.startDate, 'numeric', locale) : '',
                      c.endDate ? formatDate(c.endDate, 'numeric', locale) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
              <p className="text-xs text-[var(--color-muted)]">{t('form.contractHint')}</p>
            </div>
          )}

          {/* Category */}
          <div className="flex flex-col gap-1">
            <label htmlFor="ticket-category" className="text-[0.8rem] font-medium text-[var(--color-text)]">
              {t('form.category')}
            </label>
            <select
              id="ticket-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className={selectClass}
            >
              <option value="">{t('form.categoryPlaceholder')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Assignee */}
          <div className="flex flex-col gap-1">
            <label htmlFor="ticket-assignee" className="text-[0.8rem] font-medium text-[var(--color-text)]">
              {t('form.assignedTo')}
            </label>
            <select
              id="ticket-assignee"
              value={assignedToUserId}
              onChange={(e) => setAssignedToUserId(e.target.value)}
              className={selectClass}
            >
              <option value="">{t('form.assignedToPlaceholder')}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.firstName} {u.lastName} · {roleLabels(u, tRoles).join(', ')}
                </option>
              ))}
            </select>
          </div>

          {/* Priority */}
          <div className="flex flex-col gap-1">
            <label htmlFor="ticket-priority" className="text-[0.8rem] font-medium text-[var(--color-text)]">
              {t('form.priority')}
            </label>
            <select
              id="ticket-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className={selectClass}
            >
              {Object.values(TicketPriority).map((p) => (
                <option key={p} value={p}>
                  {t(`priorities.${p}`)}
                </option>
              ))}
            </select>
          </div>

          {/* Description */}
          <div className="flex flex-col gap-1">
            <label htmlFor="ticket-description" className="text-[0.8rem] font-medium text-[var(--color-text)]">
              {t('form.description')}
            </label>
            <textarea
              id="ticket-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('form.descriptionPlaceholder')}
              rows={5}
              maxLength={10000}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-muted)] hover:border-[var(--color-slate-400)] focus:outline-none focus:border-brand-500 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)] transition-[border-color,box-shadow] duration-300 resize-y"
            />
          </div>

          {/* Visibility */}
          <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
            <input
              type="checkbox"
              checked={visibleToTenant}
              onChange={(e) => setVisibleToTenant(e.target.checked)}
              className="mt-1"
            />
            <span>
              {t('form.visibleToTenant')}
              <span className="block micro text-[var(--color-muted)]">{t('form.visibleToTenantHint')}</span>
            </span>
          </label>

          {/* Photos */}
          <div className="flex flex-col gap-2">
            <label htmlFor="ticket-photos" className="text-[0.8rem] font-medium text-[var(--color-text)]">
              {t('form.photos')}
            </label>
            <input
              id="ticket-photos"
              type="file"
              accept={TICKET_IMAGE_TYPES.join(',')}
              multiple
              disabled={submitting || photos.length >= MAX_PHOTOS}
              onChange={(e) => {
                addPhotos(e.target.files);
                e.target.value = '';
              }}
              className="block w-full text-sm text-[var(--color-muted)]"
            />
            <p className="text-xs text-[var(--color-muted)]">{t('form.photosHint', { max: MAX_PHOTOS })}</p>
            {photoError && (
              <p role="alert" className="text-xs text-[var(--color-danger)]">
                {photoError}
              </p>
            )}
            {photos.length > 0 && (
              <ul className="flex flex-wrap gap-3">
                {photos.map((p, i) => (
                  <li key={`${p.file.name}-${i}`} className="relative">
                    {p.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.previewUrl}
                        alt={p.file.name}
                        className="h-20 w-20 rounded-lg border border-[var(--color-border)] object-cover"
                      />
                    ) : (
                      <span className="flex h-20 w-20 items-center justify-center rounded-lg border border-[var(--color-border)] p-1 text-center text-[10px] break-all">
                        {p.file.name}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => removePhoto(i)}
                      disabled={submitting}
                      aria-label={t('form.photoRemove', { name: p.file.name })}
                      className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-xs shadow-sm"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3 pt-2">
            <Button type="submit" variant="primary" disabled={submitting || Boolean(createdId)}>
              {submitting ? t('form.creating') : t('form.submit')}
            </Button>
            <Link href={'/tickets'}>
              <Button type="button" variant="ghost">
                {t('form.cancel')}
              </Button>
            </Link>
          </div>
        </form>
      </Reveal>
    </div>
  );
}
