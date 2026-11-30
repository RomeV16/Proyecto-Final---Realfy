'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@/i18n/navigation';
import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';
import { Reveal } from '@/components/ui/reveal';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { DeleteBlockedNotice } from '@/components/ui/blocking-contracts';
import { ErrorNotice } from '@/components/ui/error-notice';
import { LoadFailure } from '@/components/ui/load-failure';
import { ProviderForm } from '@/components/providers/provider-form';
import { formatLocalDate } from '@/lib/format';
import { DeletedNotice } from '@/components/ui/deleted-notice';
import { RestoreButton, type RestoreResult } from '@/components/restore/restore-button';
import { RestoreSummary } from '@/components/restore/restore-summary';
import { toast } from '@/lib/toast';
import { useCan } from '@/lib/permissions';

/* ──────────── Types ──────────── */

interface ProviderProfile {
  id: string;
  rubros: string[];
  coverageZones: string[];
  isActive: boolean;
  notes?: string | null;
}

interface ProviderDetail {
  id: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  cuit?: string | null;
  notes?: string | null;
  isActive: boolean;
  /** Proveedor eliminado (ADR-0020): la ficha se ve, solo para consulta. */
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string } | null;
  providerProfile: ProviderProfile | null;
  createdAt: string;
  updatedAt: string;
}

/* ──────────── Helpers ──────────── */


/* ──────────── Page ──────────── */

