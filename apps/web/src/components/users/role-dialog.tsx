'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { TeamMember } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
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
    setSaving(true);
    setError(null);
    try {
      await apiClient(`/users/${member.id}/roles`, { method: 'PATCH', body: JSON.stringify({ roles }) });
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
