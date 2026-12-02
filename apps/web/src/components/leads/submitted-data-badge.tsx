'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';

interface SubmittedDataBadgeProps {
  /** Nombre y teléfono que envió el formulario público cuando difieren de la ficha vinculada; null si coinciden. */
  submittedName?: string | null;
  submittedPhone?: string | null;
}

/** Aviso de que quien consultó escribió datos distintos a los de la ficha (que no se modifica), con lo que envió. */
export function SubmittedDataBadge({ submittedName, submittedPhone }: Readonly<SubmittedDataBadgeProps>) {
  const t = useTranslations('interactions.leadDetail.submittedData');
  if (!submittedName && !submittedPhone) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--color-muted)]">
      <Badge variant="warning" size="sm">
        {t('badge')}
      </Badge>
      {submittedName && <span>{t('name', { value: submittedName })}</span>}
      {submittedPhone && <span>{t('phone', { value: submittedPhone })}</span>}
    </div>
  );
}
