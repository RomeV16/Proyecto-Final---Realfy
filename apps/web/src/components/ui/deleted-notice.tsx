'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatLocalDate } from '@/lib/format';

interface DeletedNoticeProps {
  /** Fecha de la eliminación; sin ella no se muestra nada. */
  deletedAt?: string | null;
  /** Quién eliminó, si la API lo informa. */
  deletedBy?: { id: string; name: string } | null;
  className?: string;
}

/**
 * Aviso de una ficha eliminada (ADR-0020): la ficha sigue existiendo para los históricos
 * que la enlazan, pero se muestra solo para consulta. Quien la use oculta además las acciones
 * de edición.
 */
export function DeletedNotice({ deletedAt, deletedBy, className }: DeletedNoticeProps) {
  const t = useTranslations('common.deletedNotice');
  const locale = useLocale();
  if (!deletedAt) return null;
  const date = formatLocalDate(deletedAt, 'long', locale);
  return (
    <div
      role="status"
      className={`rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)] ${className ?? ''}`}
    >
      <p className="font-medium">{t('readOnly')}</p>
      <p className="text-[var(--color-muted)]">
        {deletedBy?.name ? t('onBy', { date, user: deletedBy.name }) : t('on', { date })}
      </p>
    </div>
  );
}
