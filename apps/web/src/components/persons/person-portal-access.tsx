'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { PersonPortalAccessView, PortalInvitationLink, PortalKind } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { formatLocalDate } from '@/lib/format';
import { toast } from '@/lib/toast';
import { useCan } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { ShareLinkDialog, type SharedLink } from '@/components/users/share-link-dialog';
import { Badge } from '@/components/ui/badge';
import { PortalAccessReviewNotice } from './portal-access-review';

/**
 * Acceso de la persona al portal (Admin y Gerente): a qué portales entraría, el correo con el que entra, el estado de la
 * invitación (enviada, rebotada, vencida...) y las acciones: invitar, reenviar, revocar, copiar el enlace y desactivar o
 * reactivar el acceso. El enlace solo se ve en «Copiar enlace» o cuando el correo no puede salir, una sola vez.
 */
export function PersonPortalAccess({ personId, readOnly = false }: { personId: string; readOnly?: boolean }) {
  const t = useTranslations('persons.portalAccess');
  const canManage = useCan('persons.portalAccess');
  const confirm = useConfirm();
  const [access, setAccess] = useState<PersonPortalAccessView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState<SharedLink | null>(null);

  const load = useCallback(async () => {
    try {
      setAccess(await apiClient<PersonPortalAccessView>(`/persons/${personId}/portal-access`));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [personId]);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  if (!canManage) return null;

  /** Una acción del personal: corre, recarga el estado y, si hace falta, muestra el enlace una sola vez. */
  async function run(
    action: () => Promise<PortalInvitationLink | void>,
    kind: SharedLink['kind'] = 'invitation',
    sentKey: 'sentTo' | 'resetSentTo' = 'sentTo',
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result && result.link) {
        setShared({ kind, data: { email: result.email, link: result.link, expiresAt: result.expiresAt, emailQueued: result.emailQueued } });
      } else if (result) {
        toast.success(t(sentKey, { email: result.email }));
      }
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const post = (path: string) => apiClient<PortalInvitationLink>(`/persons/${personId}/portal-access/${path}`, { method: 'POST' });

  /** «Reenviar verificación»: el enlace llega solo al correo del acceso, nunca a esta pantalla. */
  async function resendVerification() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient<{ emailQueued: boolean }>(`/persons/${personId}/portal-access/verification/resend`, { method: 'POST' });
      if (res.emailQueued) toast.success(t('verificationSent', { email: access?.loginEmail ?? '' }));
      else toast.error(t('verificationNotSent'));
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    const accepted = await confirm({
      title: t('confirmTitle'),
      body: <p>{t('confirmBody')}</p>,
      confirmLabel: t('confirmAction'),
      tone: 'danger',
    });
    if (accepted) await run(async () => void (await post('disable')));
  }

  async function revoke() {
    const accepted = await confirm({
      title: t('revokeTitle'),
      body: <p>{t('revokeBody')}</p>,
      confirmLabel: t('revoke'),
      tone: 'danger',
    });
    if (accepted) await run(async () => void (await post('revoke')));
  }

  const portalList = access
    ? (['inquilino', 'titular'] as PortalKind[]).filter((k) => access.portals?.[k]).map((k) => t(`portalNames.${k}`))
    : [];
  const status = !access
    ? null
    : !access.hasAccess
      ? t('none')
      : access.isActive
        ? access.loginEmail
          ? t('active')
          : t('noLoginEmail')
        : t('inactive');
  const invitation = access?.invitation ?? null;
  const canInvite = !!access && access.blocker === null && !readOnly;
  const buttonClass = 'px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50';
  const dangerClass = 'px-4 py-2 rounded-lg border border-red-200 text-sm font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50';

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
      <h3 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">{t('title')}</h3>
      {error != null && <ErrorNotice error={error} />}
      {access && (
        <div className="space-y-3">
          <div className="text-sm text-slate-700 space-y-1">
            <p>{status}</p>
            {access.loginEmail && <p className="text-xs text-slate-500">{t('loginEmail', { email: access.loginEmail })}</p>}
            {access.lastLoginAt && <p className="text-xs text-slate-500">{t('lastLogin', { date: formatLocalDate(access.lastLoginAt, 'long') })}</p>}
            {portalList.length > 0 && <p className="text-xs text-slate-500">{t('portals', { list: portalList.join(', ') })}</p>}
            {access.resetPending && <p className="text-xs text-slate-500">{t('resetPending')}</p>}
            {access.emailVerificationPending && (
              <div className="space-y-1">
                <Badge variant="warning" dot>
                  {t('unverified')}
                </Badge>
                <p className="text-xs text-slate-500">{t('unverifiedHint')}</p>
              </div>
            )}
          </div>

          {access.review && <PortalAccessReviewNotice review={access.review} onDone={() => void load()} />}

          {invitation && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 space-y-1" role="status">
              <p>
                {t('invitationTo', { email: invitation.email })} {t('invitationExpires', { date: formatLocalDate(invitation.expiresAt, 'long') })}
              </p>
              <p className="font-medium">{t(`delivery.${invitation.delivery}`)}</p>
            </div>
          )}

          {!readOnly && !access.isActive && access.blocker && access.blocker !== 'ALREADY_ACTIVE' && (
            <p className="text-xs text-slate-500">{t(`blocker.${access.blocker}`)}</p>
          )}

          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              {canInvite && !invitation && (
                <Button type="button" onClick={() => void run(() => post('invite'))} disabled={busy}>
                  {t('invite')}
                </Button>
              )}
              {canInvite && invitation && (
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => post('resend'))}>
                  {t('resend')}
                </button>
              )}
              {canInvite && (
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => post('link'), 'copy')}>
                  {t('copyLink')}
                </button>
              )}
              {access.isActive && !!access.loginEmail && access.blocker !== 'DELETED' && (
                <>
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => post('password-reset'), 'reset', 'resetSentTo')}>
                    {t('sendReset')}
                  </button>
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => post('password-reset/link'), 'resetCopy')}>
                    {t('copyResetLink')}
                  </button>
                </>
              )}
              {invitation && (
                <button type="button" className={dangerClass} disabled={busy} onClick={() => void revoke()}>
                  {t('revoke')}
                </button>
              )}
              {access.emailVerificationPending && access.isActive && (
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void resendVerification()}>
                  {t('resendVerification')}
                </button>
              )}
              {access.hasAccess && access.isActive && (
                <button type="button" className={dangerClass} disabled={busy} onClick={() => void disable()}>
                  {t('deactivate')}
                </button>
              )}
              {access.hasAccess && !access.isActive && access.loginEmail && access.blocker !== 'DELETED' && (
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(async () => void (await post('enable')))}>
                  {t('enable')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <ShareLinkDialog shared={shared} onClose={() => setShared(null)} />
    </div>
  );
}
