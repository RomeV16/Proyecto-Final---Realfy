'use client';

import { useLocale, useTranslations } from 'next-intl';
import { editableAmount, type NumberLocale } from '@/lib/amount-input';
import { apiClient } from '@/lib/api-client';
import { agencyAccounts, today } from '@/lib/cash';
import { PAYOUT_METHODS, payoutFormSchema, type PayoutFormValues } from '@/lib/owner-accounts';
import { formatMoney } from '@/lib/format';
import { toast } from '@/lib/toast';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { Dialog, DialogBody, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormDialogFooter } from '@/components/ui/form-dialog-footer';
import { PaymentFields } from '@/components/cash/payment-fields';
import { useCashAccounts } from '@/components/cash/use-cash-data';

interface Props {
  personId: string;
  personName: string;
  currency: string;
  /** Importe propuesto (lo pendiente de pagarle); vacío si no hay. */
  suggested: string;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Pago al locador desde una cuenta de la inmobiliaria (transferencia o entrega
 * de efectivo): un egreso en la caja o el banco y el asiento que baja su saldo.
 */
export function PayoutDialog({ personId, personName, currency, suggested, onClose, onDone }: Props) {
  const t = useTranslations('ownerAccounts.payout');
  const locale = useLocale() as NumberLocale;
  const accounts = useCashAccounts(true);
  const options = agencyAccounts(accounts.data?.items ?? [], currency);
  const { values, set, errors, formError, submitting, submit } = useZodForm({
    schema: payoutFormSchema,
    currencyOf: () => currency,
    initialValues: { accountId: '', method: PAYOUT_METHODS[0], amount: editableAmount(suggested, locale), date: today(), note: '' } satisfies PayoutFormValues,
    translate: useSchemaMessages(),
  });

  const save = submit(async (body) => {
    const res = await apiClient<{ balance: string }>(`/owners/${personId}/payouts`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    toast.success(t('done', { balance: formatMoney(res?.balance ?? '0', currency, { decimals: 2 }) }));
    onDone();
    onClose();
  });

  return (
    <Dialog open onClose={onClose} busy={submitting} size="md">
      <form onSubmit={save} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title', { name: personName })}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {formError != null && <ErrorNotice error={formError} fallback={t('error')} />}
          <p className="text-sm text-[var(--color-muted)]">{t('explain', { currency })}</p>
          <PaymentFields
            currency={currency}
            values={values}
            errors={errors}
            onField={(field, value) => set(field as keyof PayoutFormValues, value)}
            labels={{
              account: t('account'),
              accountPlaceholder: t('accountPlaceholder'),
              method: t('method'),
              amount: t('amount', { currency }),
              date: t('date'),
              note: t('note'),
            }}
            accounts={options}
            accountRequired
            methods={PAYOUT_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))}
          >
            {accounts.data !== null && options.length === 0 && (
              <p className="text-sm text-[var(--color-warning)]">{t('noAccounts', { currency })}</p>
            )}
          </PaymentFields>
        </DialogBody>
        <FormDialogFooter onCancel={onClose} busy={submitting} submitLabel={submitting ? t('saving') : t('confirm')} />
      </form>
    </Dialog>
  );
}
