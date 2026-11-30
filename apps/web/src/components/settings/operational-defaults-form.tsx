'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  CompensationScope,
  ContractTotalMode,
  DEFAULT_OPERATIONAL_DEFAULTS,
  FeePayerChoice,
  FeeVatMode,
  LESSOR_INVOICE_VAT_RATES,
  LessorChargeTiming,
  LessorDirectOwes,
  LessorInvoiceScope,
  LessorInvoiceWhen,
  PartialAllocation,
  ReceiptSeriesMode,
  SalesDepositHolder,
  StaffCommissionBase,
  operationalDefaultsFromForm,
  operationalDefaultsToForm,
  type OperationalDefaults,
  type OperationalDefaultsFormInput,
} from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { useCan } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { FormShell } from '@/components/ui/form-shell';
import { AmountInput } from '@/components/ui/amount-input';
import { WHOLE, type NumberLocale } from '@/lib/amount-input';
import { DEFAULTS_NUMBER_FIELDS, defaultsToTyped, operationalDefaultsTypedSchema } from '@/lib/operational-defaults-input';
import { Select } from '@/components/ui/select';
import { CONVENTION_OPTIONS, isConventionField } from '@/lib/liquidation-conventions';
import { Skeleton } from '@/components/ui/skeleton';
import { BillFetchingSettingsForm } from './bill-fetching-settings';
import { PenaltyConfigForm } from './penalty-config-form';

/** Campos que son una casilla (sí / no). */
type CheckField =
  | 'allowProvisional'
  | 'feeAdjustInstallments'
  | 'cashCustodyInAgencyBalance'
  | 'cashReceiptWhenLessorReceives'
  | 'salesRequireDocsForBoleto'
  | 'collectionsEnabled'
  | 'collectionsRepeatLastLevel';
type FieldName = Exclude<keyof OperationalDefaultsFormInput, CheckField>;

/** Opciones de honorarios, de caja y cobros y de la cuenta corriente del locador que se eligen de una lista. */
const CASH_OPTIONS = {
  feePayer: Object.values(FeePayerChoice),
  feeContractTotalMode: Object.values(ContractTotalMode),
  feeVatMode: Object.values(FeeVatMode),
  feeStaffCommissionBase: Object.values(StaffCommissionBase),
  cashLessorDirectOwes: Object.values(LessorDirectOwes),
  cashPartialAllocation: Object.values(PartialAllocation),
  cashReceiptSeries: Object.values(ReceiptSeriesMode),
  cashCompensationScope: Object.values(CompensationScope),
  ownerLessorChargeTiming: Object.values(LessorChargeTiming),
  invoicingScope: Object.values(LessorInvoiceScope),
  invoicingWhen: Object.values(LessorInvoiceWhen),
  invoicingVatPct: LESSOR_INVOICE_VAT_RATES.map(String),
  salesDefaultDepositHolder: Object.values(SalesDepositHolder),
} as const;

/** Campos de texto que pueden quedar vacíos (vacío = el comportamiento de fábrica). */
const OPTIONAL_FIELDS: readonly FieldName[] = ['ownerStatementCloseDay'];
type CashOptionField = keyof typeof CASH_OPTIONS;

const isCashOption = (field: FieldName): field is CashOptionField => field in CASH_OPTIONS;

/** Las alícuotas de IVA se muestran como porcentaje (su clave tendría un punto: 10.5). */
const isVatField = (field: string) => field === 'invoicingVatPct';

/** Campos de cada sección, en el orden en que se muestran; las casillas van debajo. */
const SECTIONS: { key: string; fields: FieldName[]; checks?: CheckField[] }[] = [
  { key: 'rent', fields: ['dueDay', 'leadDays', 'ipcLagMonths', 'skippedAdjustmentsMode'], checks: ['allowProvisional'] },
  {
    key: 'liquidation',
    fields: ['prorationMode', 'midMonthAdjustmentMode', 'firstDueMode', 'fixedDiscountProration', 'lateAdjustmentBilling'],
  },
  { key: 'fees', fields: ['commissionPct', 'feeAlta', 'feeRenovacion', 'feeVentaConstruido', 'feeVentaLote'] },
  {
    key: 'feeTerms',
    fields: [
      'feePayer',
      'feeLessorSharePct',
      'feeInstallments',
      'feeContractTotalMode',
      'feeVatMode',
      'feeVatPct',
      'feeStaffCommissionPct',
      'feeStaffCommissionBase',
    ],
    checks: ['feeAdjustInstallments'],
  },
  { key: 'valuation', fields: ['valuationUsd', 'upfrontThresholdFees', 'upfrontBasis'] },
  {
    key: 'collection',
    fields: ['firstReminderDays', 'everyDays', 'collectionsMaxLevel', 'collectionsLetterTermDays'],
    checks: ['collectionsEnabled', 'collectionsRepeatLastLevel'],
  },
  { key: 'expiry', fields: ['redDays', 'yellowDays'] },
  { key: 'repairs', fields: ['repairPreauthLimit', 'repairMgmtFeePct'] },
  {
    key: 'cash',
    fields: ['cashLessorDirectOwes', 'cashPartialAllocation', 'cashReceiptSeries', 'cashCompensationScope'],
    checks: ['cashCustodyInAgencyBalance', 'cashReceiptWhenLessorReceives'],
  },
  { key: 'ownerAccounts', fields: ['ownerStatementCloseDay', 'ownerLessorChargeTiming'] },
  { key: 'invoicing', fields: ['invoicingScope', 'invoicingWhen', 'invoicingVatPct'] },
  { key: 'messaging', fields: ['messagingFromHour', 'messagingUntilHour'] },

  {
    key: 'sales',
    fields: ['salesReservationDays', 'salesDefaultDepositHolder'],
    checks: ['salesRequireDocsForBoleto'],
  },
];

