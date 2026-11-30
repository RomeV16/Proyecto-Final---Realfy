'use client';

import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatLocalDate } from '@/lib/format';

interface DeletedNoticeProps {
  /** Fecha de la eliminación; sin ella no se muestra nada. */
  deletedAt?: string | null;
  /** Quién eliminó, si la API lo informa. */
  deletedBy?: { id: string; name: string } | null;
  /** Persona unida con otra: el aviso lo dice (no se restaura). */
  mergedInto?: { id: string; name: string } | null;
  /** Acción del aviso: el botón «Restaurar» para quien puede. */
  action?: ReactNode;
  className?: string;
}

/**
 * Aviso de una ficha eliminada (ADR-0020): la ficha sigue existiendo para los históricos
 * que la enlazan, pero se muestra solo para consulta. Quien la use oculta además las acciones
 * de edición.
 */
export function DeletedNotice({ deletedAt, deletedBy, mergedInto, action, className }: DeletedNoticeProps) {
  const t = useTranslations('common.deletedNotice');
  const tRestore = useTranslations('restore');
  const locale = useLocale();
  if (!deletedAt) return null;
  const date = formatLocalDate(deletedAt, 'long', locale);
  return (
    <div
      role="status"
      className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)] ${className ?? ''}`}
    >
      <div>
        <p className="font-medium">{t('readOnly')}</p>
        <p className="text-[var(--color-muted)]">
          {deletedBy?.name ? t('onBy', { date, user: deletedBy.name }) : t('on', { date })}
        </p>
        {mergedInto && <p className="text-[var(--color-muted)]">{tRestore('mergedIntoHint', { name: mergedInto.name })}</p>}
      </div>
      {!mergedInto && action}
    </div>
  );
}
