'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

/**
 * Nombre de una parte o propiedad eliminada (ADR-0020), con la marca «(eliminado)». Los
 * históricos la siguen mostrando; la marca dice que ya no se puede usar en algo nuevo.
 */
export function useDeletedLabel() {
  const tCommon = useTranslations('common');
  return useCallback(
    (label: string, deletedAt?: string | null) => (deletedAt ? `${label} ${tCommon('deletedSuffix')}` : label),
    [tCommon],
  );
}

/**
 * La marca sola, para poner junto a un nombre que ya se muestra con su propio formato. Con `href` (la ficha de lo
 * eliminado) la marca es un enlace: desde la ficha se puede restaurar.
 */
export function DeletedMark({ deletedAt, href, className }: { deletedAt?: string | null; href?: string; className?: string }) {
  const tCommon = useTranslations('common');
  if (!deletedAt) return null;
  if (href) {
    return (
      <Link
        href={href}
        title={tCommon('deletedMarkLink')}
        className={className ?? 'relative z-[2] ml-1 text-[var(--color-muted)] underline underline-offset-2 hover:text-[var(--color-text)]'}
      >
        {tCommon('deletedSuffix')}
      </Link>
    );
  }
  return <span className={className ?? 'ml-1 text-[var(--color-muted)]'}>{tCommon('deletedSuffix')}</span>;
}
