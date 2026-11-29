'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AdjustmentBase,
  AdjustmentPeriod,
  AdjustmentType,
  ContractAgreementKind,
  PaymentFlow,
  RULE_CHANGING_AGREEMENT_KINDS,
} from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { todayIso } from '@/lib/today';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

export interface AgreementRow {
  id: string;
  kind: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  documentUrl: string | null;
  notes: string | null;
}

/** La prórroga y la renovación mueven fechas y períodos: tienen su propia pantalla. */
const KINDS = Object.values(ContractAgreementKind).filter(
  (kind) => kind !== ContractAgreementKind.Prorroga && kind !== ContractAgreementKind.Renovacion,
);

const DECIMAL = /^\d+(\.\d{1,2})?$/;

interface AgreementDialogProps {
  contractId: string;
  open: boolean;
  /** Convenio que se corrige; sin él, se carga uno nuevo. */
  agreement?: AgreementRow | null;
  onClose: () => void;
  onSaved: () => void;
}

interface FormState {
  kind: string;
  effectiveFrom: string;
  effectiveTo: string;
  documentUrl: string;
  notes: string;
  adjustmentType: string;
  adjustmentPeriod: string;
  adjustmentBase: string;
  indexLagMonths: string;
  customPct: string;
  dueDay: string;
  paymentFlow: string;
  rentOverride: string;
  discountPct: string;
  discountAmount: string;
}

const day = (value?: string | null) => (value ? value.slice(0, 10) : '');

function initial(agreement?: AgreementRow | null): FormState {
  return {
    kind: agreement?.kind ?? ContractAgreementKind.CambioRegla,
    effectiveFrom: agreement ? day(agreement.effectiveFrom) : todayIso(),
    effectiveTo: day(agreement?.effectiveTo),
    documentUrl: agreement?.documentUrl ?? '',
    notes: agreement?.notes ?? '',
    adjustmentType: '',
    adjustmentPeriod: '',
    adjustmentBase: '',
    indexLagMonths: '',
    customPct: '',
    dueDay: '',
    paymentFlow: '',
    rentOverride: '',
    discountPct: '',
    discountAmount: '',
  };
}

/**
 * Carga o corrige un convenio del contrato. Los que cambian las reglas llevan lo que cambia
 * (lo que se deja en blanco sigue como estaba); al corregir uno ya cargado solo se tocan su
 * fin, su documento y sus notas, porque las reglas que fijó ya rigieron.
 */
