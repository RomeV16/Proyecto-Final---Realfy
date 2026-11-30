'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatLocalDate } from '@/lib/format';
import { cn } from '@/lib/cn';
import { RestoreButton, type RestoreKind, type RestoreResult } from './restore-button';

interface DeletedRowInfoProps {
  kind: RestoreKind;
  id: string;
  name: string;
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string } | null;
  /** Persona unida con otra: se muestra con quién y no se ofrece restaurarla. */
  mergedInto?: { id: string; name: string } | null;
  onRestored?: (result: RestoreResult) => void;
  /** En lugar de «Restaurar»: lo que hay que hacer antes (por ejemplo, restaurar a la persona de un interesado). */
  blocked?: ReactNode;
  className?: string;
}

/**
 * Pie de una fila en la vista de eliminados: «Eliminado el {fecha} por {usuario}» y la acción «Restaurar» (o
 * «Unida con {nombre}», sin la acción, para una persona unida con otra).
 */
export function DeletedRowInfo({ kind, id, name, deletedAt, deletedBy, mergedInto, onRestored, blocked, className }: DeletedRowInfoProps) {
  const t = useTranslations('restore');
  const locale = useLocale();
  if (!deletedAt) return null;
  const date = formatLocalDate(deletedAt, 'medium', locale);
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--color-muted)]', className)}>
      <span>{deletedBy?.name ? t('deletedOn', { date, user: deletedBy.name }) : t('deletedOnNoUser', { date })}</span>
      {mergedInto ? (
        <span className="font-medium text-[var(--color-text)]">{t('mergedInto', { name: mergedInto.name })}</span>
      ) : (
        (blocked ?? <RestoreButton kind={kind} id={id} name={name} onRestored={onRestored} />)
      )}
    </div>
  );
}
