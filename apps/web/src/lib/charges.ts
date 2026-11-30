import {
  ChargeTarget,
  CreatePendingChargeSchema,
  LineBeneficiary,
  PendingChargeKind,
  SYSTEM_ONLY_CHARGE_KINDS,
  PendingChargeStatus,
} from '@realfy/shared';
import type { FormSchema } from '@/hooks/use-zod-form';
import { amountIssue, currencyOfContext, isZeroAmount, localeOfContext, MONEY_SIGNED, readAmount, withCurrency, type NumberLocale } from './amount-input';
import { parseDateInput } from './service-bills';

/** Un cargo del centro de carga, como lo devuelve la API. */
export interface PendingChargeRow {
  id: string;
  propertyId: string;
  contractId: string | null;
  chargedTo: string;
  kind: string;
  description: string;
  /** Con signo: un negativo es un crédito a favor de quien lo soporta. */
  amount: string;
  currency: string;
  beneficiary: string;
  incurredAt: string;
  targetPeriod: string | null;
  status: string;
  requiresUpfront: boolean;
  installmentNo: number;
  installmentOf: number;
  imputedLiquidacionId: string | null;
  /** Origen que puso el sistema (por ejemplo, `ContractAdjustment` en la diferencia de un ajuste). */
  sourceType?: string | null;
  /** Mes cuya diferencia de alquiler cobra el cargo, si es una. */
  forPeriod?: string | null;
  property?: { id: string; title: string } | null;
  lessor?: { id: string; firstName: string; lastName: string } | null;
}

