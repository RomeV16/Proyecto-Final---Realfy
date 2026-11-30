'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ChargeTarget, PendingChargeKind } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import type { NumberLocale } from '@/lib/amount-input';
import { CHARGE_AMOUNT, CHARGE_BENEFICIARIES, MANUAL_CHARGE_KINDS, CHARGE_TARGETS, chargeFormSchema, isCreditNote, type ChargeFormValues } from '@/lib/charges';
import { useCan } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { AmountInput } from '@/components/ui/amount-input';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useState } from 'react';
import { ContractPicker, type PickerContract } from '@/components/contracts/contract-picker';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';
import { useChargeLessors } from './use-charge-targets';
import { today } from '@/lib/today';

const initialValues = (contractId: string): ChargeFormValues => ({
  contractId,
  propertyId: '',
  chargedTo: ChargeTarget.Inquilino,
  lessorPersonId: '',
  kind: PendingChargeKind.Reparacion,
  description: '',
  amount: '',
  currency: 'ARS',
  beneficiary: 'Locador',
  incurredAt: today(),
  targetPeriod: '',
  installments: '1',
  notes: '',
  creditReason: '',
});

interface Props {
  /** Contrato con el que se abre el formulario (por ejemplo, desde el detalle del contrato). */
  contractId?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Alta de un gasto o cargo del mes. Con cuotas se crea una por mes. */
export function ChargeQuickAdd({ contractId = '', onClose, onSaved }: Props) {
  const t = useTranslations('charges');
  const locale = useLocale() as NumberLocale;
  // Contrato y propiedad se eligen con búsqueda en el servidor: sin tope de 100 (DEF-259).
  const [contract, setContract] = useState<PickerContract | null>(
    contractId ? { id: contractId, label: t('form.thisContract'), propertyId: '' } : null,
  );
  const [property, setProperty] = useState<PickerProperty | null>(null);
  const tCommon = useTranslations('common');
  const { values, set, errors, formError, submitting, submit } = useZodForm({
    schema: chargeFormSchema,
    currencyOf: (v) => (v as unknown as ChargeFormValues).currency,
    initialValues: initialValues(contractId) as unknown as ChargeFormValues,
    translate: useSchemaMessages(),
  });

  const noContract = values.contractId === '';
  const toTenant = values.chargedTo === ChargeTarget.Inquilino;
  const toLessor = values.chargedTo === ChargeTarget.Locador;
  const lessors = useChargeLessors(values.contractId, values.propertyId, toLessor);
  // Un crédito al inquilino fuera de una devolución es una nota de crédito: Admin o Gerente, con motivo.
  const creditNote = isCreditNote(values as unknown as ChargeFormValues, locale);
  const canCredit = useCan('charges.creditNote');

  const save = submit(async (body) => {
    const res = await apiClient<{ items: { requiresUpfront: boolean }[] }>('/charges', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const upfront = res.items.filter((item) => item.requiresUpfront).length;
    toast.success(t('form.saved', { count: res.items.length }));
    if (upfront > 0) toast.info(t('form.upfrontNotice', { count: upfront }));
    onSaved();
    onClose();
  });

  return (
    <Dialog open onClose={onClose} busy={submitting} size="lg">
      <form onSubmit={save} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('form.title')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {formError != null && <ErrorNotice error={formError} fallback={t('form.saveError')} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('form.fields.chargedTo')} error={errors.chargedTo} hint={t(`form.hints.${values.chargedTo}`)}>
              {(c) => (
                <Select {...c} value={values.chargedTo} onChange={(e) => set('chargedTo', e.target.value)}>
                  {CHARGE_TARGETS.map((target) => (
                    <option key={target} value={target}>
                      {t(`targets.${target}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField label={t('form.fields.kind')} error={errors.kind}>
              {(c) => (
                <Select {...c} value={values.kind} onChange={(e) => set('kind', e.target.value)}>
                  {MANUAL_CHARGE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`kinds.${kind}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ContractPicker
              label={t('form.fields.contract')}
              value={contract}
              error={errors.contractId}
              hint={toTenant ? t('form.contractRequired') : t('form.contractOptional')}
              onChange={(picked) => {
                setContract(picked);
                set('contractId', picked?.id ?? '');
              }}
            />
            {noContract && (
              <PropertyPicker
                label={t('form.fields.property')}
                value={property}
                error={errors.propertyId}
                onChange={(picked) => {
                  setProperty(picked);
                  set('propertyId', picked?.id ?? '');
                }}
              />
            )}
          </div>
          {toLessor && (
            <FormField label={t('form.fields.lessor')} hint={t('form.lessorHint')} error={errors.lessorPersonId}>
              {(c) => (
                <Select {...c} value={values.lessorPersonId} onChange={(e) => set('lessorPersonId', e.target.value)}>
                  <option value="">{t('form.allLessors')}</option>
                  {lessors.map((lessor) => (
                    <option key={lessor.personId} value={lessor.personId}>
                      {lessor.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          )}
          <FormField label={t('form.fields.description')} error={errors.description}>
            {(c) => <Input {...c} value={values.description} onChange={(e) => set('description', e.target.value)} />}
          </FormField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField label={t('form.fields.amount')} hint={t('form.amountHint')} error={errors.amount}>
              {(c) => (
                <AmountInput
                  {...c}
                  spec={{ ...CHARGE_AMOUNT, currency: (values as unknown as ChargeFormValues).currency }}
                  placeholder={locale === 'en' ? '8,000.50' : '8.000,50'}
                  value={values.amount}
                  onChange={(v) => set('amount', v)}
                />
              )}
            </FormField>
            <FormField label={t('form.fields.incurredAt')} error={errors.incurredAt}>
              {(c) => <Input {...c} type="date" value={values.incurredAt} onChange={(e) => set('incurredAt', e.target.value)} />}
            </FormField>
            <FormField label={t('form.fields.beneficiary')} hint={t('form.beneficiaryHint')} error={errors.beneficiary}>
              {(c) => (
                <Select {...c} value={values.beneficiary} onChange={(e) => set('beneficiary', e.target.value)}>
                  {CHARGE_BENEFICIARIES.map((who) => (
                    <option key={who} value={who}>
                      {t(`beneficiaries.${who}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('form.fields.targetPeriod')} hint={t('form.targetPeriodHint')} error={errors.targetPeriod}>
              {(c) => <Input {...c} type="month" value={values.targetPeriod} onChange={(e) => set('targetPeriod', e.target.value)} />}
            </FormField>
            <FormField label={t('form.fields.installments')} hint={t('form.installmentsHint')} error={errors.installments}>
              {(c) => (
                <Input {...c} inputMode="numeric" value={values.installments} onChange={(e) => set('installments', e.target.value)} />
              )}
            </FormField>
          </div>
          {creditNote &&
            (canCredit ? (
              <FormField label={t('form.fields.creditReason')} hint={t('form.creditReasonHint')} error={errors.creditReason}>
                {(c) => (
                  <Input {...c} value={(values as unknown as ChargeFormValues).creditReason ?? ''} onChange={(e) => set('creditReason', e.target.value)} />
                )}
              </FormField>
            ) : (
              <p role="alert" className="text-sm text-[var(--color-warning)]">
                {t('form.creditOnlyManagers')}
              </p>
            ))}
          <FormField label={t('form.fields.notes')} error={errors.notes}>
            {(c) => <Textarea {...c} rows={2} value={values.notes} onChange={(e) => set('notes', e.target.value)} />}
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? t('form.saving') : tCommon('save')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
