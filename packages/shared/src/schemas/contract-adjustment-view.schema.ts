import { z } from 'zod';
import { AdjustmentType, Currency, IndexType, ScheduleStatus } from '../enums';

/**
 * Forma con que la API devuelve los ajustes y el cronograma de un contrato
 * (`GET /contracts/:id`, `GET /contracts/:id/adjustments`, `POST .../calculate`).
 * La web y las pruebas leen estos tipos en lugar de repetir los nombres de
 * los campos, para que un cambio de la API no deje pantallas leyendo vacío.
 */

/** Valor de un índice que entró en el cálculo de un ajuste. */
export const UsedIndexValueViewSchema = z.object({
  indexType: z.nativeEnum(IndexType),
  /** `YYYY-MM` en las series mensuales, `YYYY-MM-DD` en las diarias. */
  period: z.string(),
  value: z.string(),
  isEstimate: z.boolean(),
});

/** Detalle guardado con cada cálculo: de dónde sale el porcentaje. */
export const AdjustmentIndexValuesViewSchema = z
  .object({
    lagMonths: z.number().optional(),
    base: z.string().optional(),
    window: z.object({ from: z.string(), until: z.string() }).optional(),
    observations: z.array(UsedIndexValueViewSchema).default([]),
    estimated: z.array(z.object({ indexType: z.nativeEnum(IndexType), period: z.string() })).default([]),
  })
  .passthrough();

export const ContractAdjustmentViewSchema = z.object({
  id: z.string(),
  contractId: z.string(),
  periodNumber: z.number().int(),
  /** Fecha del ajuste según el cronograma. */
  adjustmentDate: z.string(),
  previousAmount: z.string(),
  newAmount: z.string(),
  /** Variación del cálculo, en porcentaje. */
  percentage: z.string(),
  currency: z.nativeEnum(Currency),
  indexType: z.nativeEnum(AdjustmentType).nullable(),
  indexValues: AdjustmentIndexValuesViewSchema.nullable().optional(),
  notes: z.string().nullable(),
  calculatedAt: z.string(),
  /** Nulo mientras el ajuste está calculado y sin aplicar. */
  appliedAt: z.string().nullable(),
  isProvisional: z.boolean(),
});

export const AdjustmentScheduleViewSchema = z.object({
  id: z.string(),
  contractId: z.string(),
  periodNumber: z.number().int(),
  nextAdjustmentDate: z.string(),
  status: z.nativeEnum(ScheduleStatus),
});

export type UsedIndexValueView = z.infer<typeof UsedIndexValueViewSchema>;
export type AdjustmentIndexValuesView = z.infer<typeof AdjustmentIndexValuesViewSchema>;
export type ContractAdjustmentView = z.infer<typeof ContractAdjustmentViewSchema>;
export type AdjustmentScheduleView = z.infer<typeof AdjustmentScheduleViewSchema>;

/** Estado de un ajuste: aplicado si tiene fecha de aplicación; si no, calculado. */
export function adjustmentStatusOf(
  adjustment: Pick<ContractAdjustmentView, 'appliedAt'>,
): 'Applied' | 'Calculated' {
  return adjustment.appliedAt ? 'Applied' : 'Calculated';
}
