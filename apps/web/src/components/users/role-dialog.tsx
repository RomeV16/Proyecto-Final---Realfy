'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { TeamMember } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { useOptionalAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { UserRole } from '@realfy/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { sortUserRoles } from '@realfy/shared';
import { userRoles } from '@/lib/permissions';
import { RoleCheckboxes } from './role-checkboxes';
import { memberName } from './member-name';

interface RoleDialogProps {
  member: TeamMember | null;
  onClose: () => void;
  onSaved: () => void;
}

export function RoleDialog({ member, onClose, onSaved }: RoleDialogProps) {
  const t = useTranslations('users.roleDialog');
  const tCommon = useTranslations('common');
  const confirm = useConfirm();
  const auth = useOptionalAuth();
  const [roles, setRoles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setRoles(member ? sortUserRoles(userRoles(member)) : []);
    setError(null);
  }, [member]);

  // El mismo conjunto que ya tiene (en cualquier orden) no es un cambio.
  const current = member ? sortUserRoles(userRoles(member)).join(',') : '';
  const unchanged = sortUserRoles(roles).join(',') === current;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;
    // Quitarse Admin a uno mismo no tiene vuelta atrás sin otro Admin: se confirma antes de mandarlo.
    const removesOwnAdmin = member.id === auth?.user?.id && userRoles(member).includes(UserRole.Admin) && !roles.includes(UserRole.Admin);
    if (removesOwnAdmin) {
      const ok = await confirm({
        title: t('selfAdmin.title'),
        body: t('selfAdmin.body'),
        confirmLabel: t('selfAdmin.confirm'),
        tone: 'danger',
      });
      if (!ok) return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiClient(`/users/${member.id}/roles`, { method: 'PATCH', body: JSON.stringify({ roles }) });
      // Si cambió sus propios roles, la sesión vuelve a leerlos para que la pantalla deje de ofrecer lo que ya no puede.
      if (member.id === auth?.user?.id) void auth?.refreshUser();
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={member !== null} onClose={onClose} busy={saving}>
      <form onSubmit={handleSubmit}>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <RoleCheckboxes
            legend={member ? t('body', { name: memberName(member) }) : ''}
            value={roles}
            onChange={setRoles}
            disabled={saving}
          />
          {error != null && <ErrorNotice error={error} fallback={t('error')} />}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={saving || !member || roles.length === 0 || unchanged}>
            {t('submit')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
