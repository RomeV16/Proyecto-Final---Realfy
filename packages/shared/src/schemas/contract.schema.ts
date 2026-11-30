import { z } from 'zod';
import { todayInAR } from '../date-utils';
import { externalRefSchema } from './person.schema';
import { multiEnum } from './multi-value';
import { CreateContractLessorSchema } from './party.schema';
import { LiquidationConventionsSchema } from './contract-rules.schema';
import {
  ContractStatus,
  ContractType,
  AdjustmentType,
  AdjustmentPeriod,
  GuaranteeType,
  GuaranteeStatus,
  IndexType,
  Currency,
  PersonRole,
} from '../enums';

// ─── Helpers ────────────────────────────────────────────

const decimalString = z.union([z.string(), z.number().transform(String)]).pipe(
  z.string().regex(/^\d+(\.\d{1,2})?$/, 'Must be a valid decimal with up to 2 decimal places')
);

const decimalStringOptional = decimalString.optional();

const positiveDecimalString = decimalString.refine((value) => Number(value) > 0, {
  message: 'Must be greater than zero',
});

const dateString = z.string().datetime({ offset: true }).or(z.coerce.date());

// ─── Contract Person (nested) ───────────────────────────

export const ContractPersonSchema = z.object({
  personId: z.string().uuid(),
  role: z.nativeEnum(PersonRole),
});

// ─── Contract Guarantee (nested) ────────────────────────

export const CreateGuaranteeSchema = z.object({
  type: z.nativeEnum(GuaranteeType),
  status: z.nativeEnum(GuaranteeStatus).optional().default(GuaranteeStatus.Vigente),
  description: z.string().max(1000).optional(),
  amount: decimalStringOptional,
  currency: z.nativeEnum(Currency).optional(),
  issuer: z.string().max(200).optional(),
  policyNumber: z.string().max(100).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
}).refine(
  (g) => !g.startDate || !g.endDate || new Date(g.endDate).getTime() >= new Date(g.startDate).getTime(),
  { message: 'endDate must not be before startDate', path: ['endDate'] },
);

/** Campos de una garantía que se corrigen después del alta; `null` vacía el dato. */
export const UpdateGuaranteeSchema = z.object({
  type: z.nativeEnum(GuaranteeType).optional(),
  status: z.nativeEnum(GuaranteeStatus).optional(),
  description: z.string().max(1000).nullable().optional(),
  amount: decimalString.nullable().optional(),
  currency: z.nativeEnum(Currency).nullable().optional(),
  issuer: z.string().max(200).nullable().optional(),
  policyNumber: z.string().max(100).nullable().optional(),
  startDate: dateString.nullable().optional(),
  endDate: dateString.nullable().optional(),
});

