import {
  BNA_RATE_KINDS,
  CAP_BASES,
  MISSING_RATE_BEHAVIORS,
  PARTIAL_PAYMENT_ALLOCATIONS,
  PENALTY_MODES,
  PenaltyConfigSchema,
  ROUNDING_MODES,
  type PenaltyConfig,
  type PenaltyMode,
} from '@realfy/shared';
import { editableAmount, MONEY, readAmount, WHOLE, type AmountSpec, type NumberLocale } from './amount-input';

/** Opciones pactables de la regla y sus valores, el primero es el por defecto. */
export const PENALTY_RULE_OPTIONS = {
  partialPaymentAllocation: PARTIAL_PAYMENT_ALLOCATIONS,
  roundingMode: ROUNDING_MODES,
  capBase: CAP_BASES,
  bnaRateKind: BNA_RATE_KINDS,
  missingRateBehavior: MISSING_RATE_BEHAVIORS,
} as const;
export type PenaltyOptionField = keyof typeof PENALTY_RULE_OPTIONS;
/** Las que solo valen con la tasa BNA. */
export const BNA_OPTION_FIELDS: readonly PenaltyOptionField[] = ['bnaRateKind', 'missingRateBehavior'];

/** Modos de punitorio en el orden en que se ofrecen. */
export const PENALTY_RULE_MODES: readonly PenaltyMode[] = PENALTY_MODES;

/** Los modos de porcentaje se cargan en % por día; el monto fijo, en pesos por día. */
export function isPercentMode(mode: PenaltyMode): boolean {
  return mode !== 'daily_fixed';
}

/** Valores del formulario: todo en texto, y la tasa diaria en porcentaje. */
export interface PenaltyRuleForm {
  mode: PenaltyMode;
  value: string;
  graceDays: string;
  maxMultiplier: string;
  bnaMultiplier: string;
  yearDays: string;
  partialPaymentAllocation: string;
  roundingMode: string;
  capBase: string;
  bnaRateKind: string;
  missingRateBehavior: string;
}

/** Tasa diaria en %: hasta 6 decimales y como máximo 100 (un punitorio diario de 1000 % no es una tasa). */
export const RULE_PERCENT: AmountSpec = { maxDecimals: 6, maxIntegerDigits: 3, max: '100', strictGroup: true, kind: 'percent' };
/** Monto fijo por día: es dinero, con la regla del idioma («1.500» es mil quinientos). */
export const RULE_AMOUNT: AmountSpec = { ...MONEY, pad: false };
/** Valor de la regla según el modo. */
export const ruleValueSpec = (mode: PenaltyMode): AmountSpec => (isPercentMode(mode) ? RULE_PERCENT : RULE_AMOUNT);
/** Multiplicadores (tope y tasa BNA): mayores que cero y de una o dos cifras enteras. */
export const MULTIPLIER: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 2, positive: true, strictGroup: true, kind: 'quantity' };

const defaultPenaltyRuleForm = (locale: NumberLocale): PenaltyRuleForm => ({
  mode: 'max_bna_or_daily',
  value: editableAmount('0.3', locale),
  graceDays: '0',
  maxMultiplier: '2',
  bnaMultiplier: '2',
  yearDays: '365',
  partialPaymentAllocation: 'RentaPrimero',
  roundingMode: 'Total',
  capBase: 'SaldoInicioMora',
  bnaRateKind: 'Nominal',
  missingRateBehavior: 'AplicarPiso',
});

/** Corre la coma decimal `places` lugares (positivo: ×10^places), en texto: sin coma flotante. Lo que no es decimal queda igual. */
export function shiftDecimal(value: string, places: number): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return value;
  let all = match[1] + (match[2] ?? '');
  let point = match[1].length + places;
  if (point <= 0) {
    all = '0'.repeat(1 - point) + all;
    point = 1;
  }
  if (point > all.length) all = all.padEnd(point, '0');
  const int = all.slice(0, point).replace(/^0+(?=\d)/, '');
  const fraction = all.slice(point).replace(/0+$/, '');
  return fraction ? `${int}.${fraction}` : int;
}

export function ruleToForm(config: PenaltyConfig | null | undefined, locale: NumberLocale): PenaltyRuleForm {
  const defaults = defaultPenaltyRuleForm(locale);
  if (!config) return defaults;
  return {
    mode: config.mode,
    value: editableAmount(isPercentMode(config.mode) ? shiftDecimal(config.value, 2) : config.value, locale),
    graceDays: String(config.graceDays),
    maxMultiplier: editableAmount(config.maxMultiplier, locale),
    bnaMultiplier: config.bnaMultiplier ? editableAmount(config.bnaMultiplier, locale) : defaults.bnaMultiplier,
    yearDays: String(config.yearDays ?? 365),
    partialPaymentAllocation: config.partialPaymentAllocation ?? 'RentaPrimero',
    roundingMode: config.roundingMode ?? 'Total',
    capBase: config.capBase ?? 'SaldoInicioMora',
    bnaRateKind: config.bnaRateKind ?? 'Nominal',
    missingRateBehavior: config.missingRateBehavior ?? 'AplicarPiso',
  };
}

export type RuleFormResult =
  | { ok: true; value: PenaltyConfig }
  | { ok: false; errors: Partial<Record<keyof PenaltyRuleForm, string>> };

/** Valida el formulario con el mismo esquema de la API; los mensajes son claves del namespace `penaltyRule.errors`. */
export function formToRule(form: PenaltyRuleForm, locale: NumberLocale): RuleFormResult {
  const read = (raw: string, spec: AmountSpec): string => readAmount(raw, locale, spec) ?? '';
  const value = read(form.value, ruleValueSpec(form.mode));
  const candidate: Record<string, unknown> = {
    mode: form.mode,
    value: isPercentMode(form.mode) ? shiftDecimal(value, -2) : value,
    graceDays: Number(readAmount(form.graceDays, locale, WHOLE) ?? NaN),
    maxMultiplier: read(form.maxMultiplier, MULTIPLIER),
    partialPaymentAllocation: form.partialPaymentAllocation,
    roundingMode: form.roundingMode,
    capBase: form.capBase,
  };
  if (form.mode === 'max_bna_or_daily') {
    candidate.bnaMultiplier = read(form.bnaMultiplier, MULTIPLIER);
    candidate.yearDays = Number(form.yearDays);
    candidate.bnaRateKind = form.bnaRateKind;
    candidate.missingRateBehavior = form.missingRateBehavior;
  }
  const parsed = PenaltyConfigSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, value: parsed.data };
  const errors: Partial<Record<keyof PenaltyRuleForm, string>> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof PenaltyRuleForm | undefined;
    if (field && !errors[field]) errors[field] = 'invalid';
  }
  return { ok: false, errors };
}
