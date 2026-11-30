'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AmountInput } from '@/components/ui/amount-input';
import { amountIssue, editableAmount, MONEY, MONEY_POSITIVE, PERCENT_OPEN, readAmount, type NumberLocale } from '@/lib/amount-input';
import { ContractType, GuaranteeStatus, PersonRole } from '@realfy/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { useCan } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Spinner } from '@/components/ui/spinner';
import { PersonPicker } from '@/components/parties/person-picker';
import { LessorsSection } from '@/components/parties/lessors-section';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';
import type { ContractLessor, PartyPerson } from '@/components/parties/parties';
import {
  AdjustmentFields,
  GuaranteeFields,
  emptyGuarantee,
  guaranteeErrors,
  needsAdjustmentPct,
  type AdjustmentValues,
  type GuaranteeDraft,
} from './contract-form-fields';

/* ──────────── Tipos de la respuesta de GET /contracts/:id ──────────── */

interface EditableContract {
  id: string;
  contractType: string;
  status: string;
  propertyId: string;
  startDate: string;
  endDate: string;
  rentAmount: string | number;
  rentCurrency: string;
  adjustmentType: string;
  adjustmentPeriod: string;
  customAdjustmentPct?: string | number | null;
  notes?: string | null;
  property?: PickerProperty;
  persons: Array<{ id: string; role: string; person: PartyPerson }>;
  lessors?: ContractLessor[];
  guarantees: Array<{
    id: string;
    type: string;
    status: string;
    description?: string | null;
    amount?: string | number | null;
    currency?: string | null;
    issuer?: string | null;
    policyNumber?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  }>;
}

interface GeneralForm extends AdjustmentValues {
  property: PickerProperty | null;
  contractType: string;
  startDate: string;
  endDate: string;
  rentAmount: string;
  rentCurrency: string;
  notes: string;
}

const day = (value?: string | null) => (value ? value.slice(0, 10) : '');

function generalOf(c: EditableContract, locale: NumberLocale): GeneralForm {
  return {
    property: c.property ?? null,
    contractType: c.contractType,
    startDate: day(c.startDate),
    endDate: day(c.endDate),
    rentAmount: editableAmount(c.rentAmount, locale),
    rentCurrency: c.rentCurrency,
    adjustmentType: c.adjustmentType,
    adjustmentPeriod: c.adjustmentPeriod,
    customAdjustmentPct: c.customAdjustmentPct == null ? '' : editableAmount(c.customAdjustmentPct, locale),
    notes: c.notes ?? '',
  };
}

function guaranteeOf(g: EditableContract['guarantees'][number], fallbackCurrency: string, locale: NumberLocale): GuaranteeDraft {
  return {
    _key: g.id,
    id: g.id,
    type: g.type,
    status: g.status,
    description: g.description ?? '',
    amount: g.amount == null ? '' : editableAmount(g.amount, locale),
    currency: g.currency ?? fallbackCurrency,
    issuer: g.issuer ?? '',
    policyNumber: g.policyNumber ?? '',
    startDate: day(g.startDate),
    endDate: day(g.endDate),
  };
}

/** Cuerpo de una garantía: vacío se manda como `null` para poder borrar un dato. */
function guaranteeBody(g: GuaranteeDraft, locale: NumberLocale) {
  return {
    type: g.type,
    description: g.description.trim() || null,
    amount: readAmount(g.amount, locale, { ...MONEY, currency: g.currency }) ?? null,
    currency: g.amount.trim() ? g.currency : null,
    issuer: g.issuer.trim() || null,
    policyNumber: g.policyNumber.trim() || null,
    startDate: g.startDate || null,
    endDate: g.endDate || null,
  };
}

const CARD = 'space-y-4 rounded-xl border border-slate-200 bg-white p-6';
const INPUT =
  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30';

/* ──────────── Pantalla ──────────── */

/**
 * Corrección de un contrato. En Borrador se edita todo: propiedad, tipo, fechas, alquiler,
 * moneda, ajuste, partes y garantías. En un contrato activo solo lo que no mueve liquidaciones
 * ya emitidas (notas, fin pactado, garantes y garantías); el resto va por
 * el ajuste, el convenio, la prórroga o la renovación.
 */
