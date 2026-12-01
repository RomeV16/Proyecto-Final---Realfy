'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/auth-context';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { WIZARD_DRAFT_PREFIX } from '@/lib/wizard-draft';
import { ContractType, Currency, LessorDirectOwes, PersonRole } from '@realfy/shared';
import { FULL_SHARE_UNITS, pctToUnits, splitEqualPct } from '@realfy/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CONVENTION_FIELDS,
  CONVENTION_OPTIONS,
  type ConventionValues,
} from '@/lib/liquidation-conventions';
import { Link, useRouter } from '@/i18n/navigation';
import { PersonPicker } from '@/components/parties/person-picker';
import { PersonQuickCreateDialog } from '@/components/persons/person-quick-create-dialog';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';
import type { PartyPerson } from '@/components/parties/parties';
import {
  AdjustmentFields,
  GuaranteeFields,
  emptyGuarantee,
  guaranteeErrors,
  needsAdjustmentPct,
  type GuaranteeDraft,
} from './contract-form-fields';
import { ErrorNotice } from '@/components/ui/error-notice';
import { formatUnitsPct, normalizePct } from '@/components/parties/parties';
import { AmountInput } from '@/components/ui/amount-input';
import { amountIssue, convertTyped, editableAmount, MONEY, MONEY_POSITIVE, PERCENT_4, PERCENT_OPEN, readAmount, type AmountSpec, type NumberLocale } from '@/lib/amount-input';
import {
  ActivationProblems,
  activationProblemsOf,
  type ActivationProblem,
} from './activation-problems';
import { PreviousContractUndecided, previousUndecidedOf, type ClosePrevious, type PreviousUndecided } from './previous-contract-undecided';

/* ──────────── Types ──────────── */

type PersonResult = PartyPerson;

interface SelectedPerson {
  personId: string;
  role: string;
  person: PersonResult;
}

interface SelectedLessor {
  personId: string;
  person: PersonResult;
  /** Porcentaje de cobro tal como se escribe (coma o punto). */
  payoutPct: string;
}

export interface FormData {
  propertyId: string;
  /** Propiedad elegida, para mostrarla y para recuperarla al volver al asistente. */
  property: PickerProperty | null;
  contractType: string;
  startDate: string;
  endDate: string;
  notes: string;
  persons: SelectedPerson[];
  lessors: SelectedLessor[];
  rentAmount: string;
  currency: string;
  depositAmount: string;
  adjustmentType: string;
  adjustmentPeriod: string;
  customAdjustmentPct: string;
  /** Convenciones de liquidación pactadas; arrancan con las de la inmobiliaria. */
  liquidationRules: ConventionValues;
  /** Umbral de anticipo del centro de carga en comisiones mensuales; vacío = el de la inmobiliaria. */
  upfrontThresholdFees: string;
  /** Lo que debe el locador que cobra directamente; vacío = el de la inmobiliaria. */
  lessorDirectOwes: string;
  /** Límite de reparaciones sin consultar al locador (importe y moneda); vacío = el de la inmobiliaria. */
  repairPreauthLimit: string;
  repairPreauthCurrency: string;
  guarantees: GuaranteeDraft[];
}

const INITIAL_FORM: FormData = {
  propertyId: '',
  property: null,
  contractType: '',
  startDate: '',
  endDate: '',
  notes: '',
  persons: [],
  lessors: [],
  rentAmount: '',
  currency: 'ARS',
  depositAmount: '',
  adjustmentType: '',
  adjustmentPeriod: '',
  customAdjustmentPct: '',
  liquidationRules: {
    prorationMode: '',
    midMonthAdjustmentMode: '',
    firstDueMode: '',
    fixedDiscountProration: '',
    lateAdjustmentBilling: '',
    upfrontBasis: '',
    skippedAdjustmentsMode: '',
  },
  upfrontThresholdFees: '',
  lessorDirectOwes: '',
  repairPreauthLimit: '',
  repairPreauthCurrency: 'ARS',
  guarantees: [],
};

/** El asistente guarda lo cargado para que no se pierda al salir a crear una propiedad o una persona. */
/** La clave lleva la inmobiliaria y el usuario, y la salida de sesión la borra (`clearStoredUser`). */
const draftKeyOf = (user: { id: string; tenantId: string } | null): string | null =>
  user ? `${WIZARD_DRAFT_PREFIX}:${user.tenantId}:${user.id}` : null;

/** Un importe del borrador que no se pudo convertir y hay que volver a escribir. */
export interface DroppedField {
  field: 'rentAmount' | 'depositAmount' | 'customAdjustmentPct' | 'repairPreauthLimit' | 'lessors' | 'guarantees';
  /** Nombre del locador (en `lessors`). */
  name?: string;
  /** Número de la garantía, desde 1 (en `guarantees`). */
  n?: number;
}

/**
 * Los números del asistente se guardan tal como se escribieron y NUNCA se reinterpretan. Si el idioma cambió, cada campo
 * se lee con el idioma de origen y, si se lee sin error ni ambigüedad, se reescribe en el de destino con el mismo valor
 * exacto; si no, el campo se vacía y se lista en `dropped`. Un borrador del formato anterior (`legacy`, sin idioma)
 * conserva lo que son solo dígitos y vacía lo que tiene punto o coma: no hay forma de saber qué quiso decir.
 */
