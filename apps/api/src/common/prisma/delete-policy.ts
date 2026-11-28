import type { Prisma } from '@prisma/client';

/**
 * Política de borrado (ADR-0020). Ninguna eliminación es física salvo las
 * partes internas auditadas y las filas derivadas que se regeneran.
 *
 * `test/unit/delete-policy.spec.ts` contrasta este archivo con el código:
 * cada `@Delete(` de un controlador figura en `DELETE_ENDPOINTS`, cada
 * `.delete(`/`.deleteMany(` sobre un modelo de Prisma corresponde a un
 * endpoint de ese modelo o a una excepción de `HARD_DELETE_EXCEPTIONS`, lo
 * marcado `soft` está en `SOFT_DELETE_MODELS`, y ninguna cascada llega a un
 * modelo de la lista salvo desde un padre de `CASCADE_PARENT_EXCEPTIONS`.
 *
 * Lo que la política no puede interceptar: una clave foránea escalar
 * (`personId: …`) que apunta a una fila eliminada. Esa comprobación es del
 * servicio que escribe la clave.
 *
 * Mientras dure la migración, los endpoints `pending` son el tablero de avance:
 * cada PR que migra un modelo cambia sus entradas a `soft` o a
 * `internal-audited`, y la lista de excepciones solo se achica.
 */

/**
 * - `soft`: el modelo está en `SOFT_DELETE_MODELS` y eliminar escribe `deletedAt`.
 * - `internal-audited`: parte interna de otra entidad que se quita en duro,
 *   dentro de una transacción que registra la fila completa en la auditoría.
 * - `pending`: todavía borra en duro o marca `isActive=false`; `target` dice
 *   adónde va y `pr`, el PR del plan que lo migra.
 */
export type DeleteTreatment = 'soft' | 'internal-audited' | 'pending';

export type DeleteEndpointPolicy =
  | { model: Prisma.ModelName; treatment: Extract<DeleteTreatment, 'soft'> }
  | { model: Prisma.ModelName; treatment: Extract<DeleteTreatment, 'internal-audited'> }
  | {
      model: Prisma.ModelName;
      treatment: Extract<DeleteTreatment, 'pending'>;
      /** Tratamiento final, una vez migrado. */
      target: Exclude<DeleteTreatment, 'pending'>;
      /** Qué hace hoy el endpoint. */
      today: 'borrado físico' | 'borrado físico y del archivo' | 'isActive=false';
      pr: number;
    };

/** Cada `DELETE` del API (sin el prefijo `/api`), con la ruta como la declara Nest. */
export const DELETE_ENDPOINTS: Readonly<Record<string, DeleteEndpointPolicy>> = {
  // Personas, propiedades, interesados y proveedores
  'DELETE /persons/:id': { model: 'Person', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 3 },
  'DELETE /providers/:id': { model: 'Person', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 3 },
  'DELETE /properties/:id': { model: 'Property', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 3 },
  'DELETE /leads/:id': { model: 'Lead', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 3 },

  // Catálogos y configuración
  'DELETE /services/:id': { model: 'Service', treatment: 'pending', target: 'soft', today: 'isActive=false', pr: 5 },
  'DELETE /ticket-categories/:id': {
    model: 'TicketCategory',
    treatment: 'pending',
    target: 'soft',
    today: 'isActive=false',
    pr: 5,
  },
  'DELETE /pipelines/:id': { model: 'Pipeline', treatment: 'pending', target: 'soft', today: 'borrado físico', pr: 5 },
  'DELETE /pipelines/:pipelineId/stages/:stageId': {
    model: 'PipelineStage',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },
  'DELETE /contract-templates/:id': {
    model: 'ContractTemplate',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },
  'DELETE /email-templates/:id': {
    model: 'EmailTemplate',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },
  'DELETE /report-schedules/:id': {
    model: 'ReportSchedule',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },
  'DELETE /index-data/:id': { model: 'IndexData', treatment: 'pending', target: 'soft', today: 'borrado físico', pr: 5 },
  'DELETE /invoices/issuers/:id': {
    model: 'ArcaIssuer',
    treatment: 'pending',
    target: 'soft',
    today: 'isActive=false',
    pr: 5,
  },
  'DELETE /invoices/pdv/:id': {
    model: 'ArcaPuntoDeVenta',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },
  'DELETE /invoices/certificate': {
    model: 'ArcaCertificate',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 5,
  },

  // Adjuntos y datos de persona y propiedad
  'DELETE /properties/:id/media/:mediaId': {
    model: 'PropertyMedia',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico y del archivo',
    pr: 6,
  },
  'DELETE /persons/:id/documents/:docId': {
    model: 'PersonDocument',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico y del archivo',
    pr: 6,
  },
  'DELETE /persons/:id/bank-accounts/:accountId': {
    model: 'PersonBankAccount',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 6,
  },
  'DELETE /persons/:id/powers/:powerId': {
    model: 'PowerOfAttorney',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 6,
  },
  'DELETE /persons/:id/roles/:roleId': {
    model: 'PersonRoleAssignment',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 6,
  },
  'DELETE /properties/:id/ownerships/:ownershipId': {
    model: 'PropertyOwnership',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 6,
  },
  'DELETE /properties/:propertyId/valuations/:valuationId': {
    model: 'PropertyValuation',
    treatment: 'pending',
    target: 'soft',
    today: 'borrado físico',
    pr: 6,
  },

  // Borradores de liquidación
  'DELETE /liquidaciones/:id': { model: 'Liquidacion', treatment: 'pending', target: 'soft', today: 'borrado físico', pr: 7 },

  // Partes internas: se quitan en duro con auditoría
  'DELETE /tickets/:id/quotes/:quoteId': { model: 'TicketQuote', treatment: 'internal-audited' },
  'DELETE /fees/:id/shares/:shareId': { model: 'FeeShare', treatment: 'internal-audited' },
  'DELETE /fees/:id/staff-commissions/:commissionId': { model: 'StaffCommission', treatment: 'internal-audited' },
  'DELETE /liquidaciones/:id/line-items/:lineItemId': {
    model: 'LiquidacionLineItem',
    treatment: 'pending',
    target: 'internal-audited',
    today: 'borrado físico',
    pr: 8,
  },
  'DELETE /contracts/:id/lessors/:lessorId': {
    model: 'ContractLessor',
    treatment: 'pending',
    target: 'internal-audited',
    today: 'borrado físico',
    pr: 8,
  },
  'DELETE /contracts/:id/agreements/:agreementId': {
    model: 'ContractAgreement',
    treatment: 'pending',
    target: 'internal-audited',
    today: 'borrado físico',
    pr: 8,
  },
  'DELETE /contracts/:contractId/commission': {
    model: 'ContractCommission',
    treatment: 'pending',
    target: 'internal-audited',
    today: 'borrado físico',
    pr: 8,
  },
};

