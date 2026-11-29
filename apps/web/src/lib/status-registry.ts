import {
  BillDocumentStatus,
  CollectionStage,
  ConsentStatus,
  ContractStatus,
  ConversationStatus,
  ExpirationLight,
  FeeInstallmentStatus,
  FeeStatus,
  PendingChargeStatus,
  SalesDepositStatus,
  SalesOperationStatus,
  ImportBatchStatus,
  ImportRowAction,
  LeadStatus,
  LessorInvoiceStatus,
  ListingStatus,
  LiquidacionStatus,
  MessageStatus,
  OwnerStatementStatus,
  RendicionStatus,
  TicketStatus,
  USER_STATUSES,
  VisitStatus,
} from '@realfy/shared';
import type { BadgeVariant } from '@/components/ui/badge';

/**
 * Registro único de estados: para cada entidad, el tono de la chapa y la clave
 * i18n de su etiqueta. Las pantallas no definen mapas propios; si aparece un
 * estado nuevo en un enum, se agrega acá (y su etiqueta en es.json y en.json).
 *
 * Criterio de tonos (los mismos en el listado, el detalle y la chapa):
 * - neutral: sin acción pendiente o fuera de juego (Borrador, Archivado, Anulada, Cerrado).
 * - info: en revisión o en curso (Revision, Asignado, Aprobada de una rendición).
 * - brand: avanzó un paso y espera al siguiente (Aprobada de una liquidación, proveedor en camino).
 * - warning: hay algo pendiente o a vigilar (Pendiente, Vencido, Enviada de una rendición).
 * - success: terminó bien (Pagada, Activo, Resuelto, Depositada).
 * - danger: terminó mal o requiere atención urgente (Vencida, Rescindido, Cancelado, Perdido).
 *
 * En liquidaciones `Aprobada` es brand (no success: el éxito es `Pagada`) y
 * `Enviada` es info; es el tono que ya mostraba el listado, y la chapa del
 * detalle se alinea con él.
 */
export type StatusDomain =
  | 'liquidacion'
  | 'rendicion'
  | 'contrato'
  | 'ticket'
  | 'lead'
  | 'visita'
  | 'usuario'
  | 'ajuste'
  | 'importacion'
  | 'importFila'
  | 'cargo'
  | 'estadoCuenta'
  | 'vencimiento'
  | 'venta'
  | 'sena'
  | 'honorario'
  | 'cuotaHonorario'
  | 'facturaLocador'
  | 'mensaje'
  | 'consentimiento'
  | 'aviso'
  | 'cobranza'
  | 'consulta'
  | 'boletaRecibida';

export interface StatusEntry {
  tone: BadgeVariant;
  /** Clave i18n absoluta de la etiqueta. */
  labelKey: string;
  /** Tachado: el registro quedó sin efecto. */
  strike?: boolean;
}

function entries(
  prefix: string,
  tones: Record<string, BadgeVariant>,
  strike: string[] = [],
): Record<string, StatusEntry> {
  return Object.fromEntries(
    Object.entries(tones).map(([status, tone]) => [
      status,
      { tone, labelKey: `${prefix}.${status}`, ...(strike.includes(status) ? { strike: true } : {}) },
    ]),
  );
}