export function ContractEdit({ contractId }: { contractId: string }) {
  const t = useTranslations('contracts.edit');
  const tw = useTranslations('contracts.wizard');
  const tContracts = useTranslations('contracts');
  const tCommon = useTranslations('common');
  const tAll = useTranslations();
  const locale = useLocale() as NumberLocale;
  const confirm = useConfirm();
  const router = useRouter();
  const canManage = useCan('contracts.manage');

  const [contract, setContract] = useState<EditableContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [notFound, setNotFound] = useState(false);

  const [form, setForm] = useState<GeneralForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState('');

  const [guarantees, setGuarantees] = useState<GuaranteeDraft[]>([]);
  const [shownErrors, setShownErrors] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await apiClient<EditableContract>(`/contracts/${contractId}`);
      setContract(res);
      setLoadError(null);
      setNotFound(false);
      return res;
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) setNotFound(true);
      else setLoadError(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [contractId]);

  // Primera lectura: arma el formulario. Las lecturas posteriores (después de sumar o quitar una parte)
  // refrescan las listas sin pisar lo que se está escribiendo en los datos generales.
  useEffect(() => {
    void load().then((res) => {
      if (!res) return;
      setForm(generalOf(res, locale));
      setGuarantees(res.guarantees.map((g) => guaranteeOf(g, res.rentCurrency, locale)));
    });
  }, [load, locale]);

  const refresh = useCallback(async () => {
    const res = await load();
    if (res) {
      setGuarantees((prev) => {
        // Las garantías nuevas todavía sin guardar se conservan.
        const unsaved = prev.filter((g) => !g.id);
        return [...res.guarantees.map((g) => guaranteeOf(g, res.rentCurrency, locale)), ...unsaved];
      });
    }
  }, [load, locale]);

  const isDraft = contract?.status === 'Borrador';
  const editable = contract?.status === 'Borrador' || contract?.status === 'Activo';

  const inquilinos = useMemo(() => (contract?.persons ?? []).filter((p) => p.role === PersonRole.Inquilino), [contract]);
  const garantes = useMemo(() => (contract?.persons ?? []).filter((p) => p.role === PersonRole.Garante), [contract]);

  function setField<K extends keyof GeneralForm>(key: K, value: GeneralForm[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    setErrors({});
  }

  function validate(f: GeneralForm): Record<string, string> {
    const found: Record<string, string> = {};
    if (isDraft) {
      if (!f.property) found.propertyId = tw('validation.property');
      if (!f.startDate) found.startDate = tw('validation.startDate');
      if (readAmount(f.rentAmount, locale, { ...MONEY_POSITIVE, currency: f.rentCurrency }) === null) {
        const issue = amountIssue(f.rentAmount, locale, { ...MONEY_POSITIVE, currency: f.rentCurrency });
        found.rentAmount = issue ? tAll(issue) : tw('validation.rentAmount');
      }
    }
    if (!f.endDate) found.endDate = tw('validation.endDateRequired');
    else if (f.startDate && f.endDate <= f.startDate) found.endDate = tw('validation.endDate');
    if (isDraft) {
      if (!f.adjustmentType) found.adjustmentType = tw('validation.adjustmentType');
      if (!f.adjustmentPeriod) found.adjustmentPeriod = tw('validation.adjustmentPeriod');
      if (needsAdjustmentPct(f.adjustmentType) && !(Number(readAmount(f.customAdjustmentPct, locale, PERCENT_OPEN)) > 0)) {
        found.customAdjustmentPct = tw('validation.customPct');
      }
    }
    return found;
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!contract || !form) return;
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    // Solo viaja lo que cambió, y los importes como texto decimal.
    const original = generalOf(contract, locale);
    const body: Record<string, unknown> = {};
    if (isDraft) {
      if (form.property && form.property.id !== contract.propertyId) body.propertyId = form.property.id;
      if (form.contractType !== original.contractType) body.contractType = form.contractType;
      if (form.startDate !== original.startDate) body.startDate = form.startDate;
      if (form.rentAmount.trim() !== original.rentAmount) body.rentAmount = readAmount(form.rentAmount, locale, { ...MONEY_POSITIVE, currency: form.rentCurrency });
      if (form.rentCurrency !== original.rentCurrency) body.rentCurrency = form.rentCurrency;
      // La modalidad de ajuste de un contrato en curso se cambia con un convenio, no desde acá.
      if (form.adjustmentType !== original.adjustmentType) body.adjustmentType = form.adjustmentType;
      if (form.adjustmentPeriod !== original.adjustmentPeriod) body.adjustmentPeriod = form.adjustmentPeriod;
      if (needsAdjustmentPct(form.adjustmentType) && form.customAdjustmentPct.trim() !== original.customAdjustmentPct) {
        body.customAdjustmentPct = readAmount(form.customAdjustmentPct, locale, PERCENT_OPEN);
      }
    }
    if (form.endDate !== original.endDate) body.endDate = form.endDate;
    if (form.notes !== original.notes) body.notes = form.notes;
    if (Object.keys(body).length === 0) {
      toast.info(t('nothingToSave'));
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await apiClient(`/contracts/${contract.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast.success(t('saved'));
      const res = await load();
      if (res) setForm(generalOf(res, locale));
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  }

  /** Corre una acción sobre las partes o las garantías y vuelve a leer lo que cambió. */
  async function act(key: string, run: () => Promise<unknown>, success: string) {
    setBusy(key);
    setActionError(null);
    try {
      await run();
      toast.success(success);
      await refresh();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy('');
    }
  }

  function addPerson(person: PartyPerson | null, role: string) {
    if (!person || !contract) return;
    void act(
      `add-${role}`,
      () =>
        apiClient(`/contracts/${contract.id}/persons`, {
          method: 'POST',
          body: JSON.stringify({ personId: person.id, role }),
        }),
      t('personAdded'),
    );
  }

  async function removePerson(row: { id: string; person: PartyPerson }) {
    if (!contract) return;
    const ok = await confirm({
      title: t('removePersonTitle'),
      body: t('removePersonBody', { name: `${row.person.firstName} ${row.person.lastName}` }),
      confirmLabel: t('remove'),
      tone: 'danger',
    });
    if (!ok) return;
    await act(
      `remove-${row.id}`,
      () => apiClient(`/contracts/${contract.id}/persons/${row.id}`, { method: 'DELETE' }),
      t('personRemoved'),
    );
  }

  function changeGuarantee(index: number, key: keyof GuaranteeDraft, value: string) {
    setGuarantees((prev) => prev.map((g, i) => (i === index ? { ...g, [key]: value } : g)));
  }

  function saveGuarantee(index: number) {
    if (!contract) return;
    const g = guarantees[index];
    setShownErrors((prev) => new Set(prev).add(g._key));
    if (!g.type || Object.keys(guaranteeErrors(g, locale)).length > 0) return;
    void act(
      `guarantee-${g._key}`,
      () =>
        g.id
          ? apiClient(`/contracts/${contract.id}/guarantees/${g.id}`, {
              method: 'PATCH',
              body: JSON.stringify(guaranteeBody(g, locale)),
            })
          : apiClient(`/contracts/${contract.id}/guarantees`, {
              method: 'POST',
              body: JSON.stringify({
                ...guaranteeBody(g, locale),
                description: g.description.trim() || undefined,
                // El importe ya viene leído (decimal con punto) de `guaranteeBody`: no se pisa con el texto escrito.
                amount: readAmount(g.amount, locale, { ...MONEY, currency: g.currency }) ?? undefined,
                currency: g.amount.trim() ? g.currency : undefined,
                issuer: g.issuer.trim() || undefined,
                policyNumber: g.policyNumber.trim() || undefined,
                startDate: g.startDate || undefined,
                endDate: g.endDate || undefined,
              }),
            }),
      t('guaranteeSaved'),
    );
  }

  async function removeGuarantee(index: number) {
    if (!contract) return;
    const g = guarantees[index];
    if (!g.id) {
      setGuarantees((prev) => prev.filter((_, i) => i !== index));
      return;
    }
    const ok = await confirm({
      title: isDraft ? t('removeGuaranteeTitle') : t('cancelGuaranteeTitle'),
      body: isDraft ? t('removeGuaranteeBody') : t('cancelGuaranteeBody'),
      confirmLabel: isDraft ? t('remove') : t('cancelGuarantee'),
      tone: 'danger',
    });
    if (!ok) return;
    await act(
      `guarantee-${g._key}`,
      () =>
        isDraft
          ? apiClient(`/contracts/${contract.id}/guarantees/${g.id}`, { method: 'DELETE' })
          : apiClient(`/contracts/${contract.id}/guarantees/${g.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ status: GuaranteeStatus.Cancelada }),
            }),
      isDraft ? t('guaranteeRemoved') : t('guaranteeCancelled'),
    );
  }

  /* ── Render ── */

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-8 w-8 text-brand-500" />
      </div>
    );
  }

  if (!contract || !form) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
        {notFound ? (
          <h2 className="text-lg font-semibold text-slate-900">{t('notFound')}</h2>
        ) : (
          <ErrorNotice
            error={loadError}
            fallback={t('loadError')}
            onRetry={() => {
              setLoading(true);
              void load().then((res) => {
                if (res) {
                  setForm(generalOf(res, locale));
                  setGuarantees(res.guarantees.map((g) => guaranteeOf(g, res.rentCurrency, locale)));
                }
              });
            }}
            className="w-full text-left"
          />
        )}
        <Link href="/contracts" className="text-sm text-brand-600 hover:text-brand-700">
          ← {tCommon('back')}
        </Link>
      </div>
    );
  }

  const back = (
    <Link href={`/contracts/${contract.id}`} className="text-sm text-brand-600 hover:text-brand-700">
      ← {t('backToContract')}
    </Link>
  );

  if (!canManage || !editable) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {back}
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          {canManage ? t('closed') : t('forbidden')}
        </p>
      </div>
    );
  }

  const border = (key: string) => (errors[key] ? 'border-red-300' : 'border-slate-200');
  const lessorsContract = {
    id: contract.id,
    propertyId: contract.propertyId,
    startDate: contract.startDate,
    endDate: contract.endDate,
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {back}
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="mt-1 text-sm text-slate-500">{isDraft ? t('draftIntro') : t('activeIntro')}</p>
      </div>

      {actionError != null && <ErrorNotice error={actionError} />}

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6" noValidate>
        {/* ── Datos y fechas ── */}
        <section id="datos" className={CARD}>
          <h2 className="text-lg font-semibold text-slate-900">{t('generalTitle')}</h2>

          <div className="max-w-sm">
            <PropertyPicker
              label={tw('step1.property')}
              required
              value={form.property}
              onChange={(property) => setField('property', property)}
              error={errors.propertyId}
              disabled={!isDraft}
            />
          </div>

          <div className="max-w-sm">
            <label htmlFor="edit-type" className="mb-1 block text-xs font-medium text-slate-500">
              {tw('step1.contractType')}
            </label>
            <select
              id="edit-type"
              value={form.contractType}
              disabled={!isDraft}
              onChange={(e) => setField('contractType', e.target.value)}
              className={`${INPUT} border-slate-200 disabled:bg-slate-50 disabled:text-slate-500`}
            >
              {Object.values(ContractType).map((type) => (
                <option key={type} value={type}>
                  {tContracts(`types.${type}`)}
                </option>
              ))}
            </select>
          </div>

          <div id="fechas" className="grid max-w-sm grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-start" className="mb-1 block text-xs font-medium text-slate-500">
                {tw('step1.startDate')} *
              </label>
              <input
                id="edit-start"
                type="date"
                value={form.startDate}
                disabled={!isDraft}
                aria-invalid={Boolean(errors.startDate)}
                onChange={(e) => setField('startDate', e.target.value)}
                className={`${INPUT} ${border('startDate')} disabled:bg-slate-50 disabled:text-slate-500`}
              />
              {errors.startDate && <p className="mt-1 text-xs text-red-600">{errors.startDate}</p>}
            </div>
            <div>
              <label htmlFor="edit-end" className="mb-1 block text-xs font-medium text-slate-500">
                {tw('step1.endDate')} *
              </label>
              <input
                id="edit-end"
                type="date"
                min={form.startDate || undefined}
                value={form.endDate}
                aria-invalid={Boolean(errors.endDate)}
                onChange={(e) => setField('endDate', e.target.value)}
                className={`${INPUT} ${border('endDate')}`}
              />
              {errors.endDate && <p className="mt-1 text-xs text-red-600">{errors.endDate}</p>}
            </div>
          </div>
          {!isDraft && <p className="max-w-lg text-xs text-slate-500">{t('lockedHint')}</p>}
          {!isDraft && (
            <p className="max-w-lg text-xs text-slate-500">
              {t('extensionHint')}{' '}
              <Link href={`/contracts/${contract.id}#contract-expiration-title`} className="text-brand-600 hover:text-brand-700">
                {t('extensionLink')}
              </Link>
            </p>
          )}

          <div className="max-w-sm">
            <label htmlFor="edit-notes" className="mb-1 block text-xs font-medium text-slate-500">
              {tw('step1.notes')}
            </label>
            <textarea
              id="edit-notes"
              rows={3}
              value={form.notes}
              onChange={(e) => setField('notes', e.target.value)}
              className={`${INPUT} resize-none border-slate-200`}
            />
          </div>
        </section>

        {/* ── Alquiler y ajuste ── */}
        <section id="precio" className={CARD}>
          <h2 className="text-lg font-semibold text-slate-900">{tw('step3.title')}</h2>
          <div className="grid max-w-sm grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-rent" className="mb-1 block text-xs font-medium text-slate-500">
                {tw('step3.rentAmount')} *
              </label>
              <AmountInput
                id="edit-rent"
                spec={{ ...MONEY_POSITIVE, currency: form.rentCurrency }}
                value={form.rentAmount}
                disabled={!isDraft}
                aria-invalid={Boolean(errors.rentAmount)}
                onChange={(rent) => setField('rentAmount', rent)}
                className={`${INPUT} ${border('rentAmount')} disabled:bg-slate-50 disabled:text-slate-500`}
              />
              {errors.rentAmount && <p className="mt-1 text-xs text-red-600">{errors.rentAmount}</p>}
            </div>
            <div>
              <label htmlFor="edit-currency" className="mb-1 block text-xs font-medium text-slate-500">
                {tw('step3.currency')}
              </label>
              <select
                id="edit-currency"
                value={form.rentCurrency}
                disabled={!isDraft}
                onChange={(e) => setField('rentCurrency', e.target.value)}
                className={`${INPUT} border-slate-200 disabled:bg-slate-50 disabled:text-slate-500`}
              >
                <option value="ARS">ARS</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </div>
          <p className="max-w-lg text-xs text-slate-500">{t('depositHint')}</p>
          {isDraft ? (
            <AdjustmentFields
              values={form}
              errors={errors}
              onChange={(key, value) => setField(key, value)}
            />
          ) : (
            <p className="max-w-lg text-sm text-slate-600">
              {t('adjustmentViaAgreement')}{' '}
              <Link href={`/contracts/${contract.id}#contract-agreements-title`} className="text-brand-600 hover:text-brand-700">
                {t('adjustmentViaAgreementLink')}
              </Link>
            </p>
          )}
        </section>

        {saveError != null && <ErrorNotice error={saveError} />}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => router.push(`/contracts/${contract.id}`)}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Spinner className="h-4 w-4 text-white" />}
            {t('save')}
          </Button>
        </div>
      </form>

      {/* ── Partes ── */}
      <section id="partes" className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">{t('partiesTitle')}</h2>

        <div className="space-y-2">
          <h3 className="text-xs font-medium text-slate-500">{tContracts('detail.inquilino')}</h3>
          {isDraft && (
            <div className="max-w-sm">
              <PersonPicker
                label={tw('step2.addInquilino')}
                role={PersonRole.Inquilino}
                value={null}
                onChange={(person) => addPerson(person, PersonRole.Inquilino)}
                excludeIds={inquilinos.map((p) => p.person.id)}
                disabled={busy !== ''}
              />
            </div>
          )}
          {inquilinos.length === 0 && <p className="text-xs italic text-slate-400">{tw('step2.noInquilino')}</p>}
          {inquilinos.map((row) => (
            <PartyRow
              key={row.id}
              person={row.person}
              tone="emerald"
              removable={isDraft}
              busy={busy !== ''}
              removeLabel={tw('step2.removePerson')}
              onRemove={() => void removePerson(row)}
            />
          ))}
          {!isDraft && <p className="text-xs text-slate-500">{t('tenantLocked')}</p>}
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-medium text-slate-500">{tContracts('detail.garantes')}</h3>
          <div className="max-w-sm">
            <PersonPicker
              label={tw('step2.addGarante')}
              role={PersonRole.Garante}
              value={null}
              onChange={(person) => addPerson(person, PersonRole.Garante)}
              excludeIds={garantes.map((p) => p.person.id)}
              disabled={busy !== ''}
            />
          </div>
          {garantes.length === 0 && <p className="text-xs italic text-slate-400">{tw('step2.noGarantes')}</p>}
          {garantes.map((row) => (
            <PartyRow
              key={row.id}
              person={row.person}
              tone="amber"
              removable
              busy={busy !== ''}
              removeLabel={tw('step2.removePerson')}
              onRemove={() => void removePerson(row)}
            />
          ))}
        </div>
      </section>

      {/* ── Locadores ── */}
      <div id="locadores">
        <LessorsSection
          contract={lessorsContract}
          lessors={contract.lessors ?? []}
          legacyOwners={[]}
          canEdit
          onSaved={() => void refresh()}
        />
      </div>

      {/* ── Garantías ── */}
      <section id="garantias" className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">{tw('step4.title')}</h2>
        {guarantees.length === 0 && <p className="text-sm italic text-slate-400">{tw('step4.noGuarantees')}</p>}
        {guarantees.map((g, i) => (
          <div key={g._key} className="space-y-2">
            <GuaranteeFields
              index={i}
              value={g}
              showErrors={shownErrors.has(g._key)}
              onChange={(key, value) => changeGuarantee(i, key, value)}
              onRemove={() => void removeGuarantee(i)}
              removeLabel={g.id && !isDraft ? t('cancelGuarantee') : tw('step4.removeGuarantee')}
            />
            {g.status && g.status !== GuaranteeStatus.Vigente && (
              <p className="text-xs text-slate-500">{tContracts(`guaranteeStatuses.${g.status}`)}</p>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy !== ''}
              onClick={() => saveGuarantee(i)}
            >
              {busy === `guarantee-${g._key}` && <Spinner className="h-4 w-4" />}
              {g.id ? t('saveGuarantee') : t('addGuarantee')}
            </Button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setGuarantees((prev) => [...prev, emptyGuarantee(contract.rentCurrency)])}
          className="w-full rounded-lg border border-dashed border-slate-300 px-4 py-2 text-sm text-slate-600 transition-colors hover:border-slate-400 hover:bg-slate-50"
        >
          + {tw('step4.addGuarantee')}
        </button>
      </section>
    </div>
  );
}

function PartyRow({
  person,
  tone,
  removable,
  busy,
  removeLabel,
  onRemove,
}: {
  person: PartyPerson;
  tone: 'emerald' | 'amber';
  removable: boolean;
  busy: boolean;
  removeLabel: string;
  onRemove: () => void;
}) {
  const bg = tone === 'emerald' ? 'bg-emerald-50' : 'bg-amber-50';
  const dot = tone === 'emerald' ? 'bg-emerald-500' : 'bg-amber-500';
  return (
    <div className={`flex items-center justify-between rounded-lg px-3 py-2 ${bg}`}>
      <div className="flex items-center gap-2">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
        <span className="text-sm text-slate-900">
          {person.firstName} {person.lastName}
        </span>
      </div>
      {removable && (
        <button
          type="button"
          disabled={busy}
          onClick={onRemove}
          className="text-xs text-red-500 hover:text-red-700 disabled:opacity-50"
        >
          {removeLabel}
        </button>
      )}
    </div>
  );
}
