import {
  operationalDefaultsFormSchema,
  type OperationalDefaultsFormInput,
} from '@realfy/shared';
import type { FormSchema } from '@/hooks/use-zod-form';
import {
  amountIssue,
  editableAmount,
  localeOfContext,
  MONEY,
  PERCENT_4,
  WHOLE,
  type AmountSpec,
  type NumberLocale,
  readAmount,
} from './amount-input';

/** Cantidad de honorarios de la pauta de adelanto (decimal, no monetaria). */
export const FEES_COUNT: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 4, strictGroup: true, kind: 'quantity' };

/**
 * Qué admite cada campo numérico del formulario de valores por defecto. Todos los demás son listas y casillas.
 * Los importes (`MONEY`) tienen 2 decimales; los enteros, ninguno; los porcentajes, hasta 4.
 */
export const DEFAULTS_NUMBER_FIELDS: Partial<Record<keyof OperationalDefaultsFormInput, AmountSpec>> = {
  dueDay: WHOLE,
  leadDays: WHOLE,
  ipcLagMonths: WHOLE,
  commissionPct: PERCENT_4,
  feeAlta: PERCENT_4,
  feeRenovacion: PERCENT_4,
  feeVentaConstruido: PERCENT_4,
  feeVentaLote: PERCENT_4,
  feeInstallments: WHOLE,
  feeLessorSharePct: PERCENT_4,
  feeVatPct: PERCENT_4,
  feeStaffCommissionPct: PERCENT_4,
  valuationUsd: MONEY,
  upfrontThresholdFees: FEES_COUNT,
  firstReminderDays: WHOLE,
  everyDays: WHOLE,
  collectionsMaxLevel: WHOLE,
  collectionsLetterTermDays: WHOLE,
  redDays: WHOLE,
  yellowDays: WHOLE,
  ownerStatementCloseDay: WHOLE,
  repairPreauthLimit: MONEY,
  repairMgmtFeePct: PERCENT_4,
  messagingFromHour: WHOLE,
  messagingUntilHour: WHOLE,
  salesReservationDays: WHOLE,
};

/** Los valores guardados (decimales con punto) como se escriben en el idioma de la interfaz. */
export function defaultsToTyped(form: OperationalDefaultsFormInput, locale: NumberLocale): OperationalDefaultsFormInput {
  const typed: Record<string, unknown> = { ...form };
  for (const field of Object.keys(DEFAULTS_NUMBER_FIELDS)) typed[field] = editableAmount(String(typed[field] ?? ''), locale);
  return typed as unknown as OperationalDefaultsFormInput;
}

/**
 * El esquema compartido del formulario, pero leyendo los números como se escriben en el idioma: «1.500» es mil
 * quinientos en español y «65.5» se rechaza con su motivo. El esquema compartido recibe ya el decimal con punto.
 */
export const operationalDefaultsTypedSchema: FormSchema<OperationalDefaultsFormInput> = {
  safeParse(input, context) {
    const locale = localeOfContext(context);
    const values = input as Record<string, unknown>;
    const issues: { path: PropertyKey[]; message: string }[] = [];
    const canonical: Record<string, unknown> = { ...values };
    for (const [field, spec] of Object.entries(DEFAULTS_NUMBER_FIELDS)) {
      const text = String(values[field] ?? '');
      const issue = amountIssue(text, locale, spec);
      if (issue) issues.push({ path: [field], message: issue });
      else canonical[field] = readAmount(text, locale, spec) ?? text.trim();
    }
    if (issues.length > 0) return { success: false, error: { issues } };
    const result = operationalDefaultsFormSchema.safeParse(canonical);
    if (result.success) return { success: true, data: result.data };
    return {
      success: false,
      error: { issues: result.error.issues.map((i) => ({ path: i.path, message: i.message })) },
    };
  },
};
