import { z } from 'zod';
import { multiEnum } from './multi-value';
import {
  LiquidacionStatus,
  PaymentMethod,
  LineItemType,
  LineBeneficiary,
  Currency,
  PaymentReceiver,
} from '../enums';

// ─── Helpers ────────────────────────────────────────────

/** Importe no negativo con hasta 13 enteros y 2 decimales (lo que entra en `Decimal(15, 2)`). */
const decimalString = z.union([z.string(), z.number().transform(String)]).pipe(
  z.string().regex(/^\d{1,13}(\.\d{1,2})?$/, 'Must be a valid decimal with up to 13 digits and 2 decimal places')
);

/** Importe de un cobro: como `decimalString`, pero mayor que cero (un cobro de $0 no existe). */
const paymentAmount = decimalString.refine((v) => /[1-9]/.test(v), 'A payment amount must be greater than zero');

const dateString = z.string().datetime({ offset: true }).or(z.coerce.date());

// ─── Generate Liquidaciones (batch) ─────────────────────

export const GenerateLiquidacionesSchema = z.object({
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2020).max(2100),
});

// ─── Line Item Schemas ──────────────────────────────────

export const CreateLiquidacionLineItemSchema = z.object({
  type: z.nativeEnum(LineItemType),
  description: z.string().min(1).max(500),
  amount: decimalString,
  currency: z.nativeEnum(Currency).optional(),
  /** Si no se indica, rige el valor por defecto del tipo (`defaultCommissionable`). */
  commissionable: z.boolean().optional(),
  /** Si no se indica, rige el destino por defecto del tipo (`defaultBeneficiary`). */
  beneficiary: z.nativeEnum(LineBeneficiary).optional(),
});

export const UpdateLiquidacionLineItemSchema = CreateLiquidacionLineItemSchema.partial();

// ─── Transition Schema ──────────────────────────────────

export const TransitionLiquidacionSchema = z.object({
  status: z.nativeEnum(LiquidacionStatus),
});

// ─── Confirmación de los importes del alquiler ──────────

/**
 * Confirmar los renglones de alquiler y bonificación de un borrador que no coinciden con lo que
 * corresponde por contrato: el motivo es obligatorio y `fingerprint` es la huella del estado que
 * la persona vio (la del detalle); si el borrador cambió desde entonces, no se confirma.
 */
export const ConfirmRentLinesSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, 'Must be the fingerprint shown in the settlement detail'),
  /**
   * Solo con un ajuste provisorio ya corregido: cobrar en la próxima liquidación la diferencia entre
   * el importe confirmado y el definitivo. Sin marcarla, el importe confirmado es la decisión sobre
   * ese mes y no deja diferencia.
   */
  collectDifference: z.boolean().optional().default(false),
});

/** Mantenimiento de los borradores: por defecto una prueba que solo informa lo que cambiaría. */
export const RecalculateDraftsSchema = z.object({
  dryRun: z.boolean().optional().default(true),
});

/**
 * Una decisión sobre la diferencia de un mes cubierto por la corrección de un ajuste provisorio,
 * con su motivo: darla por saldada (un mes sin liquidación emitida en el sistema, por ejemplo,
 * anterior a la carga del contrato, o una diferencia que no se va a cobrar), deshacer ese saldo o
 * convertirla en un cargo al inquilino cuando no hay una próxima liquidación.
 */
export const SettleRentDifferenceSchema = z.object({
  contractId: z.string().uuid(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Must be YYYY-MM'),
  reason: z.string().trim().min(3).max(500),
});

/** Saldar en 0, de a varios y con un motivo común, meses a revisar que lo anterior ya cubrió. */
export const SettleCoveredRentDifferencesSchema = z.object({
  contractId: z.string().uuid(),
  periods: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Must be YYYY-MM')).min(1).max(120),
  reason: z.string().trim().min(3).max(500),
});

/** `contractId` de la lista de meses a revisar a mano: obligatorio. */
export const RentDifferenceReviewQuerySchema = z.object({ contractId: z.string().uuid() });

/**
 * Convertir en un cargo al inquilino la diferencia de un mes: el de la cuenta (su importe lo calcula
 * la cuenta) o uno anterior al cambio que está para revisar a mano (el importe lo decide la persona;
 * la sugerencia es solo una sugerencia).
 */
export const ChargeRentDifferenceSchema = SettleRentDifferenceSchema.extend({
  amount: z
    .union([z.string(), z.number().transform(String)])
    .pipe(z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'Must be a decimal with up to 2 places'))
    .refine((v) => Number(v) !== 0, 'Amount must not be zero')
    .optional(),
});

// ─── Payment Schema ─────────────────────────────────────

export const CreatePaymentSchema = z
  .object({
    amount: paymentAmount,
    method: z
      .nativeEnum(PaymentMethod)
      .refine((m) => m !== PaymentMethod.AplicacionDeposito, 'The deposit application is made by the move-out settlement'),
    reference: z.string().max(200).optional(),
    notes: z.string().max(1000).optional(),
    paidAt: dateString,
    /**
     * Cobrar junto con los punitorios devengados a la fecha del pago: se agregan
     * a la liquidación como un renglón Multa y el pago tiene que cubrir el total.
     */
    settlePenalties: z.boolean().optional(),
    /** Quién recibió el dinero; sin valor, según el flujo de pago del contrato. */
    receivedBy: z.nativeEnum(PaymentReceiver).optional(),
    /** Cuenta de la inmobiliaria donde entró; sin valor, la caja (efectivo) o el banco de la moneda. */
    accountId: z.string().uuid().optional().nullable(),
    /** La parte de los locadores queda en custodia de la inmobiliaria hasta entregarla. */
    inCustody: z.boolean().optional(),
    /** Persona del personal que recibió el dinero en la oficina; por defecto, quien registra. */
    receivedByUserId: z.string().uuid().optional(),
    /** Referencia del sistema anterior o del banco; única por inmobiliaria. */
    externalRef: z.string().trim().min(1).max(100).optional(),
    /**
     * Clave de idempotencia que arma el formulario una vez por cobro: un reintento con la
     * misma clave (por ejemplo, tras una respuesta perdida) devuelve el cobro ya registrado.
     */
    clientRequestId: z.string().uuid().optional(),
  })
  .refine((v) => v.receivedBy !== PaymentReceiver.Locador || (!v.accountId && !v.inCustody), {
    message: 'A payment received by the lessor has no agency account nor custody',
    path: ['receivedBy'],
  });

// ─── Anulación de un cobro ──────────────────────────────

/** Anular un cobro: queda visible y deja de contar; el motivo es obligatorio. */
export const VoidPaymentSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    /**
     * Confirmación de que el locador queda debiendo la parte de este cobro que ya se le entregó
     * (estado de cuenta pagado o custodia entregada). Sin ella, esa anulación responde 409.
     */
    acknowledgeLessorDebt: z.boolean().optional(),
  })
  .strict();

// ─── Filter Schema ──────────────────────────────────────

/**
 * `GET /payments`: el extracto de un mes (`YYYY-MM`, por fecha de cobro). La página y el tamaño
 * se leen aparte: un valor que no es número vuelve al valor por defecto en lugar de fallar.
 */
export const PaymentFilterSchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM')
      .optional(),
    /** Lista también los cobros anulados, marcados; los totales nunca los cuentan. */
    includeVoided: z
      .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
      .optional(),
  })
  .passthrough();

export const LiquidacionFilterSchema = z.object({
  /** Uno o varios estados (repetido o separado por comas). */
  status: multiEnum(LiquidacionStatus),
  contractId: z.string().uuid().optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
});
