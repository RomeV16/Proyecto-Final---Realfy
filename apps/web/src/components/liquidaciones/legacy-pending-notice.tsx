'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { apiClient } from '@/lib/api-client';

export interface LegacyPending {
  count: number;
  contracts: { contractId: string; property: string; periods: string[] }[];
}

/** `YYYY-MM` como `MM/YYYY`. */
const monthLabel = (period: string) => period.split('-').reverse().join('/');

/**
 * En la pantalla de generar: los meses anteriores al cambio que siguen sin resolver en la inmobiliaria
 * (no se cobran solos), cuántos, en cuántos contratos y el enlace a la pestaña Ajustes de cada uno. Se
 * pide al abrir; si no hay ninguno, o la consulta falla, no muestra nada (generar no depende de esto).
 */
export function LegacyPendingNotice({ open }: Readonly<{ open: boolean }>) {
  const t = useTranslations('liquidaciones.generate');
  const [pending, setPending] = useState<LegacyPending | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void apiClient<LegacyPending>('/liquidaciones/rent-differences/pending-review').then(
      (res) => {
        if (alive) setPending(res);
      },
      () => {
        if (alive) setPending(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [open]);

  if (!pending || !(pending.count > 0) || !Array.isArray(pending.contracts)) return null;
  return (
    <div
      role="status"
      className="space-y-1 rounded-[var(--radius-lg)] border px-3 py-2 text-sm"
      style={{
        borderColor: 'color-mix(in oklab, var(--color-warning) 28%, var(--color-border))',
        backgroundColor: 'color-mix(in oklab, var(--color-warning) 9%, var(--color-surface))',
        color: 'color-mix(in oklab, var(--color-warning) 72%, var(--color-text))',
      }}
    >
      <p className="font-medium">{t('legacyPending', { count: pending.count, contracts: pending.contracts.length })}</p>
      <p className="text-xs">{t('legacyPendingHint')}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {pending.contracts.map((c) => (
          <li key={c.contractId}>
            <Link href={`/contracts/${c.contractId}?tab=ajustes`} className="font-medium underline-offset-2 hover:underline">
              {c.property || t('legacyPendingContract')}
            </Link>
            {': '}
            {c.periods.map(monthLabel).join(', ')}
          </li>
        ))}
      </ul>
    </div>
  );
}
