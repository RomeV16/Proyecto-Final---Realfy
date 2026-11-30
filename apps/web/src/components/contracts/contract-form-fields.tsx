'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AdjustmentPeriod, AdjustmentType, Currency, GuaranteeType } from '@realfy/shared';
import { AmountInput } from '@/components/ui/amount-input';
import { amountIssue, MONEY, PERCENT_OPEN, type NumberLocale } from '@/lib/amount-input';
import { GuaranteeBadge } from './guarantee-badge';

/** Campos comunes del alta (asistente) y de la edición del contrato: ajuste y garantías. */

const INPUT =
  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30';

/** Modalidades que el cálculo de ajustes resuelve sin cargar tramos: el escalonado necesita sus escalones y no se ofrece. */
export const OFFERED_ADJUSTMENT_TYPES = Object.values(AdjustmentType).filter(
  (type) => type !== AdjustmentType.Escalonado,
);

/** Modalidades que piden un porcentaje. */
export function needsAdjustmentPct(type: string): boolean {
  return type === AdjustmentType.FixedPercent || type === AdjustmentType.Custom;
}

/* ──────────── Ajuste ──────────── */

export interface AdjustmentValues {
  adjustmentType: string;
  adjustmentPeriod: string;
  customAdjustmentPct: string;
}

interface AdjustmentFieldsProps {
  values: AdjustmentValues;
  errors?: Partial<Record<keyof AdjustmentValues, string>>;
  onChange: (key: keyof AdjustmentValues, value: string) => void;
  autoFocusType?: boolean;
}

export function AdjustmentFields({ values, errors = {}, onChange, autoFocusType }: AdjustmentFieldsProps) {
  const t = useTranslations('contracts.wizard');
  const tContracts = useTranslations('contracts');
  const border = (key: keyof AdjustmentValues) => (errors[key] ? 'border-red-300' : 'border-slate-200');

  return (
    <>
      <div className="grid max-w-sm grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contract-adj-type" className="mb-1 block text-xs font-medium text-slate-500">
            {t('step3.adjustmentType')} *
          </label>
          <select
            id="contract-adj-type"
            autoFocus={autoFocusType}
            aria-invalid={Boolean(errors.adjustmentType)}
            value={values.adjustmentType}
            onChange={(e) => onChange('adjustmentType', e.target.value)}
            className={`${INPUT} ${border('adjustmentType')}`}
          >
            <option value="">{t('step3.adjustmentTypePlaceholder')}</option>
            {OFFERED_ADJUSTMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {tContracts(`adjustmentTypes.${type}`)}
              </option>
            ))}
          </select>
          {errors.adjustmentType && <p className="mt-1 text-xs text-red-600">{errors.adjustmentType}</p>}
        </div>
        <div>
          <label htmlFor="contract-adj-period" className="mb-1 block text-xs font-medium text-slate-500">
            {t('step3.adjustmentPeriod')} *
          </label>
          <select
            id="contract-adj-period"
            aria-invalid={Boolean(errors.adjustmentPeriod)}
            value={values.adjustmentPeriod}
            onChange={(e) => onChange('adjustmentPeriod', e.target.value)}
            className={`${INPUT} ${border('adjustmentPeriod')}`}
          >
            <option value="">{t('step3.adjustmentPeriodPlaceholder')}</option>
            {Object.values(AdjustmentPeriod).map((period) => (
              <option key={period} value={period}>
                {tContracts(`adjustmentPeriods.${period}`)}
              </option>
            ))}
          </select>
          {errors.adjustmentPeriod && <p className="mt-1 text-xs text-red-600">{errors.adjustmentPeriod}</p>}
        </div>
      </div>

      {needsAdjustmentPct(values.adjustmentType) && (
        <div className="max-w-sm">
          <label htmlFor="contract-custom-pct" className="mb-1 block text-xs font-medium text-slate-500">
            {t('step3.customPercentage')} *
          </label>
          <AmountInput
            id="contract-custom-pct"
            spec={PERCENT_OPEN}
            aria-invalid={Boolean(errors.customAdjustmentPct)}
            value={values.customAdjustmentPct}
            onChange={(pct) => onChange('customAdjustmentPct', pct)}
            placeholder={t('step3.customPercentagePlaceholder')}
            className={`${INPUT} ${border('customAdjustmentPct')}`}
          />
          {errors.customAdjustmentPct && <p className="mt-1 text-xs text-red-600">{errors.customAdjustmentPct}</p>}
        </div>
      )}
    </>
  );
}

/* ──────────── Garantías ──────────── */

export interface GuaranteeDraft {
  /** Clave local para las listas de React. */
  _key: string;
  /** Id de la garantía ya guardada; vacío si es nueva. */
  id?: string;
  type: string;
  status?: string;
  description: string;
  amount: string;
  currency: string;
  issuer: string;
  policyNumber: string;
  startDate: string;
  endDate: string;
}