export interface ChargesResponse {
  items: PendingChargeRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface BulkChargeResult {
  index: number;
  status: 'created' | 'error';
  chargeIds?: string[];
  error?: { code: string; message: string };
}

export interface BulkChargesResponse {
  results: BulkChargeResult[];
  created: number;
  failed: number;
}

export const CHARGE_TARGETS = Object.values(ChargeTarget);
export const CHARGE_KINDS = Object.values(PendingChargeKind);
/**
 * Las clases que se pueden cargar a mano: el ajuste retroactivo termina como renglón de alquiler y
 * solo lo crea el sistema (la diferencia de un ajuste aplicado tarde). El filtro del listado sí lo ofrece.
 */
export const MANUAL_CHARGE_KINDS = CHARGE_KINDS.filter((kind) => !SYSTEM_ONLY_CHARGE_KINDS.includes(kind));
export const CHARGE_STATUSES = Object.values(PendingChargeStatus);
export const CHARGE_BENEFICIARIES = [LineBeneficiary.Locador, LineBeneficiary.Inmobiliaria] as const;

/** Importe de un cargo: con signo (un negativo es un crédito) y hasta 2 decimales; el esquema de la API no admite cero. */
export const CHARGE_AMOUNT = MONEY_SIGNED;

/** El importe de un cargo como decimal canónico («1.500,00» en español → `1500.00`), o null si no se entiende o es cero. */
export function readChargeAmount(raw: string, locale: NumberLocale, currency?: string): string | null {
  const value = readAmount(raw, locale, withCurrency(CHARGE_AMOUNT, currency));
  return value === null || isZeroAmount(value) ? null : value;
}

/** Clave del mensaje de un importe de cargo no vacío que no sirve (no se entiende, o es cero); `null` si está bien. */
export function chargeAmountIssue(raw: string, locale: NumberLocale, currency?: string): string | null {
  if (raw.trim() === '') return null;
  const issue = amountIssue(raw, locale, withCurrency(CHARGE_AMOUNT, currency));
  if (issue) return issue;
  return readChargeAmount(raw, locale, currency) === null ? 'charges.bulk.validation.amount' : null;
}

const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

export interface ChargeFormValues {
  contractId: string;
  propertyId: string;
  chargedTo: string;
  lessorPersonId: string;
  kind: string;
  description: string;
  amount: string;
  currency: string;
  beneficiary: string;
  incurredAt: string;
  targetPeriod: string;
  installments: string;
  notes: string;
  /** Motivo de un crédito al inquilino fuera de una devolución (una nota de crédito: Admin o Gerente). */
  creditReason?: string;
}

/** Un importe negativo al inquilino fuera de una devolución: es una nota de crédito y pide motivo. */
export function isCreditNote(values: Pick<ChargeFormValues, 'chargedTo' | 'kind' | 'amount'> & { currency?: string }, locale: NumberLocale): boolean {
  const amount = readChargeAmount(values.amount ?? '', locale, values.currency);
  return values.chargedTo === 'Inquilino' && values.kind !== 'Devolucion' && !!amount && amount.startsWith('-');
}

/** Un cargo a partir de los valores de un formulario o de una fila de planilla (el importe se lee en el idioma de la pantalla). */
export function chargeBody(values: Record<string, string>, locale: NumberLocale): Record<string, unknown> {
  const installments = (values.installments ?? '').trim();
  return {
    contractId: orNull(values.contractId ?? ''),
    propertyId: orNull(values.propertyId ?? '') ?? undefined,
    chargedTo: values.chargedTo,
    // Solo un gasto al locador elige locador; sin elegir es de todos, según su porcentaje.
    lessorPersonId: values.chargedTo === 'Locador' ? orNull(values.lessorPersonId ?? '') : null,
    kind: values.kind,
    description: (values.description ?? '').trim(),
    amount: readChargeAmount(values.amount ?? '', locale, values.currency || undefined) ?? '',
    currency: values.currency || undefined,
    beneficiary: values.beneficiary || undefined,
    incurredAt: parseDateInput(values.incurredAt ?? '') ?? '',
    targetPeriod: orNull(values.targetPeriod ?? ''),
    installments: installments === '' ? undefined : Number(installments),
    notes: orNull(values.notes ?? ''),
    ...(orNull(values.creditReason ?? '') ? { creditReason: (values.creditReason ?? '').trim() } : {}),
  };
}

/**
 * Esquema del formulario: arma el cuerpo y lo valida con el esquema compartido. Cada error queda en su campo,
 * con la clave `charges.errors.<campo>` que `useSchemaMessages` traduce.
 */
export const chargeFormSchema: FormSchema<Record<string, unknown>> = {
  safeParse(input, context) {
    const locale = localeOfContext(context);
    const values = input as Record<string, string>;
    const unreadable = chargeAmountIssue(values.amount ?? '', locale, currencyOfContext(context) ?? (values.currency || undefined));
    const result = CreatePendingChargeSchema.safeParse(chargeBody(values, locale));
    if (unreadable) {
      const issues = result.success ? [] : result.error.issues.filter((issue) => issue.path[0] !== 'amount');
      return {
        success: false,
        error: {
          issues: [
            { path: ['amount'], message: unreadable },
            ...issues.map((issue) => ({ path: [issue.path[0] ?? 'propertyId'], message: `charges.errors.${String(issue.path[0] ?? 'propertyId')}` })),
          ],
        },
      };
    }
    if (result.success) return { success: true, data: result.data as Record<string, unknown> };
    return {
      success: false,
      error: {
        issues: result.error.issues.map((issue) => ({
          path: [issue.path[0] ?? 'propertyId'],
          message: `charges.errors.${String(issue.path[0] ?? 'propertyId')}`,
        })),
      },
    };
  },
};

export type ChargeAction = 'forceImpute' | 'markPaidUpfront' | 'agencyExpense' | 'cancel' | 'release';

/** Un cargo de diferencia de alquiler (con su mes): anularlo deja el mes saldado; lo hace Admin o Gerente con motivo. */
export function isDifferenceCharge(row: Pick<PendingChargeRow, 'kind' | 'sourceType' | 'forPeriod'>): boolean {
  return row.kind === 'AjusteRetroactivo' && row.sourceType === 'ContractAdjustment' && !!row.forPeriod;
}

/**
 * Un cargo del mecanismo anterior: ajuste retroactivo del sistema sin mes. La revisión de los meses
 * anteriores al cambio lo cuenta, así que anularlo también es de Admin o Gerente, con motivo.
 */
export function isOldRentCharge(row: Pick<PendingChargeRow, 'kind' | 'sourceType' | 'forPeriod'> & Partial<Pick<PendingChargeRow, 'contractId'>>): boolean {
  return row.kind === 'AjusteRetroactivo' && row.sourceType === 'ContractAdjustment' && !row.forPeriod && !!row.contractId;
}

/** Anularlo pide motivo y Admin o Gerente: una diferencia de alquiler o un cargo del mecanismo anterior. */
export function cancelNeedsReason(row: Pick<PendingChargeRow, 'kind' | 'sourceType' | 'forPeriod'> & Partial<Pick<PendingChargeRow, 'contractId'>>): boolean {
  return isDifferenceCharge(row) || isOldRentCharge(row);
}

/** Lo que se puede hacer con un cargo según su estado (`canCancelDifference`: Admin o Gerente). */
export function chargeActions(
  row: Pick<PendingChargeRow, 'status' | 'chargedTo' | 'requiresUpfront'> & Partial<Pick<PendingChargeRow, 'kind' | 'sourceType' | 'forPeriod' | 'contractId'>>,
  canCancelDifference = true,
): ChargeAction[] {
  if (row.status === PendingChargeStatus.Imputado) return ['release'];
  if (row.status !== PendingChargeStatus.Pendiente) return [];
  const actions: ChargeAction[] = [];
  if (row.chargedTo === ChargeTarget.Inquilino) {
    if (row.requiresUpfront) actions.push('forceImpute');
    actions.push('markPaidUpfront');
  }
  // Un gasto de la inmobiliaria se cierra como egreso de una de sus cuentas.
  if (row.chargedTo === ChargeTarget.Inmobiliaria) actions.push('agencyExpense');
  if (canCancelDifference || !cancelNeedsReason({ kind: row.kind ?? '', sourceType: row.sourceType, forPeriod: row.forPeriod, contractId: row.contractId })) actions.push('cancel');
  return actions;
}

/** "YYYY-MM" del mes de un cargo para mostrarlo: el elegido o, si no hay, el del gasto. */
export function chargeMonth(row: Pick<PendingChargeRow, 'targetPeriod' | 'incurredAt'>): string {
  return (row.targetPeriod ?? row.incurredAt).slice(0, 7);
}
