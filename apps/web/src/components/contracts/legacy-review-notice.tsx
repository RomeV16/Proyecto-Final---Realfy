'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

export interface LegacyToReview {
  count: number;
  contracts: { contractId: string; periods: string[] }[];
}

/** `YYYY-MM` como `MM/YYYY`. */
const monthLabel = (period: string) => period.split('-').reverse().join('/');

/**
 * Aviso tras aplicar ajustes o generar: los meses aprobados antes del cambio que esos ajustes tocan
 * no se cobran solos; quedaron para revisar a mano en la pestaña Ajustes de cada contrato.
 */
export function LegacyReviewNotice({ legacy, labelOf }: Readonly<{ legacy?: LegacyToReview | null; labelOf?: (contractId: string) => string | undefined }>) {
  const t = useTranslations('contracts.legacyReview');
  if (!legacy || legacy.count === 0) return null;
  return (
    <div role="status" className="space-y-1 text-sm text-[var(--color-warning)]">
      <p className="font-medium">{t('notice', { count: legacy.count })}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {legacy.contracts.map((c) => (
          <li key={c.contractId}>
            <Link href={`/contracts/${c.contractId}?tab=ajustes`} className="font-medium underline-offset-2 hover:underline">
              {labelOf?.(c.contractId) ?? t('contract')}
            </Link>
            {': '}
            {c.periods.map(monthLabel).join(', ')}
          </li>
        ))}
      </ul>
    </div>
  );
}
