'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';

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

/** La marca sola, para poner junto a un nombre que ya se muestra con su propio formato. */
export function DeletedMark({ deletedAt, className }: { deletedAt?: string | null; className?: string }) {
  const tCommon = useTranslations('common');
  if (!deletedAt) return null;
  return <span className={className ?? 'ml-1 text-[var(--color-muted)]'}>{tCommon('deletedSuffix')}</span>;
}