export default function ProviderDetailPage() {
  const t = useTranslations('providers');
  const tDetail = useTranslations('providers.detail');
  const tCommon = useTranslations('common');
  const params = useParams();
  const router = useRouter();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const providerId = params.id as string;
  const canManage = useCan('providers.manage');
  const canDelete = useCan('providers.delete');

  const [provider, setProvider] = useState<ProviderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [restored, setRestored] = useState<RestoreResult | null>(null);

  const loadProvider = useCallback(async () => {
    try {
      const data = await apiClient<ProviderDetail>(`/providers/${providerId}`);
      setProvider(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    void loadProvider();
  }, [loadProvider]);

  function retryLoad() {
    setLoading(true);
    void loadProvider();
  }

  /** Pausa o reanuda al proveedor: un proveedor pausado no se ofrece para asignar tickets. */
  async function setActive(active: boolean) {
    setBusy(true);
    setActionError(null);
    try {
      await apiClient(`/providers/${providerId}`, { method: 'PATCH', body: JSON.stringify({ isActive: active }) });
      toast.success(active ? tDetail('resumed') : tDetail('paused'));
      await loadProvider();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setDeleteError(null);
    const ok = await confirm({
      body: tDetail('deleteConfirm'),
      confirmLabel: tCommon('delete'),
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiClient(`/providers/${providerId}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['providers'] });
      toast.success(tDetail('deleted'));
      router.push('/providers');
    } catch (err) {
      setDeleteError(err);
      setBusy(false);
    }
  }

  // Loading
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  // No existe, sin permiso o error de carga (con reintento)
  if (loadError != null || !provider) {
    return (
      <LoadFailure
        error={loadError}
        onRetry={retryLoad}
        iconName="providers"
        notFoundTitle={t('empty.detail')}
        action={
          <Link
            href={'/providers'}
            className="px-4 py-2 rounded-lg border border-[var(--color-border)] text-sm text-[var(--color-text)] hover:bg-[var(--color-surface-sunken)] transition-colors"
          >
            {t('backToList')}
          </Link>
        }
      />
    );
  }

  const profile = provider.providerProfile;
  const deleted = !!provider.deletedAt;
  // Eliminado no es pausado: el perfil conserva su pausa, pero la marca es la de la eliminación.
  const isActive = !deleted && (profile ? profile.isActive : provider.isActive);
  const notes = profile?.notes || provider.notes;
  const fullName = `${provider.firstName} ${provider.lastName}`;
  const initials = `${provider.firstName.charAt(0)}${provider.lastName.charAt(0)}`;

  return (
    <div className="space-y-6 pb-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href={'/providers'}
          className="p-2 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-sunken)] transition-colors"
          aria-label={t('backToList')}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
          </svg>
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--color-text)]">
          {editing ? t('editTitle') : t('detailTitle')}
        </h1>
      </div>

      {editing ? (
        <Reveal>
          <ProviderForm
            mode="edit"
            providerId={provider.id}
            initial={{
              firstName: provider.firstName,
              lastName: provider.lastName,
              email: provider.email ?? '',
              phone: provider.phone ?? '',
              cuit: provider.cuit ?? '',
              rubros: (profile?.rubros ?? []).join(', '),
              coverageZones: (profile?.coverageZones ?? []).join(', '),
              notes: notes ?? '',
            }}
            onSaved={() => {
              setEditing(false);
              void queryClient.invalidateQueries({ queryKey: ['providers'] });
              void loadProvider();
            }}
            onCancel={() => setEditing(false)}
          />
        </Reveal>
      ) : (
      <Reveal className="w-full max-w-2xl space-y-6">
        <DeletedNotice
          deletedAt={provider.deletedAt}
          deletedBy={provider.deletedBy}
          action={
            <RestoreButton
              kind="provider"
              id={provider.id}
              name={fullName}
              variant="primary"
              onRestored={(result) => {
                setRestored(result);
                void queryClient.invalidateQueries({ queryKey: ['providers'] });
                void loadProvider();
              }}
            />
          }
        />
        <RestoreSummary kind="provider" result={restored} onDismiss={() => setRestored(null)} />
        {actionError != null && <ErrorNotice error={actionError} fallback={tDetail('actionError')} />}
        {deleteError != null && <DeleteBlockedNotice error={deleteError} fallback={tDetail('deleteError')} />}
        {/* Summary card */}
        <div className="card-lux p-6">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-lg font-bold shrink-0 uppercase">
              {initials}
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="h2">{fullName}</h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
                    isActive
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-[var(--color-surface-sunken)] text-[var(--color-muted)] border-[var(--color-border)]'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-[var(--color-muted)]'}`} />
                  {deleted ? tDetail('deleted') : isActive ? tDetail('active') : tDetail('inactive')}
                </span>
              </div>

              <div className="flex flex-col gap-1 text-sm">
                {provider.email && deleted ? (
                  <span className="text-[var(--color-text)]">{provider.email}</span>
                ) : provider.email ? (
                  <a href={`mailto:${provider.email}`} className="text-[var(--color-text)] hover:text-brand-600 transition-colors">
                    {provider.email}
                  </a>
                ) : (
                  <span className="text-[var(--color-muted)]">{t('card.noEmail')}</span>
                )}
                {provider.phone && deleted ? (
                  <span className="text-[var(--color-text)]">{provider.phone}</span>
                ) : provider.phone ? (
                  <a href={`tel:${provider.phone}`} className="text-[var(--color-text)] hover:text-brand-600 transition-colors">
                    {provider.phone}
                  </a>
                ) : (
                  <span className="text-[var(--color-muted)]">{t('card.noPhone')}</span>
                )}
              </div>
            </div>
            {!deleted && (canManage || canDelete) && (
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                {canManage && (
                  <Button variant="primary" size="sm" onClick={() => setEditing(true)} disabled={busy}>
                    {tDetail('edit')}
                  </Button>
                )}
                {canManage && (
                  <Button variant="secondary" size="sm" onClick={() => void setActive(!isActive)} disabled={busy}>
                    {isActive ? tDetail('pause') : tDetail('resume')}
                  </Button>
                )}
                {canDelete && (
                  <Button variant="danger" size="sm" onClick={() => void handleDelete()} disabled={busy}>
                    {tCommon('delete')}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Rubros */}
        <div className="card-lux p-6">
          <p className="eyebrow mb-3">{tDetail('rubros')}</p>
          {profile && profile.rubros.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {profile.rubros.map((rubro) => (
                <span
                  key={rubro}
                  className="px-3 py-1.5 rounded-full text-sm bg-brand-50 text-brand-700 border border-brand-200"
                >
                  {rubro}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">{tDetail('noRubros')}</p>
          )}
        </div>

        {/* Coverage zones */}
        <div className="card-lux p-6">
          <p className="eyebrow mb-3">{tDetail('coverageZones')}</p>
          {profile && profile.coverageZones.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {profile.coverageZones.map((zone) => (
                <span
                  key={zone}
                  className="px-3 py-1.5 rounded-full text-sm bg-emerald-50 text-emerald-700 border border-emerald-200"
                >
                  {zone}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">{tDetail('noCoverageZones')}</p>
          )}
        </div>

        {/* Notes */}
        {notes && (
          <div className="card-lux p-6">
            <p className="eyebrow mb-3">{tDetail('notes')}</p>
            <p className="text-sm text-[var(--color-text)] leading-relaxed whitespace-pre-wrap">{notes}</p>
          </div>
        )}

        {/* Metadata */}
        <div className="card-lux p-6 grid grid-cols-2 gap-4">
          <div>
            <p className="micro">{tDetail('createdAt')}</p>
            <p className="text-sm font-medium text-[var(--color-text)] mt-1 first-letter:uppercase">
              {formatLocalDate(provider.createdAt, { day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
          </div>
          <div>
            <p className="micro">{tDetail('updatedAt')}</p>
            <p className="text-sm font-medium text-[var(--color-text)] mt-1 first-letter:uppercase">
              {formatLocalDate(provider.updatedAt, { day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
          </div>
        </div>
      </Reveal>
      )}
    </div>
  );
}
