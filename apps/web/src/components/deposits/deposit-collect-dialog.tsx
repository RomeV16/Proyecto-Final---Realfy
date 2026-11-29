'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PaymentMethod } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { agencyAccounts } from '@/lib/cash';
import { formatMoney } from '@/lib/format';
import { today } from '@/lib/today';
import { toast } from '@/lib/toast';
import { Dialog, DialogBody, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormDialogFooter } from '@/components/ui/form-dialog-footer';
import { PaymentFields, type PaymentField } from '@/components/cash/payment-fields';
import { useCashAccounts } from '@/components/cash/use-cash-data';

/** Medios con que se cobra una cuota del depósito (la aplicación del depósito no es un cobro). */
const METHODS = Object.values(PaymentMethod).filter((m) => m !== PaymentMethod.AplicacionDeposito);

interface Props {
  contractId: string;
  installment: { number: number; total: number; amount: string };
  currency: string;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Cobro de una cuota del depósito en garantía (DEF-263): medio, cuenta, fecha y nota, como el
 * cobro de un honorario. Antes se registraba siempre en efectivo, en la caja, con fecha de hoy y
 * sin confirmar. Un error muestra el mensaje de la API.
 */
export function DepositCollectDialog({ contractId, installment, currency, onClose, onDone }: Props) {
  const t = useTranslations('deposits.collectDialog');
  const tMethods = useTranslations('liquidaciones.paymentMethods');
  const accounts = useCashAccounts(true);
  const options = agencyAccounts(accounts.data?.items ?? [], currency);
  const [values, setValues] = useState<Partial<Record<PaymentField, string>>>({
    method: PaymentMethod.Efectivo,
    accountId: '',
    date: today(),
    note: '',
  });
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date ?? '')) {
      setErrors({ date: t('dateRequired') });
      return;
    }
    setErrors({});
    setError(null);
    sending.current = true;
    setSubmitting(true);
    try {
      await apiClient(`/contracts/${contractId}/deposit/installments/${installment.number}/collect`, {
        method: 'POST',
        body: JSON.stringify({
          paidAt: values.date,
          method: values.method,
          ...(values.accountId ? { accountId: values.accountId } : {}),
          ...(values.note?.trim() ? { note: values.note.trim() } : {}),
        }),
      });
      toast.success(t('done'));
      onDone();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onClose={onClose} busy={submitting} size="md">
      <form onSubmit={handleSubmit} noValidate>
        <DialogHeader>
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text)]">
              {t('title', { number: installment.number, total: installment.total })}
            </h2>
            <p className="text-sm text-[var(--color-muted)]">
              {t('subtitle', { amount: formatMoney(installment.amount, currency, { decimals: 2 }) })}
            </p>
          </div>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={t('error')} />}
          <PaymentFields
            values={values}
            errors={errors}
            onField={(field, value) => setValues((prev) => ({ ...prev, [field]: value }))}
            labels={{
              account: t('account'),
              accountPlaceholder: t('defaultAccount', { currency }),
              method: t('method'),
              date: t('date'),
              note: t('note'),
            }}
            accounts={options}
            methods={METHODS.map((m) => ({ value: m, label: tMethods(m) }))}
          />
        </DialogBody>
        <FormDialogFooter onCancel={onClose} busy={submitting} submitLabel={submitting ? t('saving') : t('confirm')} />
      </form>
    </Dialog>
  );
}
