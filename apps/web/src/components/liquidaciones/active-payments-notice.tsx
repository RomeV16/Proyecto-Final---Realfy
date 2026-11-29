'use client';

import { useTranslations } from 'next-intl';
import { formatLocalDate, formatMoneyFixed } from '@/lib/format';
import { Button } from '@/components/ui/button';

export interface BlockingPayment {
  id: string;
  amount: string;
  paidAt: string;
  receipt: string | null;
}

interface Props {
  payments: BlockingPayment[];
  currency?: string;
  onDismiss: () => void;
}

/**
 * Por qué no se puede anular la liquidación: los cobros vigentes que tiene, y el camino (anular
 * primero cada cobro desde la lista de pagos y después la liquidación).
 */
export function ActivePaymentsNotice({ payments, currency = 'ARS', onDismiss }: Props) {
  const t = useTranslations('liquidaciones.transitions.activePayments');
  return (
    <div
      role="alert"
      className="space-y-2 rounded-[var(--radius-lg)] border px-4 py-3 text-sm"
      style={{
        borderColor: 'color-mix(in oklab, var(--color-danger) 28%, var(--color-border))',
        backgroundColor: 'color-mix(in oklab, var(--color-danger) 9%, var(--color-surface))',
        color: 'color-mix(in oklab, var(--color-danger) 72%, var(--color-text))',
      }}
    >
      <p className="font-medium">{t('title', { count: payments.length })}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {payments.map((p) => (
          <li key={p.id}>
            {t('item', { date: formatLocalDate(p.paidAt, 'long'), amount: formatMoneyFixed(p.amount, currency) })}
            {p.receipt && <> · {t('receipt', { number: p.receipt })}</>}
          </li>
        ))}
      </ul>
      <p>{t('howTo')}</p>
      <Button type="button" variant="secondary" size="sm" onClick={onDismiss}>
        {t('dismiss')}
      </Button>
    </div>
  );
}
