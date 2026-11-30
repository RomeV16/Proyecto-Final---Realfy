'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { amountIssue, editableAmount, MONEY_POSITIVE, readAmount, type NumberLocale } from '@/lib/amount-input';
import { AmountInput } from '@/components/ui/amount-input';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';

/** Los días que el inquilino ocupó la propiedad después de la fecha de la rescisión, con el importe sugerido. */
export interface PostTermination {
  from: string;
  to: string;
  days: number;
  suggestedAmount: string;
  currency: string;
}

interface Props {
  contractId: string;
  occupancy: PostTermination;
}

/**
 * La rescisión fija el fin de la facturación: si las llaves volvieron después, los días de ocupación no se cobran
 * solos. Se informan con un importe sugerido (el alquiler vigente prorrateado) y Admin o Gerente pueden cargarlos
 * como cargo al inquilino, con el importe que corresponda y su motivo; lo toma el egreso.
 */
export function PostTerminationCharge({ contractId, occupancy }: Props) {
  const t = useTranslations('contracts.termination.postTermination');
  const locale = useLocale() as NumberLocale;
  const tAll = useTranslations();
  const canCharge = useCan('contracts.administer');
  const spec = { ...MONEY_POSITIVE, currency: occupancy.currency };
  const [amount, setAmount] = useState(() => editableAmount(occupancy.suggestedAmount, locale));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  async function create() {
    const next: { amount?: string; reason?: string } = {};
    const parsed = readAmount(amount, locale, spec);
    if (parsed === null) {
      const key = amountIssue(amount, locale, spec);
      next.amount = key ? tAll(key) : t('amountInvalid');
    }
    if (reason.trim().length < 3) next.reason = t('reasonRequired');
    setErrors(next);
    if (next.amount || next.reason || parsed === null) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient(`/contracts/${contractId}/post-termination-charge`, {
        method: 'POST',
        body: JSON.stringify({ amount: parsed, reason: reason.trim() }),
      });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="post-termination-title" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <h3 id="post-termination-title" className="font-semibold">
        {t('title')}
      </h3>
      <p className="mt-1">
        {t('body', {
          days: occupancy.days,
          from: formatDate(occupancy.from, 'numeric', locale),
          to: formatDate(occupancy.to, 'numeric', locale),
          amount: formatMoney(occupancy.suggestedAmount, occupancy.currency, { locale }),
        })}
      </p>
      {done ? (
        <p role="status" className="mt-2 font-medium">
          {t('created')}
        </p>
      ) : canCharge ? (
        <div className="mt-3 space-y-3">
          {error != null && <ErrorNotice error={error} fallback={t('createError')} />}
          <FormField label={t('amount')} hint={t('amountHint')} error={errors.amount} required>
            {(c) => <AmountInput {...c} spec={spec} value={amount} onChange={setAmount} />}
          </FormField>
          <FormField label={t('reason')} error={errors.reason} required>
            {(c) => <Textarea {...c} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <Button type="button" variant="secondary" disabled={saving} onClick={() => void create()}>
            {saving ? t('creating') : t('create')}
          </Button>
        </div>
      ) : (
        <p className="mt-2">{t('askManagement')}</p>
      )}
    </section>
  );
}
