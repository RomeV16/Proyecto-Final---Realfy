import { OwnerLedgerEntryType } from '@realfy/shared';

/** A quién va un documento del estado de cuenta: el personal ve el texto completo; el titular, uno sin datos ajenos. */
export type StatementAudience = 'staff' | 'owner';

export const OWNER_COMPENSATION_TEXT = 'Compensación entre titulares';

/**
 * Texto de un asiento para el titular. La compensación nombra al otro cotitular, y los pagos al locador llevan el
 * nombre de la cuenta de la inmobiliaria y la nota libre del personal: nada de eso sale hacia el titular.
 */
export function ownerFacingDescription(type: string, description: string): string {
  if (type === OwnerLedgerEntryType.Compensacion) return OWNER_COMPENSATION_TEXT;
  if (type === OwnerLedgerEntryType.Transferencia) return 'Transferencia';
  if (type === OwnerLedgerEntryType.EntregaEfectivo) return 'Entrega de efectivo';
  return description;
}
