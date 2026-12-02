'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { PortalAccessReviewView, PortalKind } from '@realfy/shared';
import { Link } from '@/i18n/navigation';
import { apiClient } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { useCan } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ErrorNotice } from '@/components/ui/error-notice';

/** Qué portales quedaron sin nada vivo, en palabras («portal de inquilinos», «portal de titulares»). */
function useKindsText() {
  const t = useTranslations('persons.portalAccess.review');
  return (kinds: PortalKind[]) => kinds.map((k) => t(`kinds.${k}`)).join(', ');
}

/**
 * Las dos decisiones de la inmobiliaria sobre un acceso al portal sin contrato vivo ni propiedad: «Mantener acceso» (se
 * recuerda y no se vuelve a avisar) y «Quitar acceso» (desactiva el acceso, con confirmación). No corta nada por sí sola.
 */
export function PortalAccessReviewActions({ review, onDone }: { review: PortalAccessReviewView; onDone: () => void }) {
  const t = useTranslations('persons.portalAccess.review');
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function decide(action: 'keep' | 'revoke') {
    setBusy(true);
    setError(null);
    try {
      await apiClient(`/portal-access-reviews/${review.id}/${action}`, { method: 'POST' });
      toast.success(t(action === 'keep' ? 'kept' : 'revoked', { name: review.personName }));
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    const accepted = await confirm({
      title: t('revokeTitle'),
      body: <p>{t('revokeBody', { name: review.personName })}</p>,
      confirmLabel: t('revoke'),
      tone: 'danger',
    });
    if (accepted) await decide('revoke');
  }

  return (
    <div className="space-y-2">
      {error != null && <ErrorNotice error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void decide('keep')}>
          {t('keep')}
        </Button>
        <Button type="button" size="sm" variant="danger" disabled={busy} onClick={() => void revoke()}>
          {t('revoke')}
        </Button>
      </div>
    </div>
  );
}

/** El aviso dentro del panel «Acceso al portal» de una persona: explica el caso y ofrece las dos decisiones. */
export function PortalAccessReviewNotice({ review, onDone }: { review: PortalAccessReviewView; onDone: () => void }) {
  const t = useTranslations('persons.portalAccess.review');
  const kindsText = useKindsText();
  if (review.status === 'Kept') {
    return (
      <p className="text-xs text-slate-500" role="status">
        {t('keptNote', { kinds: kindsText(review.kinds) })}
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 space-y-2" role="status">
      <p>{t('notice', { kinds: kindsText(review.kinds) })}</p>
      <PortalAccessReviewActions review={review} onDone={onDone} />
    </div>
  );
}

/**
 * Las personas que siguen con acceso al portal sin contrato vivo ni propiedad, para decidir desde Notificaciones. Solo
 * lo ve quien gestiona el acceso al portal (Admin y Gerente) y desaparece cuando no queda ninguna.
 */
export function PortalAccessReviewList() {
  const t = useTranslations('persons.portalAccess.review');
  const kindsText = useKindsText();
  const canManage = useCan('persons.portalAccess');
  const [items, setItems] = useState<PortalAccessReviewView[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiClient<{ items: PortalAccessReviewView[] }>('/portal-access-reviews');
      setItems((res?.items ?? []).filter((r) => Array.isArray(r.kinds)));
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  if (!canManage || items.length === 0) return null;

  return (
    <section aria-label={t('listTitle')} className="card-lux p-5 space-y-3">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{t('listTitle')}</h2>
        <p className="text-sm text-slate-500">{t('listIntro')}</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map((review) => (
          <li key={review.id} className="py-3 space-y-2">
            <p className="text-sm text-slate-800">
              <Link href={`/persons/${review.personId}`} className="font-medium link-underline">
                {review.personName}
              </Link>{' '}
              {t('row', { kinds: kindsText(review.kinds) })}
            </p>
            <PortalAccessReviewActions review={review} onDone={() => void load()} />
          </li>
        ))}
      </ul>
    </section>
  );
}