export function emptyGuarantee(currency: string): GuaranteeDraft {
  return {
    _key: crypto.randomUUID(),
    type: '',
    description: '',
    amount: '',
    currency,
    issuer: '',
    policyNumber: '',
    startDate: '',
    endDate: '',
  };
}

/** Errores de una garantía: sin tipo, o con un importe que no se lee en el idioma de la interfaz. */
export function guaranteeErrors(g: GuaranteeDraft, locale: NumberLocale): { type?: string; amount?: string } {
  const errors: { type?: string; amount?: string } = {};
  const hasData = Boolean(g.description || g.amount || g.issuer || g.policyNumber || g.startDate || g.endDate);
  if (!g.type && hasData) errors.type = 'typeRequired';
  if (g.amount.trim() && amountIssue(g.amount, locale, { ...MONEY, currency: g.currency })) errors.amount = 'amountInvalid';
  return errors;
}

interface GuaranteeFieldsProps {
  index: number;
  value: GuaranteeDraft;
  onChange: (key: keyof GuaranteeDraft, value: string) => void;
  onRemove?: () => void;
  removeLabel?: string;
  showErrors?: boolean;
}

export function GuaranteeFields({ index, value: g, onChange, onRemove, removeLabel, showErrors }: GuaranteeFieldsProps) {
  const t = useTranslations('contracts.wizard');
  const tContracts = useTranslations('contracts');
  const tCommon = useTranslations('common');
  const locale = useLocale() as NumberLocale;
  const errors = showErrors ? guaranteeErrors(g, locale) : {};

  return (
    <div className="space-y-3 rounded-lg bg-slate-50 p-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-700">#{index + 1}</span>
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-xs text-red-500 hover:text-red-700">
            {removeLabel ?? t('step4.removeGuarantee')}
          </button>
        )}
      </div>

      <div className="grid max-w-md grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.guaranteeType')}</label>
          <select
            value={g.type}
            aria-invalid={Boolean(errors.type)}
            onChange={(e) => onChange('type', e.target.value)}
            className={`${INPUT} ${errors.type ? 'border-red-300' : 'border-slate-200'}`}
          >
            <option value="">{t('step4.guaranteeTypePlaceholder')}</option>
            {Object.values(GuaranteeType).map((type) => (
              <option key={type} value={type}>
                {tContracts(`guaranteeTypes.${type}`)}
              </option>
            ))}
          </select>
          {errors.type && <p className="mt-1 text-xs text-red-600">{t('step4.typeRequired')}</p>}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.amount')}</label>
          <AmountInput
            spec={{ ...MONEY, currency: g.currency }}
            aria-invalid={Boolean(errors.amount)}
            value={g.amount}
            onChange={(amount) => onChange('amount', amount)}
            placeholder={t('step4.amountPlaceholder')}
            className={`${INPUT} ${errors.amount ? 'border-red-300' : 'border-slate-200'}`}
          />
          {errors.amount && <p className="mt-1 text-xs text-red-600">{t('step4.amountInvalid')}</p>}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.currency')}</label>
          <select
            value={g.currency}
            onChange={(e) => onChange('currency', e.target.value)}
            className={`${INPUT} border-slate-200`}
          >
            {Object.values(Currency).map((c) => (
              <option key={c} value={c}>
                {tCommon.has(`currencies.${c}`) ? tCommon(`currencies.${c}`) : c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="max-w-sm">
        <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.description_field')}</label>
        <input
          type="text"
          value={g.description}
          onChange={(e) => onChange('description', e.target.value)}
          placeholder={t('step4.descriptionPlaceholder')}
          className={`${INPUT} border-slate-200`}
        />
      </div>

      <div className="grid max-w-sm grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.issuer')}</label>
          <input
            type="text"
            value={g.issuer}
            onChange={(e) => onChange('issuer', e.target.value)}
            placeholder={t('step4.issuerPlaceholder')}
            className={`${INPUT} border-slate-200`}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.policyNumber')}</label>
          <input
            type="text"
            value={g.policyNumber}
            onChange={(e) => onChange('policyNumber', e.target.value)}
            placeholder={t('step4.policyNumberPlaceholder')}
            className={`${INPUT} border-slate-200`}
          />
        </div>
      </div>

      <div className="grid max-w-sm grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.startDate')}</label>
          <input
            type="date"
            value={g.startDate}
            onChange={(e) => onChange('startDate', e.target.value)}
            className={`${INPUT} border-slate-200`}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">{t('step4.endDate')}</label>
          <input
            type="date"
            value={g.endDate}
            onChange={(e) => onChange('endDate', e.target.value)}
            className={`${INPUT} border-slate-200`}
          />
        </div>
      </div>

      {g.type && g.endDate && (
        <div className="pt-1">
          <GuaranteeBadge type={g.type} endDate={g.endDate} />
        </div>
      )}
    </div>
  );
}