export function AgreementDialog({ contractId, open, agreement, onClose, onSaved }: AgreementDialogProps) {
  const t = useTranslations('contractRules.agreementForm');
  const tRules = useTranslations('contractRules');
  const tContracts = useTranslations('contracts');
  const editing = Boolean(agreement);
  const [form, setForm] = useState<FormState>(() => initial(agreement));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  const changesRules = (RULE_CHANGING_AGREEMENT_KINDS as readonly string[]).includes(form.kind);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors({});
  }

  function termsPatch(): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    if (form.adjustmentType) patch.adjustmentType = form.adjustmentType;
    if (form.adjustmentPeriod) patch.adjustmentPeriod = form.adjustmentPeriod;
    if (form.adjustmentBase) patch.adjustmentBase = form.adjustmentBase;
    if (form.indexLagMonths !== '') patch.indexLagMonths = Number(form.indexLagMonths);
    if (form.dueDay !== '') patch.dueDay = Number(form.dueDay);
    if (form.paymentFlow) patch.paymentFlow = form.paymentFlow;
    // Importes y porcentajes viajan como texto decimal.
    for (const key of ['customPct', 'rentOverride', 'discountPct', 'discountAmount'] as const) {
      if (form[key].trim()) patch[key] = form[key].trim().replace(',', '.');
    }
    return patch;
  }

  function validate(patch: Record<string, unknown>): Record<string, string> {
    const found: Record<string, string> = {};
    if (!editing && !form.effectiveFrom) found.effectiveFrom = t('fromRequired');
    if (form.effectiveTo && form.effectiveFrom && form.effectiveTo <= form.effectiveFrom) {
      found.effectiveTo = t('toAfterFrom');
    }
    if (form.documentUrl.trim() && !/^https?:\/\//i.test(form.documentUrl.trim())) found.documentUrl = t('urlInvalid');
    if (!editing && changesRules && Object.keys(patch).length === 0) found.termsPatch = t('patchRequired');
    for (const key of ['customPct', 'rentOverride', 'discountPct', 'discountAmount'] as const) {
      const value = form[key].trim().replace(',', '.');
      if (value && !DECIMAL.test(value)) found[key] = t('decimalInvalid');
    }
    if (form.dueDay !== '' && !(Number(form.dueDay) >= 1 && Number(form.dueDay) <= 28)) found.dueDay = t('dueDayInvalid');
    if (form.indexLagMonths !== '' && !(Number(form.indexLagMonths) >= 0 && Number(form.indexLagMonths) <= 12)) {
      found.indexLagMonths = t('lagInvalid');
    }
    return found;
  }

  async function save() {
    const patch = termsPatch();
    const found = validate(patch);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (editing && agreement) {
        await apiClient(`/contracts/${contractId}/agreements/${agreement.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            effectiveTo: form.effectiveTo || null,
            documentUrl: form.documentUrl.trim() || null,
            notes: form.notes.trim() || null,
          }),
        });
      } else {
        await apiClient(`/contracts/${contractId}/agreements`, {
          method: 'POST',
          body: JSON.stringify({
            kind: form.kind,
            effectiveFrom: form.effectiveFrom,
            ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
            ...(form.documentUrl.trim() ? { documentUrl: form.documentUrl.trim() } : {}),
            ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
            ...(changesRules ? { termsPatch: patch } : {}),
          }),
        });
      }
      toast.success(editing ? t('updated') : t('created'));
      onSaved();
      onClose();
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} size="lg" busy={saving}>
      <DialogHeader>
        <h2 className="text-base font-semibold text-slate-900">{editing ? t('editTitle') : t('title')}</h2>
      </DialogHeader>
      <DialogBody>
        <div className="space-y-4">
          {!editing && (
            <FormField label={t('kind')}>
              {(c) => (
                <Select {...c} value={form.kind} onChange={(e) => set('kind', e.target.value)}>
                  {KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {tRules(`kinds.${kind}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label={t('effectiveFrom')} error={errors.effectiveFrom}>
              {(c) => (
                <Input
                  {...c}
                  type="date"
                  value={form.effectiveFrom}
                  disabled={editing}
                  onChange={(e) => set('effectiveFrom', e.target.value)}
                />
              )}
            </FormField>
            <FormField label={t('effectiveTo')} error={errors.effectiveTo} hint={t('effectiveToHint')}>
              {(c) => <Input {...c} type="date" value={form.effectiveTo} onChange={(e) => set('effectiveTo', e.target.value)} />}
            </FormField>
          </div>
          <FormField label={t('documentUrl')} error={errors.documentUrl}>
            {(c) => (
              <Input {...c} value={form.documentUrl} placeholder="https://" onChange={(e) => set('documentUrl', e.target.value)} />
            )}
          </FormField>
          <FormField label={t('notes')}>
            {(c) => <Input {...c} value={form.notes} onChange={(e) => set('notes', e.target.value)} />}
          </FormField>

          {!editing && changesRules && (
            <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
              <legend className="px-1 text-xs font-medium text-slate-600">{t('changes')}</legend>
              <p className="text-xs text-slate-500">{t('changesHint')}</p>
              {errors.termsPatch && <p className="text-xs text-red-600">{errors.termsPatch}</p>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label={tRules('adjustmentType')}>
                  {(c) => (
                    <Select {...c} value={form.adjustmentType} onChange={(e) => set('adjustmentType', e.target.value)}>
                      <option value="">{t('unchanged')}</option>
                      {Object.values(AdjustmentType).map((type) => (
                        <option key={type} value={type}>
                          {tContracts(`adjustmentTypes.${type}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label={tRules('adjustmentPeriod')}>
                  {(c) => (
                    <Select {...c} value={form.adjustmentPeriod} onChange={(e) => set('adjustmentPeriod', e.target.value)}>
                      <option value="">{t('unchanged')}</option>
                      {Object.values(AdjustmentPeriod).map((period) => (
                        <option key={period} value={period}>
                          {tContracts(`adjustmentPeriods.${period}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label={tRules('adjustmentBase')}>
                  {(c) => (
                    <Select {...c} value={form.adjustmentBase} onChange={(e) => set('adjustmentBase', e.target.value)}>
                      <option value="">{t('unchanged')}</option>
                      {Object.values(AdjustmentBase).map((base) => (
                        <option key={base} value={base}>
                          {tRules(`bases.${base}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label={tRules('indexLagMonths')} error={errors.indexLagMonths}>
                  {(c) => (
                    <Input {...c} inputMode="numeric" value={form.indexLagMonths} placeholder={t('unchanged')} onChange={(e) => set('indexLagMonths', e.target.value.replace(/\D/g, ''))} />
                  )}
                </FormField>
                <FormField label={tRules('customPct')} error={errors.customPct}>
                  {(c) => <Input {...c} inputMode="decimal" value={form.customPct} placeholder={t('unchanged')} onChange={(e) => set('customPct', e.target.value)} />}
                </FormField>
                <FormField label={tRules('dueDay')} error={errors.dueDay}>
                  {(c) => <Input {...c} inputMode="numeric" value={form.dueDay} placeholder={t('unchanged')} onChange={(e) => set('dueDay', e.target.value.replace(/\D/g, ''))} />}
                </FormField>
                <FormField label={tRules('paymentFlow')}>
                  {(c) => (
                    <Select {...c} value={form.paymentFlow} onChange={(e) => set('paymentFlow', e.target.value)}>
                      <option value="">{t('unchanged')}</option>
                      {Object.values(PaymentFlow).map((flow) => (
                        <option key={flow} value={flow}>
                          {tRules(`flows.${flow}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label={tRules('rentOverride')} error={errors.rentOverride}>
                  {(c) => <Input {...c} inputMode="decimal" value={form.rentOverride} placeholder={t('unchanged')} onChange={(e) => set('rentOverride', e.target.value)} />}
                </FormField>
                <FormField label={tRules('discountPct')} error={errors.discountPct}>
                  {(c) => <Input {...c} inputMode="decimal" value={form.discountPct} placeholder={t('unchanged')} onChange={(e) => set('discountPct', e.target.value)} />}
                </FormField>
                <FormField label={tRules('discountAmount')} error={errors.discountAmount}>
                  {(c) => <Input {...c} inputMode="decimal" value={form.discountAmount} placeholder={t('unchanged')} onChange={(e) => set('discountAmount', e.target.value)} />}
                </FormField>
              </div>
            </fieldset>
          )}
          {saveError != null && <ErrorNotice error={saveError} fallback={t('saveError')} />}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={saving}>
          {t('cancel')}
        </Button>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? t('saving') : t('save')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
