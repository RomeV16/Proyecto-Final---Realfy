'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { formatLocalDate, formatMoneyFixed } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/ui/spinner';

interface VoidablePayment {
  id: string;
  amount: string;
  paidAt: string;
  /** Número del recibo como se imprime, si tiene. */
  receipt: string | null;
}

interface Props {
  liquidacionId: string;
  payment: VoidablePayment;
  currency?: string;
  onClose: () => void;
  onVoided: () => void;
}

const MIN_REASON = 3;

/**
 * Anular un cobro: pide el motivo y explica lo que pasa (el cobro queda a la vista pero deja de
 * contar; la caja recibe el contramovimiento, la cuenta del locador se revierte y el recibo queda
 * anulado). No se puede deshacer.
 */
export function VoidPaymentDialog({ liquidacionId, payment, currency = 'ARS', onClose, onVoided }: Props) {
  const t = useTranslations('liquidaciones.payments.voidDialog');
  const tCommon = useTranslations('common');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    if (reason.trim().length < MIN_REASON) {
      setReasonError(t('reasonRequired'));
      return;
    }
    setReasonError(undefined);
    setError(null);
    sending.current = true;
    setSubmitting(true);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/payments/${payment.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onVoided();
    } catch (err) {
      setError(err);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onClose={onClose} busy={submitting} size="sm">
      <form onSubmit={handleSubmit} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <p className="text-sm text-[var(--color-text)]">
            {t('summary', {
              amount: formatMoneyFixed(payment.amount, currency),
              date: formatLocalDate(payment.paidAt, 'long'),
            })}
            {payment.receipt && <> {t('receipt', { number: payment.receipt })}</>}
          </p>
          <p className="text-sm text-[var(--color-muted)]">{t('effects')}</p>
          {error != null && <ErrorNotice error={error} fallback={t('error')} />}
          <FormField label={t('reason')} error={reasonError} required>
            {(c) => <Textarea {...c} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={submitting}>
            {submitting && <Spinner className="h-4 w-4 text-white" />}
            {t('confirm')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
