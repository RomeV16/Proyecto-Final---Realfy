'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { sortUserRoles, type EmailChangeRequest, type EmailVerificationResend, type InvitationLink, type ShareableLink, type TeamMember } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { useOptionalAuth } from '@/lib/auth-context';
import { formatDate, formatDateTime } from '@/lib/format';
import { useCan, userRoles } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { Badge } from '@/components/ui/badge';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { ErrorNotice } from '@/components/ui/error-notice';
import { StatusBadge } from '@/components/ui/status-badge';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { InviteDialog } from './invite-dialog';
import { MemberEditDialog } from './member-edit-dialog';
import { memberName } from './member-name';
import { RoleDialog } from './role-dialog';
import { useRoleLabel } from './role-select';
import { ShareLinkDialog, type SharedLink } from './share-link-dialog';

/** Equipo de la inmobiliaria: lista con estado y, para el Admin, las acciones de alta, rol, baja y enlaces. */
export function TeamManager() {
  const t = useTranslations('users');
  const locale = useLocale();
  const roleLabel = useRoleLabel();
  const confirm = useConfirm();
  const canManage = useCan('users.manage');
  const canView = useCan('users.view');
  const currentUserId = useOptionalAuth()?.user?.id;

  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleTarget, setRoleTarget] = useState<TeamMember | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [shared, setShared] = useState<SharedLink | null>(null);

  const load = useCallback(async () => {
    try {
      setMembers(await apiClient<TeamMember[]>('/users'));
      setLoadError(null);
    } catch (err) {
      setLoadError(err);
      setMembers((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    if (canView) void load();
  }, [canView, load]);

  /** Corre una acción del Admin: avisa el resultado, recarga la lista y devuelve lo que respondió la API. */
  async function run<T>(path: string, init: RequestInit, success?: string): Promise<T | null> {
    setActionError(null);
    try {
      const result = await apiClient<T>(path, init);
      if (success) toast.success(success);
      await load();
      return result;
    } catch (err) {
      setActionError(err);
      return null;
    }
  }

  async function toggleActive(member: TeamMember) {
    const deactivating = member.status === 'active';
    const key = deactivating ? 'deactivate' : 'reactivate';
    const ok = await confirm({
      title: t(`confirm.${key}Title`),
      body: t(`confirm.${key}Body`, { name: memberName(member) }),
      confirmLabel: t(`confirm.${key}Confirm`),
      tone: deactivating ? 'danger' : 'default',
    });
    if (!ok) return;
    await run(`/users/${member.id}/${key}`, { method: 'POST' }, t(`confirm.${deactivating ? 'deactivated' : 'reactivated'}`));
  }

  async function revokeInvitation(member: TeamMember) {
    const ok = await confirm({
      title: t('confirm.revokeTitle'),
      body: t('confirm.revokeBody', { email: member.email }),
      confirmLabel: t('confirm.revokeConfirm'),
      tone: 'danger',
    });
    if (!ok) return;
    await run(`/users/invitations/${member.id}/revoke`, { method: 'POST' }, t('confirm.revoked'));
  }

  /** Muestra el enlace una sola vez; si el correo salió, el servidor no lo manda y solo se avisa. */
  function showOrNotify(kind: SharedLink['kind'], data: InvitationLink, email: string) {
    if (data.link) {
      setShared({ kind, data: { email: data.email, link: data.link, expiresAt: data.expiresAt, emailQueued: data.emailQueued } });
    } else {
      toast.success(t('confirm.invitationSent', { email }));
    }
  }

  async function resend(member: TeamMember) {
    const data = await run<InvitationLink>(`/users/invitations/${member.id}/resend`, { method: 'POST' });
    if (data) showOrNotify('invitation', data, member.email);
  }

  /** «Copiar enlace»: rota el enlace sin mandar correo y lo muestra una sola vez. */
  async function copyLink(member: TeamMember) {
    const data = await run<InvitationLink>(`/users/invitations/${member.id}/link`, { method: 'POST' });
    if (data) showOrNotify('copy', data, member.email);
  }

  /** «Reenviar verificación»: el enlace llega solo al correo de la cuenta; nunca se muestra en pantalla. */
  async function resendVerification(member: TeamMember) {
    const data = await run<EmailVerificationResend>(`/users/${member.id}/verification/resend`, { method: 'POST' });
    if (!data) return;
    if (data.emailQueued) toast.success(t('confirm.verificationSent', { email: member.email }));
    else toast.error(t('confirm.verificationNotSent'));
  }

  async function resetLink(member: TeamMember) {
    const data = await run<ShareableLink>(`/users/${member.id}/password-reset-link`, { method: 'POST' });
    if (data) setShared({ kind: 'reset', data });
  }

  /** El correo nuevo no pudo salir: el Admin recibe el enlace (que va a la casilla nueva) para pasarlo a mano. */
  function showEmailChangeLink(request: EmailChangeRequest) {
    if (!request.link) return;
    setEditId(null);
    setShared({
      kind: 'emailChange',
      data: { email: request.newEmail, link: request.link, expiresAt: request.expiresAt, emailQueued: request.emailQueued },
    });
  }

  if (!canView) {
    return <p className="text-sm text-[var(--color-muted)]">{t('readOnly')}</p>;
  }

  const columns: DataTableColumn<TeamMember>[] = [
    {
      key: 'name',
      header: t('table.name'),
      render: (m) => (
        <span className="font-medium text-[var(--color-text)]">
          {m.status === 'invited' ? t('pendingName') : memberName(m)}
        </span>
      ),
    },
    {
      key: 'email',
      header: t('table.email'),
      render: (m) => (
        <>
          {m.email}
          {m.pendingEmail && <span className="block text-xs text-amber-700">{t('pendingEmail', { email: m.pendingEmail })}</span>}
          {m.emailVerificationPending && (
            <Badge variant="warning" dot data-testid="unverified-badge">
              {t('unverified')}
            </Badge>
          )}
        </>
      ),
    },
    {
      key: 'role',
      header: t('table.role'),
      // Un distintivo por rol, en orden de prioridad: con varios, los permisos se suman.
      render: (m) => (
        <span className="flex flex-wrap gap-1">
          {sortUserRoles(userRoles(m)).map((role) => (
            <Badge key={role} data-testid="role-chip">
              {roleLabel(role)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('table.status'),
      render: (m) =>
        m.invitationExpired ? (
          <Badge variant="warning" dot>
            {m.invitationExpiredReason === 'EMAIL_REGISTERED' ? t('invitationExpiredEmailRegistered') : t('invitationExpired')}
          </Badge>
        ) : (
          <StatusBadge domain="usuario" status={m.status} />
        ),
    },
    {
      key: 'lastLogin',
      header: t('table.lastLogin'),
      render: (m) => {
        if (m.status === 'invited') {
          return t('invitationExpires', { date: formatDate(m.invitationExpiresAt, undefined, locale) });
        }
        return m.lastLoginAt ? formatDateTime(m.lastLoginAt, undefined, locale) : t('neverLoggedIn');
      },
    },
  ];

  if (canManage) {
    columns.push({
      key: 'actions',
      header: t('table.actions'),
      render: (m) => (
        <div className="flex flex-wrap gap-1.5">
          {m.status === 'invited' ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => resend(m)}>
                {t('actions.resendInvitation')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => copyLink(m)}>
                {t('actions.copyInvitationLink')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => revokeInvitation(m)}>
                {t('actions.revokeInvitation')}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEditId(m.id)}>
                {t('actions.edit')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRoleTarget(m)}>
                {t('actions.changeRole')}
              </Button>
              {m.emailVerificationPending && (
                <Button size="sm" variant="ghost" onClick={() => resendVerification(m)}>
                  {t('actions.resendVerification')}
                </Button>
              )}
              {m.status === 'active' && (
                <Button size="sm" variant="ghost" onClick={() => resetLink(m)}>
                  {t('actions.resetLink')}
                </Button>
              )}
              {m.id !== currentUserId && (
                <Button size="sm" variant="ghost" onClick={() => toggleActive(m)}>
                  {m.status === 'active' ? t('actions.deactivate') : t('actions.activate')}
                </Button>
              )}
            </>
          )}
        </div>
      ),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('subtitle')}</p>
        </div>
        {canManage && <Button onClick={() => setInviteOpen(true)}>{t('invite')}</Button>}
      </div>

      {!canManage && <p className="text-sm text-[var(--color-muted)]">{t('readOnly')}</p>}
      {actionError != null && <ErrorNotice error={actionError} />}

      <DataTable
        items={members ?? []}
        columns={columns}
        keyExtractor={(m) => m.id}
        loading={members === null}
        error={loadError}
        empty={{ title: t('noUsers') }}
      />

      <InviteDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onCreated={(data) => {
          setInviteOpen(false);
          toast.success(t('modal.success'));
          showOrNotify('invitation', data, data.email);
          void load();
        }}
      />
      <RoleDialog
        member={roleTarget}
        onClose={() => setRoleTarget(null)}
        onSaved={() => {
          setRoleTarget(null);
          toast.success(t('roleDialog.success'));
          void load();
        }}
      />
      <MemberEditDialog
        member={members?.find((m) => m.id === editId) ?? null}
        onClose={() => setEditId(null)}
        onChanged={() => void load()}
        onEmailChange={showEmailChangeLink}
      />
      <ShareLinkDialog shared={shared} onClose={() => setShared(null)} />
    </div>
  );
}