export function reformatFormNumbers(
  form: FormData,
  from: NumberLocale | 'legacy',
  to: NumberLocale,
): { form: FormData; dropped: DroppedField[] } {
  const dropped: DroppedField[] = [];
  const conv = (text: string, spec: AmountSpec, field: DroppedField): string => {
    const result = convertTyped(text, from, to, spec);
    if (result.dropped) dropped.push(field);
    return result.text;
  };
  const next: FormData = {
    ...form,
    rentAmount: conv(form.rentAmount, MONEY_POSITIVE, { field: 'rentAmount' }),
    depositAmount: conv(form.depositAmount, MONEY, { field: 'depositAmount' }),
    customAdjustmentPct: conv(form.customAdjustmentPct, PERCENT_OPEN, { field: 'customAdjustmentPct' }),
    repairPreauthLimit: conv(form.repairPreauthLimit, MONEY_POSITIVE, { field: 'repairPreauthLimit' }),
    lessors: form.lessors.map((l) => ({
      ...l,
      payoutPct: conv(l.payoutPct, PERCENT_4, { field: 'lessors', name: `${l.person.firstName} ${l.person.lastName}`.trim() }),
    })),
    guarantees: form.guarantees.map((g, i) => ({ ...g, amount: conv(g.amount, MONEY, { field: 'guarantees', n: i + 1 }) })),
  };
  return { form: next, dropped };
}

function readDraft(key: string | null, locale: NumberLocale): { form: FormData; step: number; dropped: DroppedField[] } | null {
  try {
    if (!key) return null;
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { form?: FormData; step?: number; locale?: NumberLocale };
    if (!parsed.form) return null;
    const { form, dropped } = reformatFormNumbers({ ...INITIAL_FORM, ...parsed.form }, parsed.locale ?? 'legacy', locale);
    return { form, step: parsed.step ?? 0, dropped };
  } catch {
    return null;
  }
}

function writeDraft(key: string | null, form: FormData, step: number, locale: NumberLocale) {
  try {
    if (!key) return;
    window.sessionStorage.setItem(key, JSON.stringify({ form, step, locale }));
  } catch {
    /* sin almacenamiento disponible: el asistente funciona igual, sin recuperar el borrador */
  }
}

function clearDraft(key: string | null) {
  try {
    if (key) window.sessionStorage.removeItem(key);
  } catch {
    /* nada que limpiar */
  }
}

const STEPS = ['step1', 'step2', 'step3', 'step4'] as const;

/* ──────────── Step Indicator ──────────── */

