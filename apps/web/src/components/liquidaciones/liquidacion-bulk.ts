import { LiquidacionStatus } from '@realfy/shared';

export type BulkAction = 'approve' | 'send';

/**
 * Estados desde los que cada acción en lote se puede aplicar. Aprobar toma borradores y
 * liquidaciones en revisión (la API pasa el borrador por revisión y lo aprueba: los dos pasos que
 * admite la máquina de estados); enviar, solo las aprobadas. El resto de la selección se omite.
 */
export const BULK_SOURCE_STATUSES: Record<BulkAction, readonly LiquidacionStatus[]> = {
  approve: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision],
  send: [LiquidacionStatus.Aprobada],
};

/** Respuesta de `POST /liquidaciones/bulk-approve` y `bulk-send`. */
export interface BulkResult {
  processed: number;
  failed: number;
  total: number;
  failures?: { id: string; error: string; message: string }[];
}

/** El resumen de una generación (lo que lee la pantalla). */
export interface GenerationSummary {
  created: number;
  skipped: number;
  outOfRange?: number;
  notBilled?: number;
  failed?: number;
  adjustmentPending?: number;
  withWarnings?: number;
  failures?: { contractId: string; property: string | null; reason: string }[];
  adjustments?: { pending?: { contractId?: string }[] };
  /** Meses aprobados antes del cambio que los ajustes de la generación dejaron para revisar a mano. */
  legacyToReview?: { count: number; contracts: { contractId: string; periods: string[] }[] };
}

/** Años que ofrecen el filtro del libro y el diálogo de generar: dos para atrás y el próximo. */
export function ledgerYears(now: Date = new Date()): number[] {
  const year = now.getFullYear();
  return Array.from({ length: 4 }, (_, i) => year - 2 + i);
}

/** La tarea de generación en segundo plano: lo que devuelven `POST /liquidaciones/generate` (202) y `GET /liquidaciones/generate/:jobId`. */
export interface GenerationJob {
  jobId: string;
  status: 'Pendiente' | 'EnCurso' | 'Terminada' | 'Fallida';
  total: number | null;
  processed: number;
  /** 0 a 100; `null` mientras no se sabe cuántos contratos son. */
  progress: number | null;
  result: GenerationSummary | null;
  error: string | null;
  /** Solo en la respuesta del pedido: ya había una generación de ese mes en marcha. */
  alreadyRunning?: boolean;
}