/**
 * - `derived`: filas que se recalculan a partir de otras y se regeneran.
 * - `internal`: partes internas que se reemplazan como conjunto, sin endpoint propio.
 * - `scheduled-removal`: borrado que contradice la regla, ya decidido quitar en un PR en curso.
 */
export interface HardDeleteException {
  kind: 'derived' | 'internal' | 'scheduled-removal';
  reason: string;
}

/**
 * Modelos que se borran en duro sin un `DELETE` propio. Una excepción que ya no
 * tiene borrados en el código hace fallar la prueba: la lista solo se achica.
 */
export const HARD_DELETE_EXCEPTIONS: Readonly<Partial<Record<Prisma.ModelName, HardDeleteException>>> = {
  FollowUpTask: {
    kind: 'derived',
    reason: 'El checklist de un seguimiento se regenera al cambiar su tipo (follow-ups.service).',
  },
  ContractAdjustment: {
    kind: 'derived',
    reason: 'El importador quita ajustes cargados en el contrato equivocado y los vuelve a crear (contract.importer).',
  },
  AdjustmentSchedule: {
    kind: 'derived',
    reason: 'Los ajustes pendientes del cronograma se rehacen desde los términos del contrato (contracts.service, contract.importer).',
  },
  ServiceBillAllocation: {
    kind: 'derived',
    reason: 'El reparto no facturado de una boleta se quita al anularla y se recalcula al editarla (service-bills.service).',
  },
  ServicePayment: {
    kind: 'derived',
    reason: 'El pago ligado a una boleta sigue su estado: se quita si deja de estar pagada (service-bills.service).',
  },
  ContractDepositInstallment: {
    kind: 'derived',
    reason: 'Las cuotas de un depósito sin pagos se regeneran al cambiar su plan (deposits.service).',
  },
  OwnerLedgerEntry: {
    kind: 'derived',
    reason: 'Los asientos de un origen que no entraron en un estado emitido se quitan y se vuelven a postear (ledger-posting).',
  },
  ContractPerson: {
    kind: 'internal',
    reason: 'Las partes de un contrato se reemplazan como conjunto (contract.importer) y la unión de personas descarta duplicados.',
  },
  SalesParty: {
    kind: 'internal',
    reason: 'Las partes de una venta se reemplazan como conjunto (sales.service).',
  },
  ContractTermsVersion: {
    kind: 'internal',
    reason: 'Las versiones de un convenio se quitan junto con el convenio (contract-rules.service).',
  },
  ArcaCertificateAccessLog: {
    kind: 'internal',
    reason:
      'El registro de accesos de un certificado sale con él, en la misma transacción, desde que la clave dejó de borrar en cascada (certificate.service). Cuando el certificado pase a eliminación lógica (PR 5), este borrado sobra.',
  },
  CashMovement: {
    kind: 'scheduled-removal',
    reason:
      'Decidido: el saldo inicial que vuelve a cero conserva su fila. El borrado con auditoría que hoy hace cash.service lo quita otro PR; al integrarse, esta excepción sobra y la prueba lo exige.',
  },
};

/**
 * Padres que se borran en duro (o que nunca se borran) desde los que una
 * relación `onDelete: Cascade` puede llegar a un modelo con eliminación lógica.
 * Fuera de esta lista, una cascada así destruiría en silencio filas eliminadas.
 * La prueba verifica que ningún padre de la lista tenga un `DELETE` ni un
 * borrado en el código.
 */
export const CASCADE_PARENT_EXCEPTIONS: Readonly<Partial<Record<Prisma.ModelName, string>>> = {
  Tenant:
    'La baja de una inmobiliaria es borrar su base y su almacenamiento, fuera de la aplicación (docs/privacidad-datos.md, «Retención»).',
  Contract: 'Un contrato nunca se elimina (ADR-0020): no tiene DELETE ni borrados en el código.',
};
