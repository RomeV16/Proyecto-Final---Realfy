import {
  AdjustmentPeriod,
  Money,
  toAmountString,
  AdjustmentType,
  Currency,
  ExpirationLight,
  FollowUpKind,
  FollowUpOutcome,
  OralExtensionSchema,
  RenewContractSchema,
} from '@realfy/shared';
import { MONEY_POSITIVE, PERCENT_OPEN, readAmount, type AmountSpec, type NumberLocale } from './amount-input';
import { readPositiveAmount } from './cash';
import { sharedFormSchema, type SharedSchema } from './form-schema';

/* ──────────── Lo que devuelve la API ──────────── */

export interface FollowUpTask {
  id: string;
  code: string;
  label: string;
  done: boolean;
  doneAt: string | null;
  doneById: string | null;
  dueDate: string | null;
}

/** Un seguimiento del fin de un contrato; el color (`light`) lo calcula la API y es null si está cerrado. */
export interface FollowUp {
  id: string;
  contractId: string;
  kind: string;
  status: string;
  outcome: string;
  dueDate: string;
  assigneeId: string | null;
  notes: string | null;
  closedAt: string | null;
  effectiveEnd: string;
  signedEnd: string;
  daysLeft: number;
  light: string | null;
  property: string | null;
  tenantName: string | null;
  tasks: FollowUpTask[];
  progress: { done: number; total: number };
}

/** Los colores del semáforo, del más urgente al menos. */
export const LIGHTS = [ExpirationLight.Expired, ExpirationLight.Red, ExpirationLight.Yellow, ExpirationLight.Green] as const;
export const KINDS = [FollowUpKind.Renovacion, FollowUpKind.Devolucion] as const;
export const OUTCOMES = [
  FollowUpOutcome.Pendiente,
  FollowUpOutcome.Renovado,
  FollowUpOutcome.Devuelto,
  FollowUpOutcome.Prorrogado,
] as const;
export const ADJUSTMENT_TYPES = [
  AdjustmentType.IPC,
  AdjustmentType.ICL,
  AdjustmentType.UVA,
  AdjustmentType.FixedPercent,
] as const;
export const ADJUSTMENT_PERIODS = [
  AdjustmentPeriod.Trimestral,
  AdjustmentPeriod.Cuatrimestral,
  AdjustmentPeriod.Semestral,
  AdjustmentPeriod.Anual,
] as const;
export const FEE_CURRENCIES = [Currency.ARS, Currency.USD] as const;

/* ──────────── Formularios ──────────── */

/** Esquema de formulario a partir de uno compartido: cada error va a su campo con la clave `followUps.errors.<campo>`. */
const formSchema = (
  shared: SharedSchema,
  body: (values: Record<string, string>, locale: NumberLocale) => Record<string, unknown>,
  fallbackField: string,
  fieldOf: Record<string, string> = {},
  numbers: Record<string, AmountSpec> = {},
) => sharedFormSchema('followUps', shared, body, fallbackField, fieldOf, numbers);

export interface OralExtensionFormValues {
  until: string;
  note: string;
}

export const oralExtensionFormSchema = formSchema(
  OralExtensionSchema,
  (v) => ({ until: v.until, note: (v.note ?? '').trim() }),
  'until',
);

export interface RenewFormValues {
  start: string;
  end: string;
  rent: string;
  /** Vacío = la regla de ajuste sigue igual. */
  adjustmentType: string;
  adjustmentPeriod: string;
  customPct: string;
  guarantorPersonIds: string[];
  feeAmount: string;
  feeCurrency: string;
  /** Moneda del alquiler del contrato: el alquiler nuevo se escribe en ella. */
  rentCurrency?: string;
  signedAt: string;
  notes: string;
}

const trimmed = (value: string | undefined) => (value ?? '').trim();

export const renewFormSchema = formSchema(
  RenewContractSchema,
  (v, locale) => {
    const values = v as unknown as RenewFormValues;
    const fee = readPositiveAmount(values.feeAmount ?? '', locale, values.feeCurrency);
    const changesRule = trimmed(values.adjustmentType) !== '';
    return {
      start: values.start,
      end: values.end,
      rent: readPositiveAmount(values.rent ?? '', locale, values.rentCurrency) ?? '',
      ...(changesRule && {
        adjustment: {
          adjustmentType: values.adjustmentType,
          adjustmentPeriod: values.adjustmentPeriod,
          ...(values.adjustmentType === AdjustmentType.FixedPercent && { customPct: readAmount(values.customPct, locale, PERCENT_OPEN) ?? trimmed(values.customPct) }),
        },
      }),
      ...(values.guarantorPersonIds?.length > 0 && { guarantorPersonIds: values.guarantorPersonIds }),
      ...(fee && { fee: { amount: fee, currency: values.feeCurrency } }),
      ...(trimmed(values.signedAt) && { signedAt: trimmed(values.signedAt) }),
      ...(trimmed(values.notes) && { notes: trimmed(values.notes) }),
    };
  },
  'end',
  { adjustment: 'adjustmentType', fee: 'feeAmount' },
  { rent: MONEY_POSITIVE, feeAmount: MONEY_POSITIVE, customPct: PERCENT_OPEN },
);

const DAY_MS = 86_400_000;

/** Día siguiente a una fecha ISO, como `YYYY-MM-DD`. */
export function dayAfter(iso: string): string {
  return new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** Fin de un período de `months` meses que empieza en `start` (un día antes del mismo día `months` meses después). */
export function periodEnd(start: string, months: number): string {
  const [y, m, d] = start.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, d));
  // Un 31 que cae en un mes más corto se corre al último día de ese mes.
  if (date.getUTCDate() !== d) date.setUTCDate(0);
  return new Date(date.getTime() - DAY_MS).toISOString().slice(0, 10);
}

/**
 * Honorarios de renovación sugeridos: `pct` % del total del alquiler del período (alquiler por los meses que dura).
 * Es solo una propuesta que se puede cambiar; null si falta algún dato.
 */
export function suggestedRenewalFee(rent: string, start: string, end: string, pct: number | null, locale: NumberLocale): string | null {
  const amount = readPositiveAmount(rent, locale);
  if (!amount || pct === null || pct <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const days = (Date.parse(`${end}T00:00:00.000Z`) + DAY_MS - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS;
  const months = Math.round(days / (365.25 / 12));
  if (months < 1) return null;
  return toAmountString(new Money(amount).times(months).times(pct).div(100));
}
