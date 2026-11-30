import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChargeRentDifferenceSchema,
  CreateCashMovementSchema,
  CreateCompensationSchema,
  CreateLiquidacionLineItemSchema,
  CreatePaymentSchema,
  CreatePendingChargeSchema,
  CreateCommissionSchema,
  CreateContractSchema,
  CreateConversionSchema,
  CreateIndexDataSchema,
  DEFAULT_OPERATIONAL_DEFAULTS,
  EmitInvoiceDtoSchema,
  FeeShareInputSchema,
  PenaltyConfigSchema,
  RegisterProviderPaymentSchema,
  RenewContractSchema,
  RenglonSchema,
  ReplaceContractLessorsSchema,
  TributoSchema,
  operationalDefaultsFormSchema,
  operationalDefaultsToForm,
} from '@realfy/shared';
import {
  EXCHANGE_RATE_SPEC,
  INDEX_VALUE,
  INVOICE_QUANTITY,
  INVOICE_UNIT_PRICE,
  MONEY,
  MONEY_POSITIVE,
  PERCENT,
  PERCENT_4,
  PERCENT_OPEN,
  QUANTITY_3,
  RATE,
  readAmountResult,
  type AmountSpec,
} from './amount-input';
import { FEES_COUNT } from './operational-defaults-input';
import { CHARGE_AMOUNT } from './charges';
import { MULTIPLIER, RULE_PERCENT } from './penalty-rule';

/**
 * CP-3033: cada perfil que usa un formulario se prueba contra el esquema de la API del campo, importado de
 * `@realfy/shared` (no se busca texto en el archivo). Se prueban los bordes (máximo de enteros y de decimales, y uno
 * más) y lo que el perfil acepta lo acepta el esquema; al revés también, salvo donde la API no pone tope y el perfil
 * pone uno razonable (`unbounded`).
 */
const SHARED = join(__dirname, '../../../../packages/shared/src');
const UUID = '0d9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c11';

interface Profile {
  name: string;
  spec: AmountSpec;
  /** El campo de la API donde se usa (para el mensaje). */
  field: string;
  /** ¿El esquema de la API acepta este valor en ese campo? */
  schema: (value: string) => boolean;
  /** El esquema no tiene tope de enteros o de valor: el perfil puede ser más estricto. */
  unbounded?: boolean;
  /** La API rechaza el cero y el formulario también (con su propio aviso, no el del perfil). */
  nonZero?: boolean;
}

/** El esquema acepta el campo si ningún error de validación apunta a él (los demás campos del cuerpo no importan). */
const accepts =
  (schema: { safeParse: (input: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[] }[] } } }, base: Record<string, unknown>, field: string, wrap?: (value: string) => unknown) =>
  (value: string) => {
    const result = schema.safeParse({ ...base, [field]: wrap ? wrap(value) : value });
    return result.success || !(result.error?.issues ?? []).some((issue) => issue.path.includes(field));
  };

const contractBase = { propertyId: UUID, contractType: 'Alquiler', startDate: '2026-01-01', rentAmount: '1', adjustmentType: 'FixedPercent', adjustmentPeriod: 'Trimestral' };
const tributoBase = { id: 1, baseImp: '1', alic: '1', importe: '1' };
const renglonBase = { descripcion: 'x', cantidad: '1', precioUnitario: '1', alicuotaId: 5 };
const penaltyBase = { mode: 'daily_percent', value: '0.003', graceDays: 0, maxMultiplier: '2' };
const defaultsBase = operationalDefaultsToForm(DEFAULT_OPERATIONAL_DEFAULTS);
const chargeBase = { propertyId: UUID, chargedTo: 'Locador', kind: 'Otro', description: 'x', incurredAt: '2026-01-01' };

