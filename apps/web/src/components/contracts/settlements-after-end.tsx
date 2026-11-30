'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { apiClient } from '@/lib/api-client';
import { formatDate, formatPeriod } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useErrorText } from '@/components/cash/use-cash-data';

export interface SettlementAfterEnd {
  id: string;
  period: string;
  status: string;
}

interface Props {
  settlements: SettlementAfterEnd[];
  /** Fin del contrato (el fin real o, en uno rescindido de antes, el día de su cierre). */
  end: string | null;
  onChanged: () => void;
}

/**
 * Aviso de un contrato cerrado que todavía tiene borradores de meses posteriores a su fin (quedaron de antes de que
 * la rescisión fijara el fin real). Esos borradores no se pueden emitir: se anulan desde acá.
 */
export function SettlementsAfterEnd({ settlements, end, onChanged }: Props) {
  const t = useTranslations('contracts.termination');
  const tStatus = useTranslations('liquidaciones.statuses');
  const locale = useLocale();
  const canAct = useCan('liquidaciones.act');
  const confirm = useConfirm();
  const errorText = useErrorText();
  const [busy, setBusy] = useState('');

  async function annul(id: string) {
    const ok = await confirm({ title: t('afterEndAnnulTitle'), body: t('afterEndAnnulBody'), confirmLabel: t('afterEndAnnul'), tone: 'danger' });
    if (!ok) return;
    setBusy(id);
    try {
      await apiClient(`/liquidaciones/${id}/transition`, { method: 'POST', body: JSON.stringify({ status: 'Anulada' }) });
      toast.success(t('afterEndAnnulled'));
      onChanged();
    } catch (err) {
      toast.error(errorText(err, t('afterEndAnnulFailed')));
    } finally {
      setBusy('');
    }
  }

  return (
    <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">{t('afterEndTitle')}</p>
      <p className="mt-1">{t('afterEndBody', { date: formatDate(end, 'long', locale) })}</p>
      <ul className="mt-2 space-y-1.5">
        {settlements.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2">
            <Link href={`/liquidaciones/${s.id}`} className="font-medium underline">
              {formatPeriod(s.period, undefined, locale)}
            </Link>
            <span>({tStatus(s.status)})</span>
            {canAct && (
              <Button type="button" size="sm" variant="secondary" disabled={busy === s.id} onClick={() => void annul(s.id)}>
                {t('afterEndAnnul')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