const DEFAULT_FORM = operationalDefaultsToForm(DEFAULT_OPERATIONAL_DEFAULTS);

function DefaultsForm({
  saved,
  onSaved,
}: {
  saved: OperationalDefaults;
  onSaved: (values: OperationalDefaults) => void;
}) {
  const t = useTranslations('operationalDefaults');
  const tConv = useTranslations('liquidationConventions');
  const locale = useLocale() as NumberLocale;
  const typedDefault = defaultsToTyped(DEFAULT_FORM, locale);
  const optionLabel = (field: CashOptionField, option: string) =>
    isVatField(field) ? (option === '0' ? t('fields.invoicingVatPct.zero') : `${option} %`) : t(`fields.${field}.options.${option}`);
  const { values, set, setValues, errors, formError, submitting, submit } = useZodForm({
    schema: operationalDefaultsTypedSchema,
    initialValues: defaultsToTyped(operationalDefaultsToForm(saved), locale),
    translate: useSchemaMessages(),
  });

  const handleSubmit = submit(async (data) => {
    const result = await apiClient<OperationalDefaults>('/tenants/me/operational-defaults', {
      method: 'PUT',
      // El formulario no edita las convenciones de depósitos: se reenvían tal como están guardadas.
      body: JSON.stringify({ ...operationalDefaultsFromForm(data), deposits: saved.deposits }),
    });
    onSaved(result);
    toast.success(t('saved'));
  });

  return (
    <FormShell
      onSubmit={handleSubmit}
      submitLabel={submitting ? t('saving') : t('save')}
      submitBusy={submitting}
      secondaryAction={{ label: t('restore'), onClick: () => setValues(typedDefault) }}
      className="max-w-3xl"
    >
      {formError != null && <ErrorNotice error={formError} fallback={t('saveError')} />}
      {SECTIONS.map((section) => (
        <FormShell.Section
          key={section.key}
          title={t(`sections.${section.key}.title`)}
          description={t(`sections.${section.key}.description`)}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {section.fields.map((field) =>
              isCashOption(field) ? (
                <FormField
                  key={field}
                  label={t(`fields.${field}.label`)}
                  hint={t(`fields.${field}.hint`, { value: optionLabel(field, DEFAULT_FORM[field]) })}
                  error={errors[field]}
                  required
                >
                  {(c) => (
                    <Select {...c} value={values[field]} onChange={(e) => set(field, e.target.value as never)}>
                      {CASH_OPTIONS[field].map((option) => (
                        <option key={option} value={option}>
                          {optionLabel(field, option)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              ) : isConventionField(field) ? (
                <FormField
                  key={field}
                  label={tConv(`${field}.label`)}
                  hint={tConv(`${field}.hint`, { value: tConv(`${field}.options.${DEFAULT_FORM[field]}`) })}
                  error={errors[field]}
                  required
                >
                  {(c) => (
                    <Select {...c} value={values[field]} onChange={(e) => set(field, e.target.value as never)}>
                      {CONVENTION_OPTIONS[field].map((option) => (
                        <option key={option} value={option}>
                          {tConv(`${field}.options.${option}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              ) : (
                <FormField
                  key={field}
                  label={t(`fields.${field}.label`)}
                  hint={t(`fields.${field}.hint`, { value: typedDefault[field] })}
                  error={errors[field]}
                  required={!OPTIONAL_FIELDS.includes(field)}
                >
                  {(c) => (
                    <AmountInput
                      {...c}
                      spec={DEFAULTS_NUMBER_FIELDS[field] ?? WHOLE}
                      value={values[field]}
                      onChange={(v) => set(field, v)}
                    />
                  )}
                </FormField>
              ),
            )}
          </div>
          {section.checks?.map((field) => (
            <label key={field} className="mt-4 flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[var(--color-brand-500)]"
                checked={values[field]}
                onChange={(e) => set(field, e.target.checked)}
              />
              <span>
                <span className="block font-medium">{t(`fields.${field}.label`)}</span>
                <span className="block text-[var(--color-muted)]">{t(`fields.${field}.hint`)}</span>
              </span>
            </label>
          ))}
        </FormShell.Section>
      ))}
    </FormShell>
  );
}

/** Configuración → Valores por defecto: de acá parten las reglas de cada contrato nuevo. */
export function OperationalDefaultsManager() {
  const t = useTranslations('operationalDefaults');
  const canManage = useCan('operationalDefaults.manage');
  const [saved, setSaved] = useState<OperationalDefaults | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      setSaved(await apiClient<OperationalDefaults>('/tenants/me/operational-defaults'));
      setLoadError(null);
    } catch (err) {
      setLoadError(err);
    }
  }, []);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  if (!canManage) {
    return <p className="text-sm text-[var(--color-muted)]">{t('readOnly')}</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">{t('subtitle')}</p>
      </div>
      {loadError != null && <ErrorNotice error={loadError} fallback={t('loadError')} />}
      {loadError == null && saved === null && <Skeleton className="h-64 w-full max-w-3xl" />}
      {saved !== null && <DefaultsForm saved={saved} onSaved={setSaved} />}
      {saved !== null && <BillFetchingSettingsForm saved={saved} onSaved={setSaved} />}
      {saved !== null && <PenaltyConfigForm />}
    </div>
  );
}