const PROFILES: Profile[] = [
  { name: 'MONEY (importe de un tributo)', spec: MONEY, field: 'tributos[].importe', schema: accepts(TributoSchema, tributoBase, 'importe') },
  { name: 'MONEY (base de un tributo)', spec: MONEY, field: 'tributos[].baseImp', schema: accepts(TributoSchema, tributoBase, 'baseImp') },
  { name: 'MONEY_POSITIVE (movimiento de caja)', spec: MONEY_POSITIVE, field: 'amount', schema: accepts(CreateCashMovementSchema, { accountId: UUID, date: '2026-01-01', direction: 'Out', category: 'Gasto' }, 'amount'), unbounded: true },
  { name: 'MONEY (renglón manual de la liquidación)', spec: MONEY, field: 'amount', schema: accepts(CreateLiquidacionLineItemSchema, { type: 'Extra', description: 'x' }, 'amount') },
  { name: 'MONEY_POSITIVE (cobro de una liquidación)', spec: MONEY_POSITIVE, field: 'amount', schema: accepts(CreatePaymentSchema, { method: 'Efectivo' }, 'amount') },
  { name: 'MONEY_POSITIVE (compensación)', spec: MONEY_POSITIVE, field: 'amount', schema: accepts(CreateCompensationSchema, { paymentId: UUID, fromLessorId: UUID, toLessorId: UUID }, 'amount'), unbounded: true },
  { name: 'CHARGE_AMOUNT (cargo del centro de carga)', spec: CHARGE_AMOUNT, field: 'amount', schema: accepts(CreatePendingChargeSchema, chargeBase, 'amount'), nonZero: true, unbounded: true },
  { name: 'CHARGE_AMOUNT (diferencia de alquiler en cargo)', spec: CHARGE_AMOUNT, field: 'amount', schema: accepts(ChargeRentDifferenceSchema, { contractId: UUID, period: '2026-01', reason: 'motivo' }, 'amount'), nonZero: true, unbounded: true },
  { name: 'MONEY_POSITIVE (pago al proveedor de una reparación)', spec: MONEY_POSITIVE, field: 'amount', schema: accepts(RegisterProviderPaymentSchema, { accountId: UUID }, 'amount'), unbounded: true },
  { name: 'MONEY_POSITIVE (alquiler de una renovación)', spec: MONEY_POSITIVE, field: 'rent', schema: accepts(RenewContractSchema, { start: '2026-01-01', end: '2027-01-01' }, 'rent'), unbounded: true },
  { name: 'MONEY_POSITIVE (honorario de una renovación)', spec: MONEY_POSITIVE, field: 'fee.amount', schema: accepts(RenewContractSchema, { start: '2026-01-01', end: '2027-01-01', rent: '1' }, 'fee', (value) => ({ amount: value, currency: 'ARS' })), unbounded: true },
  { name: 'PERCENT (comisión)', spec: PERCENT, field: 'percentage', schema: accepts(CreateCommissionSchema, { type: 'FixedPercent' }, 'percentage') },
  { name: 'PERCENT (honorario de reparación)', spec: PERCENT, field: 'repairMgmtFeePct', schema: accepts(CreateCommissionSchema, { type: 'FixedPercent', percentage: '5' }, 'repairMgmtFeePct') },
  { name: 'PERCENT (alícuota de un tributo)', spec: PERCENT, field: 'tributos[].alic', schema: accepts(TributoSchema, tributoBase, 'alic'), unbounded: true },
  { name: 'PERCENT_4 (parte de un coorretaje)', spec: PERCENT_4, field: 'shares[].pct', schema: accepts(FeeShareInputSchema, { counterparty: 'Otra' }, 'pct') },
  {
    name: 'PERCENT_4 (locador)',
    spec: { ...PERCENT_4, positive: true },
    field: 'lessors[].payoutPct',
    schema: (value) => {
      const result = ReplaceContractLessorsSchema.safeParse({ lessors: [{ personId: UUID, payoutPct: value }] });
      return result.success || !result.error.issues.some((issue) => issue.path.includes('payoutPct'));
    },
  },
  { name: 'PERCENT_OPEN (ajuste del contrato)', spec: PERCENT_OPEN, field: 'customAdjustmentPct', schema: accepts(CreateContractSchema, contractBase, 'customAdjustmentPct'), unbounded: true },
  { name: 'RATE (conversión de caja)', spec: RATE, field: 'rate', schema: accepts(CreateConversionSchema, { fromAccountId: UUID, toAccountId: UUID, date: '2026-01-01', amount: '1' }, 'rate'), unbounded: true },
  { name: 'EXCHANGE_RATE (factura)', spec: EXCHANGE_RATE_SPEC, field: 'monCotiz', schema: accepts(EmitInvoiceDtoSchema, {}, 'monCotiz') },
  { name: 'INVOICE_QUANTITY', spec: INVOICE_QUANTITY, field: 'renglones[].cantidad', schema: accepts(RenglonSchema, renglonBase, 'cantidad') },
  { name: 'INVOICE_UNIT_PRICE', spec: INVOICE_UNIT_PRICE, field: 'renglones[].precioUnitario', schema: accepts(RenglonSchema, renglonBase, 'precioUnitario') },
  { name: 'INDEX_VALUE', spec: INDEX_VALUE, field: 'value', schema: accepts(CreateIndexDataSchema, { indexType: 'IPC', period: '2026-01-01' }, 'value'), unbounded: true },
  { name: 'RULE_PERCENT (tasa diaria de punitorios)', spec: RULE_PERCENT, field: 'value', schema: accepts(PenaltyConfigSchema, penaltyBase, 'value'), unbounded: true },
  { name: 'MULTIPLIER (tope de punitorios)', spec: MULTIPLIER, field: 'maxMultiplier', schema: accepts(PenaltyConfigSchema, penaltyBase, 'maxMultiplier'), unbounded: true },
  { name: 'FEES_COUNT (pauta de adelanto)', spec: FEES_COUNT, field: 'upfrontThresholdFees', schema: accepts(operationalDefaultsFormSchema, defaultsBase, 'upfrontThresholdFees'), unbounded: true },
];