/** Parte que se suma a un contrato ya creado: los locadores tienen su propia ruta. */
export const AddContractPersonSchema = z.object({
  personId: z.string().uuid(),
  role: z.enum([PersonRole.Inquilino, PersonRole.Garante]),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');

/**
 * Decidir el final del contrato anterior de la propiedad en el mismo paso en que se crea o activa el siguiente (lo
 * decide quien puede registrar una entrega):
 * - `deliveredOn`, para un vencido «sin decisión»: registra su entrega con el código de «Registrar entrega»;
 * - `endsOn`, para un activo sin fin real: fija su fin real (deja de facturarse y de ocupar desde el día siguiente).
 * La fecha es anterior al inicio del nuevo. Va una de las dos, la que corresponde al anterior.
 */
export const ClosePreviousSchema = z
  .object({
    contractId: z.string().uuid(),
    deliveredOn: isoDay.optional(),
    endsOn: isoDay.optional(),
  })
  .strict()
  .refine((v) => (v.deliveredOn === undefined) !== (v.endsOn === undefined), { message: 'Send deliveredOn or endsOn, not both', path: ['endsOn'] });
export type ClosePreviousInput = z.infer<typeof ClosePreviousSchema>;

// ─── Create Contract ────────────────────────────────────

export const CreateContractSchema = z
  .object({
    propertyId: z.string().uuid(),
    contractType: z.nativeEnum(ContractType),
    status: z.nativeEnum(ContractStatus).optional().default(ContractStatus.Borrador),
    startDate: dateString,
    endDate: dateString,
    rentAmount: positiveDecimalString,
    rentCurrency: z.nativeEnum(Currency).optional().default(Currency.ARS),
    depositAmount: decimalStringOptional,
    depositCurrency: z.nativeEnum(Currency).optional(),
    adjustmentType: z.nativeEnum(AdjustmentType),
    adjustmentPeriod: z.nativeEnum(AdjustmentPeriod),
    customAdjustmentPct: decimalStringOptional,
    notes: z.string().max(2000).optional(),
    externalRef: externalRefSchema.optional().nullable(),
    /** Convenciones de liquidación de este contrato; lo omitido toma el valor por defecto de la inmobiliaria. */
    liquidationRules: LiquidationConventionsSchema.optional(),
    persons: z.array(ContractPersonSchema).optional().default([]),
    /** Locadores con su porcentaje de cobro. Si se omite, los `persons` con rol Propietario se reparten el 100 % en partes iguales. */
    lessors: z.array(CreateContractLessorSchema).optional().default([]),
    guarantees: z.array(CreateGuaranteeSchema).optional().default([]),
  })
  .refine((data) => data.persons.length + data.lessors.length > 0, {
    message: 'At least one person is required',
    path: ['persons'],
  })
  .refine((data) => new Date(data.endDate).getTime() > new Date(data.startDate).getTime(), {
    message: 'endDate must be after startDate',
    path: ['endDate'],
  })
  .refine(
    (data) => {
      if (data.adjustmentType === AdjustmentType.Custom && !data.customAdjustmentPct) {
        return false;
      }
      return true;
    },
    {
      message: 'customAdjustmentPct is required when adjustmentType is Custom',
      path: ['customAdjustmentPct'],
    },
  )
  .refine(
    (data) => {
      if (data.adjustmentType === AdjustmentType.FixedPercent && !data.customAdjustmentPct) {
        return false;
      }
      return true;
    },
    {
      message: 'customAdjustmentPct is required when adjustmentType is FixedPercent',
      path: ['customAdjustmentPct'],
    },
  );

// ─── Update Contract ────────────────────────────────────

export const UpdateContractSchema = z.object({
  status: z.nativeEnum(ContractStatus).optional(),
  /**
   * Propiedad, tipo, inicio, alquiler y moneda solo se corrigen en Borrador:
   * una vez activo, cambiarlos movería las liquidaciones ya emitidas.
   */
  propertyId: z.string().uuid().optional(),
  contractType: z.nativeEnum(ContractType).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  /** Fin real o prórroga de palabra; null la quita. */
  actualEndDate: dateString.optional().nullable(),
  rentAmount: positiveDecimalString.optional(),
  rentCurrency: z.nativeEnum(Currency).optional(),
  // El depósito ya no se edita acá: se carga y cambia en `PUT /contracts/:id/deposit`.
  adjustmentType: z.nativeEnum(AdjustmentType).optional(),
  adjustmentPeriod: z.nativeEnum(AdjustmentPeriod).optional(),
  customAdjustmentPct: decimalStringOptional,
  notes: z.string().max(2000).optional(),
  externalRef: externalRefSchema.optional().nullable(),
  liquidationRules: LiquidationConventionsSchema.optional(),
});

// ─── Contract Filters ───────────────────────────────────

export const ContractFilterSchema = z.object({
  /** Estado y tipo de ajuste admiten varias opciones (repetido o separado por comas). */
  status: multiEnum(ContractStatus),
  propertyId: z.string().uuid().optional(),
  personId: z.string().uuid().optional(),
  externalRef: externalRefSchema.optional(),
  adjustmentType: multiEnum(AdjustmentType),
  /** Texto libre: inquilino, locador, garante o dirección de la propiedad. */
  search: z.string().trim().max(300).optional(),
  startDateFrom: dateString.optional(),
  startDateTo: dateString.optional(),
  endDateFrom: dateString.optional(),
  endDateTo: dateString.optional(),
  guaranteeExpiringWithinDays: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  sortBy: z.enum(['createdAt', 'startDate', 'endDate']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

// ─── Index Data ─────────────────────────────────────────

export const CreateIndexDataSchema = z
  .object({
    indexType: z.nativeEnum(IndexType),
    period: dateString,
    value: z.union([z.string(), z.number().transform(String)]).pipe(
      z.string().regex(/^-?\d+(\.\d{1,6})?$/, 'Must be a valid decimal with up to 6 decimal places')
    ),
    source: z.string().max(200).optional(),
    /** Valor estimado (por ejemplo REM): el oficial lo reemplaza cuando llegue. */
    isEstimate: z.boolean().optional().default(false),
    estimateSource: z.string().max(100).optional(),
  })
  .refine((v) => v.isEstimate || v.estimateSource === undefined, {
    message: 'estimateSource only applies to estimated values',
    path: ['estimateSource'],
  });

/** Máximo de días que una carga del histórico puede pedir de una vez (diez años). */
const BACKFILL_MAX_DAYS = 3660;

const calendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a date as YYYY-MM-DD')
  .refine((v) => {
    const t = Date.parse(`${v}T00:00:00.000Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
  }, 'Must be a real calendar date');

/**
 * Carga del histórico de una serie diaria de sistema (ICL, UVA) por rango de
 * fechas: inclusive en los dos extremos, de hasta diez años y sin fechas futuras.
 */
export const BackfillIndexDataSchema = z
  .object({
    indexType: z.enum([IndexType.ICL, IndexType.UVA]),
    from: calendarDay,
    to: calendarDay,
  })
  .refine((v) => v.from <= v.to, { message: 'from must not be after to', path: ['from'] })
  .refine(
    (v) => (Date.parse(`${v.to}T00:00:00.000Z`) - Date.parse(`${v.from}T00:00:00.000Z`)) / 86_400_000 < BACKFILL_MAX_DAYS,
    { message: `The range must not exceed ${BACKFILL_MAX_DAYS} days`, path: ['to'] },
  )
  .refine((v) => v.to <= todayInAR().toISOString().slice(0, 10), {
    message: 'to must not be in the future',
    path: ['to'],
  });

export const IndexDataFilterSchema = z.object({
  indexType: z.nativeEnum(IndexType).optional(),
  periodFrom: dateString.optional(),
  periodTo: dateString.optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
});