export const STATUS_REGISTRY: Record<StatusDomain, Record<string, StatusEntry>> = {
  liquidacion: entries(
    'liquidaciones.statuses',
    {
      [LiquidacionStatus.Borrador]: 'neutral',
      [LiquidacionStatus.Revision]: 'info',
      [LiquidacionStatus.Aprobada]: 'brand',
      [LiquidacionStatus.Pendiente]: 'warning',
      [LiquidacionStatus.Enviada]: 'info',
      [LiquidacionStatus.Pagada]: 'success',
      [LiquidacionStatus.Vencida]: 'danger',
      [LiquidacionStatus.Anulada]: 'neutral',
    },
    [LiquidacionStatus.Anulada],
  ),
  cargo: entries(
    'charges.statuses',
    {
      [PendingChargeStatus.Pendiente]: 'warning',
      [PendingChargeStatus.Imputado]: 'success',
      [PendingChargeStatus.CobradoAnticipado]: 'info',
      [PendingChargeStatus.Anulado]: 'neutral',
    },
    [PendingChargeStatus.Anulado],
  ),
  estadoCuenta: entries(
    'ownerAccounts.statuses',
    {
      [OwnerStatementStatus.Borrador]: 'neutral',
      [OwnerStatementStatus.Emitido]: 'info',
      [OwnerStatementStatus.Enviado]: 'success',
      [OwnerStatementStatus.Anulado]: 'danger',
    },
    [OwnerStatementStatus.Anulado],
  ),
  venta: entries(
    'sales.statuses',
    {
      [SalesOperationStatus.Captacion]: 'neutral',
      [SalesOperationStatus.Publicada]: 'info',
      [SalesOperationStatus.Reservada]: 'warning',
      [SalesOperationStatus.SenaRecibida]: 'brand',
      [SalesOperationStatus.Boleto]: 'brand',
      [SalesOperationStatus.Escriturada]: 'success',
      [SalesOperationStatus.Cancelada]: 'neutral',
    },
    [SalesOperationStatus.Cancelada],
  ),
  sena: entries('sales.deposits.statuses', {
    [SalesDepositStatus.Pendiente]: 'warning',
    [SalesDepositStatus.Recibida]: 'info',
    [SalesDepositStatus.Devuelta]: 'neutral',
    [SalesDepositStatus.Retenida]: 'danger',
    [SalesDepositStatus.Vencida]: 'danger',
    [SalesDepositStatus.Aplicada]: 'success',
  }),
  honorario: entries(
    'fees.statuses',
    {
      [FeeStatus.Pendiente]: 'warning',
      [FeeStatus.Parcial]: 'info',
      [FeeStatus.Pagado]: 'success',
      [FeeStatus.SinCargo]: 'neutral',
      [FeeStatus.Anulado]: 'neutral',
    },
    [FeeStatus.Anulado],
  ),
  cuotaHonorario: entries(
    'fees.installmentStatuses',
    {
      [FeeInstallmentStatus.Pendiente]: 'warning',
      [FeeInstallmentStatus.Pagada]: 'success',
      [FeeInstallmentStatus.Anulada]: 'neutral',
    },
    [FeeInstallmentStatus.Anulada],
  ),
  facturaLocador: entries(
    'lessorInvoicing.statuses',
    {
      [LessorInvoiceStatus.Pendiente]: 'warning',
      [LessorInvoiceStatus.EnCurso]: 'info',
      [LessorInvoiceStatus.Emitido]: 'success',
      [LessorInvoiceStatus.Fallido]: 'danger',
      [LessorInvoiceStatus.Omitido]: 'neutral',
    },
  ),
  consulta: entries('inbox.statuses', {
    [ConversationStatus.Nueva]: 'warning',
    [ConversationStatus.Asignada]: 'info',
    [ConversationStatus.EnCurso]: 'brand',
    [ConversationStatus.Esperando]: 'neutral',
    [ConversationStatus.Resuelta]: 'success',
    [ConversationStatus.Archivada]: 'neutral',
  }),
  aviso: entries('publication.statuses', {
    [ListingStatus.NoPublicado]: 'neutral',
    [ListingStatus.Publicado]: 'success',
    [ListingStatus.Pausado]: 'warning',
    [ListingStatus.Vencido]: 'danger',
  }),
  vencimiento: entries('followUps.lights', {
    [ExpirationLight.Green]: 'success',
    [ExpirationLight.Yellow]: 'warning',
    [ExpirationLight.Red]: 'danger',
    [ExpirationLight.Expired]: 'danger',
  }),
  ajuste: entries('adjustments.statuses', {
    ready: 'success',
    provisional: 'warning',
    fixed_initial: 'neutral',
    missing_data: 'danger',
    error: 'danger',
  }),
  rendicion: entries('renditions.statuses', {
    [RendicionStatus.Borrador]: 'neutral',
    [RendicionStatus.Aprobada]: 'info',
    [RendicionStatus.Enviada]: 'warning',
    [RendicionStatus.Depositada]: 'success',
  }),
  contrato: entries('contracts.statuses', {
    [ContractStatus.Borrador]: 'neutral',
    [ContractStatus.Activo]: 'success',
    [ContractStatus.Vencido]: 'warning',
    [ContractStatus.Rescindido]: 'danger',
    [ContractStatus.Renovado]: 'info',
    [ContractStatus.Archivado]: 'neutral',
  }),
  ticket: entries('tickets.statuses', {
    [TicketStatus.Abierto]: 'info',
    [TicketStatus.Asignado]: 'info',
    [TicketStatus.EnProgreso]: 'warning',
    [TicketStatus.ProveedorAsignado]: 'brand',
    [TicketStatus.ProveedorEnCamino]: 'brand',
    [TicketStatus.TrabajoRealizado]: 'info',
    [TicketStatus.Resuelto]: 'success',
    [TicketStatus.Cerrado]: 'neutral',
    [TicketStatus.Cancelado]: 'danger',
    [TicketStatus.Reabierto]: 'warning',
    [TicketStatus.PendienteAutorizacion]: 'warning',
    [TicketStatus.Presupuestado]: 'info',
    [TicketStatus.PresupuestoAprobado]: 'brand',
  }),
  lead: entries('leads.statuses', {
    [LeadStatus.Nuevo]: 'info',
    [LeadStatus.Contactado]: 'warning',
    [LeadStatus.Calificado]: 'success',
    [LeadStatus.Convertido]: 'success',
    [LeadStatus.Perdido]: 'danger',
  }),
  visita: entries('interactions.visits.statuses', {
    [VisitStatus.Programada]: 'info',
    [VisitStatus.Completada]: 'success',
    [VisitStatus.Cancelada]: 'danger',
    [VisitStatus.NoShow]: 'warning',
  }),
  usuario: entries('users.status', {
    [USER_STATUSES.Invited]: 'info',
    [USER_STATUSES.Active]: 'success',
    [USER_STATUSES.Inactive]: 'neutral',
  }),
  boletaRecibida: entries(
    'billDocuments.statuses',
    {
      [BillDocumentStatus.Recibida]: 'info',
      [BillDocumentStatus.Procesada]: 'success',
      [BillDocumentStatus.RequiereRevision]: 'warning',
      [BillDocumentStatus.Rechazada]: 'danger',
      [BillDocumentStatus.Duplicada]: 'neutral',
    },
    [BillDocumentStatus.Rechazada],
  ),
  importacion: entries('importBatches.statuses', {
    [ImportBatchStatus.Validando]: 'info',
    [ImportBatchStatus.Validado]: 'brand',
    [ImportBatchStatus.Ejecutando]: 'info',
    [ImportBatchStatus.Completado]: 'success',
    [ImportBatchStatus.Fallido]: 'danger',
  }),
  // Mensajes de la bandeja de salida: Sent es brand (el proveedor lo aceptó y falta que llegue).
  mensaje: entries(
    'messaging.statuses',
    {
      [MessageStatus.Pending]: 'warning',
      [MessageStatus.Sending]: 'info',
      [MessageStatus.Sent]: 'brand',
      [MessageStatus.Delivered]: 'success',
      [MessageStatus.Read]: 'success',
      [MessageStatus.Failed]: 'danger',
      [MessageStatus.Blocked]: 'danger',
      [MessageStatus.Cancelled]: 'neutral',
      [MessageStatus.Expired]: 'warning',
    },
    [MessageStatus.Cancelled],
  ),
  consentimiento: entries('messaging.consents.statuses', {
    [ConsentStatus.OptIn]: 'success',
    [ConsentStatus.OptOut]: 'danger',
  }),
  cobranza: entries(
    'collections.stages',
    {
      [CollectionStage.Recordatorio]: 'info',
      [CollectionStage.Prejudicial]: 'warning',
      [CollectionStage.Abogado]: 'danger',
      [CollectionStage.Judicial]: 'danger',
      [CollectionStage.Cerrado]: 'neutral',
    },
  ),
  importFila: entries('importBatches.actions', {
    [ImportRowAction.Creado]: 'success',
    [ImportRowAction.Actualizado]: 'info',
    [ImportRowAction.SinCambios]: 'neutral',
    [ImportRowAction.Error]: 'danger',
  }),
};

/** Entrada de un estado; `undefined` si el valor no está registrado. */
export function statusEntry(domain: StatusDomain, status: string): StatusEntry | undefined {
  return STATUS_REGISTRY[domain][status];
}

/** Color de la barra lateral de `EntityCard`: neutral no lleva barra. */
export function statusAccent(domain: StatusDomain, status: string): Exclude<BadgeVariant, 'neutral'> | 'none' {
  const tone = statusEntry(domain, status)?.tone ?? 'neutral';
  return tone === 'neutral' ? 'none' : tone;
}
