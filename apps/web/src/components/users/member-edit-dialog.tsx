'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { StartEmailChangeSchema, UpdateUserProfileSchema, UserRole, type EmailChangeRequest, type TeamMember } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { useSchemaMessages } from '@/hooks/use-zod-form';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { memberName } from './member-name';

interface MemberEditDialogProps {
  member: TeamMember | null;
  onClose: () => void;
  /** Algo cambió en el servidor: la lista se vuelve a leer. */
  onChanged: () => void;
  /** Se pidió el cambio de correo; si el correo no pudo salir viene el enlace para que el Admin lo comparta. */
  onEmailChange: (request: EmailChangeRequest) => void;
}

/** Edición de un usuario por el Admin: nombre, cambio de correo con confirmación y cierre de sesiones. */
export function MemberEditDialog({ member, onClose, onChanged, onEmailChange }: MemberEditDialogProps) {
  const t = useTranslations('users.edit');
  const tCommon = useTranslations('common');
  const translate = useSchemaMessages();
  const confirm = useConfirm();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const memberId = member?.id;
  useEffect(() => {
    setFirstName(member?.firstName ?? '');
    setLastName(member?.lastName ?? '');
    setNewEmail('');
    setAdminPassword('');
    setErrors({});
    setError(null);
    // Solo al abrir otro usuario: las recargas de la lista no pisan lo que se está escribiendo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  /** Corre una llamada del diálogo con el aviso de ocupado y el error a la vista. */
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;
    const parsed = UpdateUserProfileSchema.safeParse({ firstName: firstName.trim(), lastName: lastName.trim() });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= translate(issue.message);
      setErrors(next);
      return;
    }
    setErrors({});
    await act(async () => {
      await apiClient(`/users/${member.id}/profile`, { method: 'PATCH', body: JSON.stringify(parsed.data) });
      toast.success(t('nameSaved'));
      onChanged();
    });
  }

  async function sendEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;
    const targetIsAdmin = member.roles?.includes(UserRole.Admin) ?? false;
    const parsed = StartEmailChangeSchema.safeParse({
      newEmail: newEmail.trim(),
      ...(targetIsAdmin ? { currentPassword: adminPassword } : {}),
    });
    if (!parsed.success) {
      setErrors({ newEmail: translate(parsed.error.issues[0].message) });
      return;
    }
    if (targetIsAdmin && !adminPassword) {
      setErrors({ adminPassword: translate('validation.required') });
      return;
    }
    setErrors({});
    await act(async () => {
      const request = await apiClient<EmailChangeRequest>(`/users/${member.id}/email-change`, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setNewEmail('');
      setAdminPassword('');
      onChanged();
      if (request.link) onEmailChange(request);
      else toast.success(t('emailSent', { email: request.newEmail }));
    });
  }

  async function cancelPending() {
    if (!member) return;
    await act(async () => {
      await apiClient(`/users/${member.id}/email-change/revoke`, { method: 'POST' });
      toast.success(t('pendingCancelled'));
      onChanged();
    });
  }

  async function closeSessions() {
    if (!member) return;
    const ok = await confirm({
      title: t('sessions.confirmTitle'),
      body: t('sessions.confirmBody', { name: memberName(member) }),
      confirmLabel: t('sessions.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    await act(async () => {
      const result = await apiClient<{ revoked?: number }>(`/users/${member.id}/sessions/revoke`, { method: 'POST' });
      toast.success(t('sessions.done', { count: Number(result?.revoked ?? 0) }));
    });
  }

  return (
    <Dialog open={member !== null} onClose={onClose} busy={busy}>
      <DialogHeader>
        <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
        {member && <p className="mt-1 text-sm text-[var(--color-muted)]">{t('body', { name: memberName(member), email: member.email })}</p>}
      </DialogHeader>
      <DialogBody className="space-y-6">
        <form onSubmit={saveName} className="space-y-3" noValidate>
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('nameTitle')}</h3>
          <FormField label={t('firstName')} error={errors.firstName} required>
            {(c) => <Input {...c} value={firstName} onChange={(e) => setFirstName(e.target.value)} disabled={busy} />}
          </FormField>
          <FormField label={t('lastName')} error={errors.lastName} required>
            {(c) => <Input {...c} value={lastName} onChange={(e) => setLastName(e.target.value)} disabled={busy} />}
          </FormField>
          <Button type="submit" size="sm" variant="secondary" disabled={busy}>
            {t('saveName')}
          </Button>
        </form>

        <form onSubmit={sendEmail} className="space-y-3" noValidate>
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('emailTitle')}</h3>
          {member?.pendingEmail && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span>{t('pending', { email: member.pendingEmail })}</span>
              <Button type="button" size="sm" variant="ghost" onClick={cancelPending} disabled={busy}>
                {t('cancelPending')}
              </Button>
            </div>
          )}
          <FormField label={t('newEmail')} error={errors.newEmail} hint={t('newEmailHint')} required>
            {(c) => (
              <Input {...c} type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoComplete="off" disabled={busy} />
            )}
          </FormField>
          {member?.roles?.includes(UserRole.Admin) && (
            <FormField label={t('adminPassword')} error={errors.adminPassword} hint={t('adminPasswordHint')} required>
              {(c) => (
                <Input
                  {...c}
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  autoComplete="current-password"
                  disabled={busy}
                />
              )}
            </FormField>
          )}
          <Button type="submit" size="sm" variant="secondary" disabled={busy}>
            {t('sendConfirmation')}
          </Button>
        </form>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('sessions.title')}</h3>
          <p className="text-sm text-[var(--color-muted)]">{t('sessions.hint')}</p>
          <Button type="button" size="sm" variant="ghost" onClick={closeSessions} disabled={busy}>
            {t('sessions.action')}
          </Button>
        </div>

        {error != null && <ErrorNotice error={error} fallback={t('error')} />}
      </DialogBody>
      <DialogFooter>
        <Button type="button" onClick={onClose} disabled={busy}>
          {tCommon('close')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
