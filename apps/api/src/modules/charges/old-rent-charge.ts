import { PendingChargeKind } from '@realfy/shared';

/** El mes que dice la descripción de un cargo tardío del mecanismo anterior («… no incluida en la liquidación de AAAA-MM»). */
export const OLD_LATE_CHARGE_MONTH = /no incluida en la liquidaci[oó]n de (\d{4}-(?:0[1-9]|1[0-2]))\b/;

/**
 * Un cargo del mecanismo anterior al alquiler conforme al contrato: un ajuste retroactivo que creó el
 * sistema (origen `ContractAdjustment`) sin su mes. La revisión de los meses anteriores al cambio lo
 * atribuye al mes que dice su descripción («probablemente ya cobrado») o lo muestra como «podría ser
 * de este mes».
 */
export function isOldRentCharge(c: { kind: string; sourceType: string | null; forPeriod: Date | null; contractId: string | null }): boolean {
  return c.kind === PendingChargeKind.AjusteRetroactivo && c.sourceType === 'ContractAdjustment' && !c.forPeriod && !!c.contractId;
}

/** `YYYY-MM` de una fecha en UTC (los períodos se guardan como el día 1 a medianoche UTC). */
export const monthKey = (d: Date) => new Date(d).toISOString().slice(0, 7);