/** Valores en el borde: del máximo de enteros y decimales del perfil, y uno más de cada. */
function edgeValues(spec: AmountSpec): string[] {
  const int = spec.maxIntegerDigits ?? 13;
  const dec = spec.maxDecimals ?? 6;
  const ints = ['0', '1', '9'.repeat(int), '9'.repeat(int + 1), '1'.repeat(int)];
  const fracs = ['', ...(dec > 0 ? ['5', '9'.repeat(dec)] : []), '9'.repeat(dec + 1)];
  const values = ints.flatMap((i) => fracs.map((f) => (f ? `${i}.${f}` : i)));
  if (spec.max !== undefined) values.push(spec.max, `${spec.max}.${'0'.repeat(Math.max(dec, 1))}`, `${spec.max}.${'0'.repeat(Math.max(dec - 1, 0))}1`, '101', '100.5');
  return values;
}

const isZero = (value: string) => /^0+(\.0*)?$/.test(value);

describe('CP-3033 los perfiles de los formularios coinciden con el esquema de la API', () => {
  it.each(PROFILES)('$name → $field: lo que acepta el perfil lo acepta el esquema (y al revés, donde la API tiene tope)', ({ spec, schema, unbounded, nonZero }) => {
    const disagreements: string[] = [];
    for (const value of edgeValues(spec)) {
      // «en»: el punto es el decimal y no hay separador de miles que confundir; el grupo ambiguo no entra en juego.
      const result = readAmountResult(value, 'en', { ...spec, strictGroup: false });
      const profileAccepts = result.ok === true && !(spec.positive && isZero(value)) && !(nonZero && isZero(value));
      const schemaAccepts = schema(value);
      if (profileAccepts && !schemaAccepts) disagreements.push(`${value}: el perfil acepta y la API rechaza`);
      if (!profileAccepts && schemaAccepts && !unbounded && !(spec.positive && isZero(value)) && !(nonZero && isZero(value))) {
        disagreements.push(`${value}: la API acepta y el perfil rechaza`);
      }
    }
    expect(disagreements).toEqual([]);
  });

  it('QUANTITY_3 (consumo): la API sigue pidiendo 3 decimales', () => {
    // El esquema de boletas no exporta una expresión: se comprueba que su definición siga siendo la de 3 decimales.
    expect(readFileSync(join(SHARED, 'schemas/service.schema.ts'), 'utf8')).toContain('consumption: decimal(3)');
    expect(readAmountResultOk('1.123', QUANTITY_3)).toBe(true);
    expect(readAmountResultOk('1.1234', QUANTITY_3)).toBe(false);
  });

  it('el valor guardado con más decimales que el perfil no se muestra en un formato que no se pueda volver a enviar', () => {
    expect(readAmountResultOk('0.035', { ...PERCENT, strictGroup: false })).toBe(false);
    expect(readAmountResultOk('0.035', PERCENT_4)).toBe(true);
  });
});

function readAmountResultOk(value: string, spec: AmountSpec): boolean {
  return readAmountResult(value, 'en', spec).ok === true;
}
