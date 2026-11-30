'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ApiRequestError, apiClient } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { useErrorText } from '@/lib/use-error-text';
import { useCan, type Action } from '@/lib/permissions';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/button';

/** Lo que se puede restaurar desde la web (ADR-0020): nada más se restaura. */
export type RestoreKind = 'person' | 'property' | 'lead' | 'provider';

const PATH: Record<RestoreKind, string> = {
  person: 'persons',
  property: 'properties',
  lead: 'leads',
  provider: 'providers',
};

/** Quién puede restaurar: los mismos roles que eliminan (la API lo impone). */
export const RESTORE_PERMISSION: Record<RestoreKind, Action> = {
  person: 'persons.restore',
  property: 'properties.restore',
  lead: 'leads.restore',
  provider: 'providers.restore',
};

/** Respuesta de `POST /<entidad>/:id/restore`: el resumen de lo que volvió y lo que no, más la ficha al día. */
export interface RestoreResult {
  leadsRestored?: Array<{ id: string }>;
  leadsNotRestored?: Array<{ id: string; reason: string }>;
  providerProfileRestored?: boolean;
  providerProfilePaused?: boolean;
  portalAccess?: 'needs-invite' | 'none';
  personRestored?: boolean;
  profileRestored?: boolean;
  profilePaused?: boolean;
  listingsPaused?: Array<{ id: string; portal: string; operationType: string }>;
  parentDeleted?: boolean;
  stageChanged?: boolean;
  dniTwin?: { id: string | null; name: string | null } | null;
  roleRestored?: boolean;
  [key: string]: unknown;
}

interface RestoreButtonProps {
  kind: RestoreKind;
  id: string;
  /** Nombre que se muestra en la confirmación y en el aviso de éxito. */
  name: string;
  onRestored?: (result: RestoreResult) => void;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary';
}

/**
 * Botón «Restaurar» de algo eliminado. Pregunta antes, explicando qué vuelve y qué no (el acceso al portal hay que
 * volver a invitarlo; la propiedad no se republica sola), y avisa el resultado. Sin permiso no se muestra.
 */
export function RestoreButton({ kind, id, name, onRestored, size = 'sm', variant = 'secondary' }: RestoreButtonProps) {
  const t = useTranslations('restore');
  const confirm = useConfirm();
  const errorText = useErrorText();
  const can = useCan(RESTORE_PERMISSION[kind]);
  const [busy, setBusy] = useState(false);
  if (!can) return null;

  async function handleClick() {
    const ok = await confirm({
      title: t('confirmTitle', { name }),
      body: <p>{t(`confirm.${kind}`)}</p>,
      confirmLabel: t('action'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await apiClient<RestoreResult>(`/${PATH[kind]}/${id}/restore`, { method: 'POST' });
      toast.success(t(`done.${kind}`, { name }));
      onRestored?.(result);
    } catch (err) {
      // A quien no lee documentos la API no le dice quién tiene el CUIT (sin `conflictingPerson`): el aviso le pide
      // que lo resuelva un Admin o un Gerente.
      const hiddenOwner =
        err instanceof ApiRequestError && err.errorCode === 'PERSON_RESTORE_CONFLICT' && !err.body?.conflictingPerson;
      toast.error(hiddenOwner ? t('conflictHidden') : errorText(err, t('error')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      disabled={busy}
      aria-label={t('actionFor', { name })}
      onClick={() => void handleClick()}
      className="relative z-[2]"
    >
      {busy ? t('busy') : t('action')}
    </Button>
  );
}