function StepIndicator({ current, total, t }: { current: number; total: number; t: (key: string, params?: Record<string, string | number | Date>) => string }) {
  return (
    <div className="mb-6">
      <p className="text-xs text-slate-500 mb-2">{t('step', { current, total })}</p>
      <ol className="flex gap-2">
        {STEPS.slice(0, total).map((name, i) => (
          <li key={name} className="min-w-0 flex-1" aria-current={i === current - 1 ? 'step' : undefined}>
            <div className={`h-1.5 rounded-full transition-colors ${i < current ? 'bg-brand-500' : 'bg-slate-200'}`} />
            <span
              className={`mt-1.5 hidden truncate text-xs sm:block ${
                i === current - 1 ? 'font-medium text-slate-900' : 'text-slate-500'
              }`}
            >
              {t(`${name}.short`)}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-1.5 text-xs font-medium text-slate-900 sm:hidden">{t(`${STEPS[current - 1]}.short`)}</p>
    </div>
  );
}

/* ──────────── Main Wizard ──────────── */

export function ContractForm() {
  const t = useTranslations('contracts.wizard');
  const tContracts = useTranslations('contracts');
  const tCommon = useTranslations('common');
  const tParties = useTranslations('parties.contractForm');
  const tAll = useTranslations();
  const locale = useLocale() as NumberLocale;
  const { user } = useAuth();
  const router = useRouter();

  const [step, setStep] = useState(0);
  const tConv = useTranslations('liquidationConventions');

  const [defaultUpfront, setDefaultUpfront] = useState<number | null>(null);
  const [defaultRepairLimit, setDefaultRepairLimit] = useState<number | null>(null);
  // Las convenciones arrancan con los valores por defecto de la inmobiliaria.
  useEffect(() => {
    let cancelled = false;
    void apiClient<Partial<ConventionValues> & { upfrontThresholdFees?: number; repairs?: { preauthLimit?: number } }>('/tenants/me/operational-defaults')
      .then((defaults) => {
        if (cancelled || !defaults) return;
        setDefaultUpfront(defaults.upfrontThresholdFees ?? null);
        setDefaultRepairLimit(defaults.repairs?.preauthLimit ?? null);
        setForm((prev) => ({
          ...prev,
          liquidationRules: Object.fromEntries(
            CONVENTION_FIELDS.map((field) => [field, prev.liquidationRules[field] || defaults[field] || '']),
          ) as ConventionValues,
        }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const [form, setForm] = useState<FormData>(INITIAL_FORM);
  const [submitting, setSubmitting] = useState<'' | 'draft' | 'activate'>('');
  const [error, setError] = useState<unknown>(null);
  const [activationProblems, setActivationProblems] = useState<ActivationProblem[] | null>(null);
  // El contrato anterior de la propiedad, vencido sin la entrega registrada: se cierra en el mismo paso.
  const [previousUndecided, setPreviousUndecided] = useState<PreviousUndecided | null>(null);
  const [stepErrors, setStepErrors] = useState<Record<string, string>>({});
  // Mientras nadie edite un porcentaje, agregar o quitar un locador reparte en partes iguales.
  const [sharesEdited, setSharesEdited] = useState(false);

  /** Cada importe en la moneda del campo: un símbolo de otra moneda al pegar se rechaza. */
  const rentSpec = { ...MONEY_POSITIVE, currency: form.currency };
  const depositSpec = { ...MONEY, currency: form.currency };
  const limitSpec = { ...MONEY_POSITIVE, currency: form.repairPreauthCurrency };
  const [draftRestored, setDraftRestored] = useState(false);
  /** Importes del borrador que no se pudieron convertir sin cambiar su valor: hay que volver a escribirlos. */
  const [draftDropped, setDraftDropped] = useState<DroppedField[]>([]);
  const tDraft = useTranslations('draftNumbers');

  // Si se salió a cargar una propiedad o una persona, lo escrito se recupera al volver.
  const draftKey = draftKeyOf(user);
  useEffect(() => {
    const draft = readDraft(draftKey, locale);
    if (!draft) return;
    setForm(draft.form);
    setDraftDropped(draft.dropped);
    setStep(draft.step);
    setSharesEdited(true);
    setDraftRestored(true);
    // Solo al conocer al usuario: el borrador es de él.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  // Ya creado el contrato, el borrador no se vuelve a guardar (el asistente se cierra).
  const saved = useRef(false);
  useEffect(() => {
    if (submitting === '' && !saved.current) writeDraft(draftKey, form, step, locale);
  }, [form, step, submitting, draftKey, locale]);

  // Un cambio de idioma con el asistente abierto reescribe lo ya escrito (lo inequívoco) en lugar de dar error.
  const lastLocale = useRef(locale);
  useEffect(() => {
    if (lastLocale.current === locale) return;
    const from = lastLocale.current;
    lastLocale.current = locale;
    setForm((prev) => {
      const result = reformatFormNumbers(prev, from, locale);
      if (result.dropped.length > 0) setDraftDropped((d) => [...d, ...result.dropped]);
      return result.form;
    });
  }, [locale]);

  function update<K extends keyof FormData>(key: K, value: FormData[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setStepErrors({});
  }

  function discardDraft() {
    clearDraft(draftKey);
    setForm(INITIAL_FORM);
    setStep(0);
    setSharesEdited(false);
    setDraftRestored(false);
    setDraftDropped([]);
    setStepErrors({});
  }

  // Alta rápida de una persona desde el paso 2: se agrega a la parte que corresponde sin salir del asistente.
  const [quickCreate, setQuickCreate] = useState<{ role: string; text: string } | null>(null);
  const quickTitles: Record<string, string> = {
    [PersonRole.Propietario]: t('step2.quickCreate.propietario'),
    [PersonRole.Inquilino]: t('step2.quickCreate.inquilino'),
    [PersonRole.Garante]: t('step2.quickCreate.garante'),
  };
  function addQuickCreated(person: PartyPerson) {
    if (!quickCreate) return;
    if (quickCreate.role === PersonRole.Propietario) addLessor(person);
    else addPerson(person, quickCreate.role);
  }

  function selectProperty(property: PickerProperty | null) {
    setForm((prev) => ({ ...prev, property, propertyId: property?.id ?? '' }));
    setStepErrors({});
  }

  function addPerson(person: PersonResult, role: string) {
    // Un inquilino por contrato (se reemplaza); los garantes se suman.
    const filtered = form.persons.filter((p) => p.role !== role || role === 'Garante');
    if (filtered.some((p) => p.personId === person.id && p.role === role)) return;
    update('persons', [...filtered, { personId: person.id, role, person }]);
  }

  function removePerson(personId: string, role: string) {
    update('persons', form.persons.filter((p) => !(p.personId === personId && p.role === role)));
  }

  /* ── Locadores ── */
  function withEqualShares(list: SelectedLessor[]): SelectedLessor[] {
    if (sharesEdited || list.length === 0) return list;
    const shares = splitEqualPct(list.length);
    return list.map((l, i) => ({ ...l, payoutPct: editableAmount(shares[i], locale) }));
  }

  function addLessor(person: PersonResult) {
    if (form.lessors.some((l) => l.personId === person.id)) return;
    update('lessors', withEqualShares([...form.lessors, { personId: person.id, person, payoutPct: '' }]));
  }

  function removeLessor(personId: string) {
    update('lessors', withEqualShares(form.lessors.filter((l) => l.personId !== personId)));
  }

  function setLessorPct(personId: string, payoutPct: string) {
    setSharesEdited(true);
    update('lessors', form.lessors.map((l) => (l.personId === personId ? { ...l, payoutPct } : l)));
  }

  const lessorUnits = form.lessors.reduce((acc, l) => {
    const pct = normalizePct(l.payoutPct, locale);
    return acc + (pct === null ? 0 : pctToUnits(pct));
  }, 0);
  const lessorsInvalid = form.lessors.some((l) => normalizePct(l.payoutPct, locale) === null);
  const lessorsSumOk = form.lessors.length > 0 && !lessorsInvalid && lessorUnits === FULL_SHARE_UNITS;

  /* ── Guarantees ── */
  function addGuarantee() {
    update('guarantees', [...form.guarantees, emptyGuarantee(form.currency)]);
  }

  function updateGuarantee(index: number, key: keyof GuaranteeDraft, value: string) {
    const updated = [...form.guarantees];
    updated[index] = { ...updated[index], [key]: value };
    update('guarantees', updated);
  }

  function removeGuarantee(index: number) {
    update('guarantees', form.guarantees.filter((_, i) => i !== index));
  }

  /* ── Validation ── */
  function validateStep(s: number): boolean {
    const errors: Record<string, string> = {};
    if (s === 0) {
      if (!form.propertyId) errors.propertyId = t('validation.property');
      if (!form.contractType) errors.contractType = t('validation.contractType');
      if (!form.startDate) errors.startDate = t('validation.startDate');
      if (!form.endDate) errors.endDate = t('validation.endDateRequired');
      else if (form.startDate && form.endDate <= form.startDate) errors.endDate = t('validation.endDate');
    } else if (s === 1) {
      const hasPropietario = form.lessors.length > 0;
      const hasInquilino = form.persons.some((p) => p.role === 'Inquilino');
      if (form.contractType === 'Venta') {
        // La API exige al menos una persona en el contrato, sea cual sea su tipo.
        if (!hasPropietario && form.persons.length === 0) errors.parties = t('step2.venta.partyRequired');
      } else {
        if (!hasPropietario) errors.propietario = t('step2.propietarioRequired');
        if (!hasInquilino) errors.inquilino = t('step2.inquilinoRequired');
      }
    } else if (s === 2) {
      const rentIssue = amountIssue(form.rentAmount, locale, rentSpec);
      if (readAmount(form.rentAmount, locale, rentSpec) === null) {
        errors.rentAmount = rentIssue ? tAll(rentIssue) : t('validation.rentAmount');
      }
      const depositIssue = form.depositAmount.trim() ? amountIssue(form.depositAmount, locale, depositSpec) : null;
      if (depositIssue) errors.depositAmount = tAll(depositIssue);
      // El límite de reparaciones es opcional, pero si se escribió y no se entiende no se descarta: se corrige.
      const limitIssue = form.repairPreauthLimit.trim() ? amountIssue(form.repairPreauthLimit, locale, limitSpec) : null;
      if (limitIssue) errors.repairPreauthLimit = tAll(limitIssue);
      if (!form.adjustmentType) errors.adjustmentType = t('validation.adjustmentType');
      if (!form.adjustmentPeriod) errors.adjustmentPeriod = t('validation.adjustmentPeriod');
      if (needsAdjustmentPct(form.adjustmentType) && !(Number(readAmount(form.customAdjustmentPct, locale, { ...PERCENT_OPEN, positive: true })) > 0)) {
        errors.customAdjustmentPct = t('validation.customPct');
      }
    } else if (s === 3) {
      if (form.guarantees.some((g) => Object.keys(guaranteeErrors(g, locale)).length > 0)) {
        errors.guarantees = t('step4.fixGuarantees');
      }
    }
    setStepErrors(errors);
    return Object.keys(errors).length === 0;
  }

  function goNext() {
    if (validateStep(step)) {
      setStep((s) => Math.min(s + 1, STEPS.length - 1));
    }
  }

  function goBack() {
    setStep((s) => Math.max(s - 1, 0));
  }

  /* ── Submit ── */
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // Enter en un campo de un paso intermedio no guarda el contrato a medio cargar.
    if (step < STEPS.length - 1) return;
    void save('draft');
  }

  /**
   * Guarda el contrato como borrador o ya activo. Activo se crea en una sola
   * operación: si la API lo rechaza (falta una parte, se pisa con otro
   * alquiler…), no queda nada creado y se muestran los motivos acá mismo.
   */
  async function save(mode: 'draft' | 'activate', closePrevious?: ClosePrevious) {
    // Se revisan todos los pasos: lo que quedó mal en uno anterior no llega a la API como un 400 genérico.
    for (let i = 0; i < STEPS.length; i++) {
      if (!validateStep(i)) {
        setStep(i);
        return;
      }
    }
    setSubmitting(mode);
    setError(null);
    setActivationProblems(null);
    setPreviousUndecided(null);
    // Importe como se escribe en el idioma, hasta dos decimales; lo demás no viaja (rige el de la inmobiliaria).
    const repairLimit = readAmount(form.repairPreauthLimit, locale, limitSpec);

    try {
      const payload: Record<string, unknown> = {
        propertyId: form.propertyId,
        contractType: form.contractType,
        status: mode === 'activate' ? 'Activo' : 'Borrador',
        startDate: form.startDate,
        endDate: form.endDate || undefined,
        notes: form.notes || undefined,
        rentAmount: readAmount(form.rentAmount, locale, rentSpec),
        rentCurrency: form.currency,
        depositAmount: readAmount(form.depositAmount, locale, depositSpec) ?? undefined,
        adjustmentType: form.adjustmentType || undefined,
        adjustmentPeriod: form.adjustmentPeriod || undefined,
        // Importes como texto decimal: nunca pasan por coma flotante.
        customAdjustmentPct:
          needsAdjustmentPct(form.adjustmentType) && form.customAdjustmentPct
            ? (readAmount(form.customAdjustmentPct, locale, PERCENT_OPEN) ?? undefined)
            : undefined,
        // Solo viaja lo que ya tiene valor: lo demás toma el valor por defecto de la inmobiliaria.
        liquidationRules: {
          ...Object.fromEntries(Object.entries(form.liquidationRules).filter(([, value]) => value)),
          ...(form.upfrontThresholdFees.trim() !== '' ? { upfrontThresholdFees: Number(form.upfrontThresholdFees) } : {}),
          ...(form.lessorDirectOwes ? { lessorDirectOwes: form.lessorDirectOwes } : {}),
          ...(repairLimit ? { repairPreauthLimitAmount: repairLimit, repairPreauthLimitCurrency: form.repairPreauthCurrency } : {}),
        },
        persons: form.persons.map((p) => ({ personId: p.personId, role: p.role })),
        // Los locadores viajan con su porcentaje de cobro; los datos de partes iguales son solo el valor inicial.
        lessors: form.lessors.map((l) => ({
          personId: l.personId,
          payoutPct: normalizePct(l.payoutPct, locale) ?? l.payoutPct,
        })),
        // Una garantía sin ningún dato no se manda; una con datos y sin tipo ya se rechazó al validar.
        guarantees: form.guarantees.filter((g) => g.type).map((g) => ({
          type: g.type,
          description: g.description || undefined,
          amount: readAmount(g.amount, locale, { ...MONEY, currency: g.currency }) ?? undefined,
          currency: g.amount.trim() ? g.currency : undefined,
          issuer: g.issuer || undefined,
          policyNumber: g.policyNumber || undefined,
          startDate: g.startDate || undefined,
          endDate: g.endDate || undefined,
        })),
      };

      const created = await apiClient<{ id: string }>('/contracts', {
        method: 'POST',
        body: JSON.stringify(closePrevious ? { ...payload, closePrevious } : payload),
      });

      saved.current = true;
      clearDraft(draftKey);
      router.push(
        created?.id
          ? `/contracts/${created.id}`
          : '/contracts',
      );
    } catch (err) {
      const problems = activationProblemsOf(err);
      const previous = previousUndecidedOf(err);
      if (previous) {
        setPreviousUndecided(previous);
      } else if (problems) {
        setActivationProblems(problems);
      } else if (err instanceof ApiRequestError) {
        setError(err);
      } else {
        setError(t('error'));
      }
    } finally {
      setSubmitting('');
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6">
        <Link href={'/contracts'} className="text-sm text-brand-600 hover:text-brand-700">
          ← {tCommon('back')}
        </Link>
      </div>

      <h1 className="h1 mb-2">{t('title')}</h1>

      {draftRestored && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <span>{t('draftRestored')}</span>
          <button type="button" onClick={discardDraft} className="text-xs font-medium text-brand-600 hover:text-brand-700">
            {t('draftDiscard')}
          </button>
        </div>
      )}

      {draftDropped.length > 0 && (
        <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p>{tDraft('title')}</p>
          <ul className="mt-1 list-disc pl-5">
            {draftDropped.map((d, i) => (
              <li key={`${d.field}-${i}`}>
                {d.field === 'lessors'
                  ? tDraft('fields.lessorPct', { name: d.name ?? '' })
                  : d.field === 'guarantees'
                    ? tDraft('fields.guaranteeAmount', { n: d.n ?? 1 })
                    : tDraft(`fields.${d.field}`)}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setDraftDropped([])} className="mt-2 text-xs font-medium text-brand-600 hover:text-brand-700">
            {tDraft('dismiss')}
          </button>
        </div>
      )}

      <StepIndicator current={step + 1} total={STEPS.length} t={t} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* ── STEP 1: Propiedad y Datos ── */}
        {step === 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{t('step1.title')}</h2>
              <p className="text-sm text-slate-500">{t('step1.description')}</p>
            </div>

            {/* Propiedad */}
            <div className="max-w-sm">
              <PropertyPicker
                label={t('step1.property')}
                required
                value={form.property}
                onChange={selectProperty}
                error={stepErrors.propertyId}
              />
              <p className="mt-1 text-xs text-slate-500">
                <Link href={'/properties/new'} className="text-brand-600 underline-offset-2 hover:underline">
                  {t('step1.propertyCreate')}
                </Link>{' '}
                {t('step1.draftKept')}
              </p>
            </div>

            {/* Contract type */}
            <div className="max-w-sm">
              <label htmlFor="contract-type" className="block text-xs font-medium text-slate-500 mb-1">{t('step1.contractType')} *</label>
              <select
                id="contract-type"
                aria-invalid={Boolean(stepErrors.contractType)}
                value={form.contractType}
                onChange={(e) => update('contractType', e.target.value)}
                className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 ${stepErrors.contractType ? 'border-red-300' : 'border-slate-200'}`}
              >
                <option value="">{t('step1.contractTypePlaceholder')}</option>
                {Object.values(ContractType).map((ct) => (
                  <option key={ct} value={ct}>{tContracts(`types.${ct}`)}</option>
                ))}
              </select>
              {stepErrors.contractType && <p className="mt-1 text-xs text-red-600">{stepErrors.contractType}</p>}
            </div>

            {/* Start date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-sm">
              <div>
                <label htmlFor="contract-start" className="block text-xs font-medium text-slate-500 mb-1">{t('step1.startDate')} *</label>
                <input
                  id="contract-start"
                  aria-invalid={Boolean(stepErrors.startDate)}
                  type="date"
                  value={form.startDate}
                  onChange={(e) => update('startDate', e.target.value)}
                  className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${stepErrors.startDate ? 'border-red-300' : 'border-slate-200'}`}
                />
                {stepErrors.startDate && <p className="mt-1 text-xs text-red-600">{stepErrors.startDate}</p>}
              </div>
              <div>
                <label htmlFor="contract-end" className="block text-xs font-medium text-slate-500 mb-1">{t('step1.endDate')} *</label>
                <input
                  id="contract-end"
                  aria-invalid={Boolean(stepErrors.endDate)}
                  type="date"
                  min={form.startDate || undefined}
                  value={form.endDate}
                  onChange={(e) => update('endDate', e.target.value)}
                  className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${stepErrors.endDate ? 'border-red-300' : 'border-slate-200'}`}
                />
                {stepErrors.endDate && <p className="mt-1 text-xs text-red-600">{stepErrors.endDate}</p>}
              </div>
            </div>
            <p className="-mt-2 max-w-sm text-xs text-slate-400">{t('step1.endDateHint')}</p>

            {/* Notes */}
            <div className="max-w-sm">
              <label htmlFor="contract-notes" className="block text-xs font-medium text-slate-500 mb-1">{t('step1.notes')}</label>
              <textarea
                id="contract-notes"
                value={form.notes}
                onChange={(e) => update('notes', e.target.value)}
                placeholder={t('step1.notesPlaceholder')}
                rows={3}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 resize-none"
              />
            </div>
          </div>
        )}

        {/* ── STEP 2: Personas ── */}
        {step === 1 && (
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{t('step2.title')}</h2>
              <p className="text-sm text-slate-500">{t('step2.description')}</p>
            </div>

            <p className="max-w-lg text-xs text-slate-400">{t('step2.roleHint')}</p>
            <p className="max-w-lg text-xs text-slate-500">{t('step2.missingPerson')}</p>
            {stepErrors.parties && <p className="text-xs text-red-600">{stepErrors.parties}</p>}

            {/* Selected persons */}
            <div className="space-y-3">
              {/* Locadores */}
              <div>
                <h3 className="text-xs font-medium text-slate-500 mb-1">{tParties('title')}</h3>
                <div className="mb-2 max-w-sm">
                  <PersonPicker
                    label={t('step2.addPropietario')}
                    value={null}
                    onChange={(person) => person && addLessor(person)}
                    onCreateNew={(text) => setQuickCreate({ role: PersonRole.Propietario, text })}
                    excludeIds={form.lessors.map((l) => l.personId)}
                  />
                </div>
                {form.lessors.map((l) => (
                  <div key={l.personId} className="flex flex-wrap items-center justify-between gap-2 bg-blue-50 rounded-lg px-3 py-2 mb-1">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                      <span className="text-sm text-slate-900">{l.person.firstName} {l.person.lastName}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1 text-xs text-slate-600">
                        <span>{tParties('payoutPct', { name: `${l.person.firstName} ${l.person.lastName}` })}</span>
                        <AmountInput
                          spec={PERCENT_4}
                          value={l.payoutPct}
                          onChange={(pct) => setLessorPct(l.personId, pct)}
                          aria-invalid={normalizePct(l.payoutPct, locale) === null}
                          className="w-24 rounded border border-slate-200 bg-white px-2 py-1 text-right text-sm tabular-nums"
                        />
                        <span aria-hidden="true">%</span>
                      </label>
                      <button type="button" onClick={() => removeLessor(l.personId)} className="text-xs text-red-500 hover:text-red-700">
                        {t('step2.removePerson')}
                      </button>
                    </div>
                  </div>
                ))}
                {form.lessors.length === 0 && (
                  <p className={`text-xs italic ${stepErrors.propietario ? 'text-red-500' : 'text-slate-400'}`}>
                    {t('step2.noPropietario')}
                  </p>
                )}
                {stepErrors.propietario && <p className="mt-1 text-xs text-red-600">{stepErrors.propietario}</p>}
                {form.lessors.length > 0 && (
                  <p
                    role="status"
                    className={`mt-1 text-xs ${lessorsSumOk ? 'text-emerald-700' : 'text-amber-700'}`}
                  >
                    {lessorsSumOk
                      ? tParties('sumOk')
                      : tParties('sumWarning', { sum: formatUnitsPct(lessorUnits, locale) })}
                  </p>
                )}
                {form.lessors.length > 0 && !lessorsSumOk && (
                  <p className="text-xs text-slate-500">{tParties('draftAllowed')}</p>
                )}
              </div>

              {/* Inquilino */}
              <div>
                <h3 className="text-xs font-medium text-slate-500 mb-1">{tContracts('detail.inquilino')}</h3>
                <div className="mb-2 max-w-sm">
                  <PersonPicker
                    label={t('step2.addInquilino')}
                    role={PersonRole.Inquilino}
                    value={null}
                    onChange={(person) => person && addPerson(person, PersonRole.Inquilino)}
                    onCreateNew={(text) => setQuickCreate({ role: PersonRole.Inquilino, text })}
                  />
                </div>
                {form.persons.filter((p) => p.role === 'Inquilino').map((p) => (
                  <div key={`${p.personId}-${p.role}`} className="flex items-center justify-between bg-emerald-50 rounded-lg px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      <span className="text-sm text-slate-900">{p.person.firstName} {p.person.lastName}</span>
                    </div>
                    <button type="button" onClick={() => removePerson(p.personId, p.role)} className="text-xs text-red-500 hover:text-red-700">
                      {t('step2.removePerson')}
                    </button>
                  </div>
                ))}
                {!form.persons.some((p) => p.role === 'Inquilino') && (
                  <p className={`text-xs italic ${stepErrors.inquilino ? 'text-red-500' : 'text-slate-400'}`}>
                    {t('step2.noInquilino')}
                  </p>
                )}
                {stepErrors.inquilino && <p className="mt-1 text-xs text-red-600">{stepErrors.inquilino}</p>}
              </div>

              {/* Garantes */}
              <div>
                <h3 className="text-xs font-medium text-slate-500 mb-1">{tContracts('detail.garantes')}</h3>
                <div className="mb-2 max-w-sm">
                  <PersonPicker
                    label={t('step2.addGarante')}
                    role={PersonRole.Garante}
                    value={null}
                    onChange={(person) => person && addPerson(person, PersonRole.Garante)}
                    onCreateNew={(text) => setQuickCreate({ role: PersonRole.Garante, text })}
                    excludeIds={form.persons.filter((p) => p.role === PersonRole.Garante).map((p) => p.personId)}
                  />
                </div>
                {form.persons.filter((p) => p.role === 'Garante').map((p) => (
                  <div key={`${p.personId}-${p.role}`} className="flex items-center justify-between bg-amber-50 rounded-lg px-3 py-2 mb-1">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      <span className="text-sm text-slate-900">{p.person.firstName} {p.person.lastName}</span>
                    </div>
                    <button type="button" onClick={() => removePerson(p.personId, p.role)} className="text-xs text-red-500 hover:text-red-700">
                      {t('step2.removePerson')}
                    </button>
                  </div>
                ))}
                {form.persons.filter((p) => p.role === 'Garante').length === 0 && (
                  <p className="text-xs italic text-slate-400">{t('step2.noGarantes')}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 3: Precio y Ajuste ── */}
        {step === 2 && (
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{t('step3.title')}</h2>
              <p className="text-sm text-slate-500">{t('step3.description')}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-sm">
              <div>
                <label htmlFor="contract-rent" className="block text-xs font-medium text-slate-500 mb-1">{t('step3.rentAmount')} *</label>
                <AmountInput
                  id="contract-rent"
                  autoFocus
                  spec={rentSpec}
                  aria-invalid={Boolean(stepErrors.rentAmount)}
                  value={form.rentAmount}
                  onChange={(rent) => update('rentAmount', rent)}
                  placeholder={t('step3.rentAmountPlaceholder')}
                  className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${stepErrors.rentAmount ? 'border-red-300' : 'border-slate-200'}`}
                />
                {stepErrors.rentAmount && <p className="mt-1 text-xs text-red-600">{stepErrors.rentAmount}</p>}
              </div>
              <div>
                <label htmlFor="contract-currency" className="block text-xs font-medium text-slate-500 mb-1">{t('step3.currency')}</label>
                <select
                  id="contract-currency"
                  value={form.currency}
                  onChange={(e) => update('currency', e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                >
                  {Object.values(Currency).map((c) => (
                    <option key={c} value={c}>{tCommon.has(`currencies.${c}`) ? tCommon(`currencies.${c}`) : c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="max-w-sm">
              <label htmlFor="contract-deposit" className="block text-xs font-medium text-slate-500 mb-1">{t('step3.depositAmount')}</label>
              <AmountInput
                id="contract-deposit"
                spec={depositSpec}
                aria-invalid={Boolean(stepErrors.depositAmount)}
                value={form.depositAmount}
                onChange={(deposit) => update('depositAmount', deposit)}
                placeholder={t('step3.depositPlaceholder')}
                className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${stepErrors.depositAmount ? 'border-red-300' : 'border-slate-200'}`}
              />
              {stepErrors.depositAmount && <p className="mt-1 text-xs text-red-600">{stepErrors.depositAmount}</p>}
            </div>

            <AdjustmentFields
              values={form}
              errors={stepErrors}
              onChange={(key, value) => update(key, value)}
            />

            {/* Convenciones de liquidación pactables */}
            <details className="group border-t border-slate-100 pt-4" open={stepErrors.repairPreauthLimit ? true : undefined}>
              <summary className="cursor-pointer list-none rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900">{tConv('title')}</span>
                  <span className="text-xs text-brand-600 group-open:hidden">{t('step3.conventionsShow')}</span>
                  <span className="hidden text-xs text-brand-600 group-open:inline">{t('step3.conventionsHide')}</span>
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">{t('step3.conventionsHint')}</span>
              </summary>
              <p className="mt-3 text-xs text-slate-500">{tConv('description')}</p>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {CONVENTION_FIELDS.map((field) => (
                  <div key={field}>
                    <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor={`conv-${field}`}>
                      {tConv(`${field}.label`)}
                    </label>
                    <select
                      id={`conv-${field}`}
                      value={form.liquidationRules[field]}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          liquidationRules: { ...prev.liquidationRules, [field]: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    >
                      <option value="">{tConv('useDefault')}</option>
                      {CONVENTION_OPTIONS[field].map((option) => (
                        <option key={option} value={option}>
                          {tConv(`${field}.options.${option}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="upfront-threshold">
                    {tConv('upfrontThreshold.label')}
                  </label>
                  <input
                    id="upfront-threshold"
                    inputMode="numeric"
                    value={form.upfrontThresholdFees}
                    onChange={(e) => setForm((prev) => ({ ...prev, upfrontThresholdFees: e.target.value.replace(/\D/g, '') }))}
                    placeholder={defaultUpfront !== null ? tConv('upfrontThreshold.placeholder', { value: defaultUpfront }) : ''}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                  <p className="mt-1 text-xs text-slate-400">{tConv('upfrontThreshold.hint')}</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="lessor-direct-owes">
                    {tConv('lessorDirectOwes.label')}
                  </label>
                  <select
                    id="lessor-direct-owes"
                    value={form.lessorDirectOwes}
                    onChange={(e) => setForm((prev) => ({ ...prev, lessorDirectOwes: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  >
                    <option value="">{tConv('useDefault')}</option>
                    {Object.values(LessorDirectOwes).map((option) => (
                      <option key={option} value={option}>
                        {tConv(`lessorDirectOwes.options.${option}`)}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-400">{tConv('lessorDirectOwes.hint')}</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="repair-preauth-limit">
                    {tConv('repairPreauthLimit.label')}
                  </label>
                  <div className="flex gap-2">
                    <select
                      aria-label={tConv('repairPreauthLimit.currency')}
                      value={form.repairPreauthCurrency}
                      onChange={(e) => setForm((prev) => ({ ...prev, repairPreauthCurrency: e.target.value }))}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm text-slate-900"
                    >
                      <option value="ARS">ARS</option>
                      <option value="USD">USD</option>
                    </select>
                    <AmountInput
                      id="repair-preauth-limit"
                      spec={limitSpec}
                      value={form.repairPreauthLimit}
                      onChange={(repairPreauthLimit) => setForm((prev) => ({ ...prev, repairPreauthLimit }))}
                      placeholder={defaultRepairLimit !== null ? tConv('repairPreauthLimit.placeholder', { value: defaultRepairLimit }) : ''}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                    />
                  </div>
                  {stepErrors.repairPreauthLimit && <p className="mt-1 text-xs text-red-600">{stepErrors.repairPreauthLimit}</p>}
                  <p className="mt-1 text-xs text-slate-400">{tConv('repairPreauthLimit.hint')}</p>
                </div>
              </div>
            </details>

            {/* Adjustment summary */}
            {form.adjustmentType && (
              <div className="bg-slate-50 rounded-lg p-3">
                <p className="text-xs font-medium text-slate-600 mb-1">{t('step3.adjustmentSummary')}</p>
                <p className="text-sm text-slate-700">
                  {form.adjustmentType === 'IPC' && t('step3.summaryIPC')}
                  {form.adjustmentType === 'ICL' && t('step3.summaryICL')}
                  {form.adjustmentType === 'UVA' && t('step3.summaryUVA')}
                  {form.adjustmentType === 'CCP' && t('step3.summaryCCP')}
                  {form.adjustmentType === 'FixedPercent' && t('step3.summaryFixed', { pct: form.customAdjustmentPct || '0' })}
                  {form.adjustmentType === 'Custom' && t('step3.summaryCustom', { pct: form.customAdjustmentPct || '0' })}
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── STEP 4: Garantías ── */}
        {step === 3 && (
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{t('step4.title')}</h2>
              <p className="text-sm text-slate-500">{t('step4.description')}</p>
            </div>

            {form.guarantees.length === 0 && (
              <p className="text-sm text-slate-400 italic">{t('step4.noGuarantees')}</p>
            )}

            {form.guarantees.map((g, i) => (
              <GuaranteeFields
                key={g._key}
                index={i}
                value={g}
                showErrors
                onChange={(key, value) => updateGuarantee(i, key, value)}
                onRemove={() => removeGuarantee(i)}
              />
            ))}
            {stepErrors.guarantees && <p className="text-xs text-red-600">{stepErrors.guarantees}</p>}

            <button
              type="button"
              onClick={addGuarantee}
              className="px-4 py-2 rounded-lg border border-dashed border-slate-300 text-sm text-slate-600 hover:bg-slate-50 hover:border-slate-400 transition-colors w-full"
            >
              + {t('step4.addGuarantee')}
            </button>
          </div>
        )}

        {/* Navigation buttons */}
        {step === STEPS.length - 1 && (
          <p className="text-sm text-slate-500">{t('finishHint')}</p>
        )}
        {previousUndecided && (
          <PreviousContractUndecided
            info={previousUndecided}
            startDate={form.startDate}
            busy={submitting !== ''}
            actionLabel={t('previousUndecidedSave')}
            onConfirm={(close) => void save('activate', close)}
          />
        )}
        {activationProblems && (
          <ActivationProblems
            problems={activationProblems}
            onFix={(section) => {
              setActivationProblems(null);
              setStep(section === 'datos' || section === 'fechas' ? 0 : 1);
            }}
          />
        )}
        {error != null && <ErrorNotice error={error} />}

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={goBack}
            disabled={step === 0}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('back')}
          </button>

          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={goNext}
              className="px-6 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors shadow-sm"
            >
              {t('next')}
            </button>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="submit"
                disabled={submitting !== ''}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {submitting === 'draft' && <Spinner className="w-4 h-4" />}
                {submitting === 'draft' ? t('creating') : t('saveDraft')}
              </button>
              <button
                type="button"
                onClick={() => void save('activate')}
                disabled={submitting !== '' || (form.lessors.length > 0 && !lessorsSumOk)}
                title={form.lessors.length > 0 && !lessorsSumOk ? tParties('activateNeedsHundred') : undefined}
                className="px-6 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {submitting === 'activate' && <Spinner className="w-4 h-4 text-white" />}
                {submitting === 'activate' ? t('activating') : t('saveAndActivate')}
              </button>
            </div>
          )}
        </div>
      </form>
      {/* Fuera del <form>: un envío del diálogo no debe tocar el del asistente. */}
      <PersonQuickCreateDialog
        open={quickCreate !== null}
        onClose={() => setQuickCreate(null)}
        onSelected={addQuickCreated}
        requiredRoles={quickCreate ? [quickCreate.role] : []}
        initialText={quickCreate?.text}
        title={quickCreate ? quickTitles[quickCreate.role] : ''}
      />
    </div>
  );
}
