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

type PendingToday = Extract<DeleteEndpointPolicy, { treatment: 'pending' }>['today'];
type Routes = Readonly<Record<string, Prisma.ModelName>>;

/** Endpoints `pending` que hoy hacen lo mismo (`today`), los migra el mismo PR del plan y van al mismo tratamiento. */
function pending(
  today: PendingToday,
  pr: number,
  routes: Routes,
  target: Exclude<DeleteTreatment, 'pending'> = 'soft',
): Record<string, DeleteEndpointPolicy> {
  return Object.fromEntries(
    Object.entries(routes).map(([route, model]) => [route, { model, treatment: 'pending', target, today, pr }]),
  );
}

/** Endpoints de modelos con eliminación lógica: escriben `deletedAt`. */
function soft(routes: Routes): Record<string, DeleteEndpointPolicy> {
  return Object.fromEntries(Object.entries(routes).map(([route, model]) => [route, { model, treatment: 'soft' }]));
}

/** Partes internas que se quitan en duro dentro de una transacción que las audita. */
function audited(routes: Routes): Record<string, DeleteEndpointPolicy> {
  return Object.fromEntries(
    Object.entries(routes).map(([route, model]) => [route, { model, treatment: 'internal-audited' }]),
  );
}

/** Cada `DELETE` del API (sin el prefijo `/api`), con la ruta como la declara Nest. */
export const DELETE_ENDPOINTS: Readonly<Record<string, DeleteEndpointPolicy>> = {
  // Personas, propiedades, interesados y proveedores (eliminar un proveedor es eliminar a su persona)
  ...soft({
    'DELETE /persons/:id': 'Person',
    'DELETE /providers/:id': 'Person',
    'DELETE /properties/:id': 'Property',
    'DELETE /leads/:id': 'Lead',
  }),

  // Plantillas y envíos programados: sin restauración; el nombre de una plantilla eliminada queda libre
  ...soft({
    'DELETE /contract-templates/:id': 'ContractTemplate',
    'DELETE /email-templates/:id': 'EmailTemplate',
    'DELETE /report-schedules/:id': 'ReportSchedule',
  }),

  // Embudos y etapas: una etapa se elimina después de mover sus interesados; un embudo, sin interesados vivos,
  // arrastra a sus etapas (`deletedVia`). Sin restauración.
  ...soft({
    'DELETE /pipelines/:id': 'Pipeline',
    'DELETE /pipelines/:pipelineId/stages/:stageId': 'PipelineStage',
  }),

  // Índices cargados a mano: el cálculo vuelve al valor del sistema; cargarlo otra vez reactiva la fila
  ...soft({
    'DELETE /index-data/:id': 'IndexData',
  }),

  // ARCA: el emisor con comprobantes no se da de baja; lo emitido guarda el número de punto de venta, no la fila;
  // el certificado eliminado pierde su material cifrado. Dar de alta otra vez reactiva la misma fila.
  ...soft({
    'DELETE /invoices/issuers/:id': 'ArcaIssuer',
    'DELETE /invoices/pdv/:id': 'ArcaPuntoDeVenta',
    'DELETE /invoices/certificate': 'ArcaCertificate',
  }),

  // Servicios y categorías de reclamo: pausar es `PATCH isActive: false` (se reactiva); `DELETE` elimina, sin
  // restauración. Lo que ya los usaba (boletas, reclamos) no cambia.
  ...soft({
    'DELETE /services/:id': 'Service',
    'DELETE /ticket-categories/:id': 'TicketCategory',
  }),

  // Datos de persona: una cuenta de cobro de un locador vigente de un contrato abierto no se quita; lo que ya los
  // nombraba (un locador, un contrato) los sigue mostrando. Asignar otra vez un rol reactiva la fila.
  ...soft({
    'DELETE /persons/:id/bank-accounts/:accountId': 'PersonBankAccount',
    'DELETE /persons/:id/powers/:powerId': 'PowerOfAttorney',
    'DELETE /persons/:id/roles/:roleId': 'PersonRoleAssignment',
  }),

  // Titularidades y tasaciones: quitar un titular o una tasación escribe `deletedAt`; sin restauración. La persona o la
  // propiedad que figuraba sigue viva, y una persona puede volver a cargarse como titular.
  ...soft({
    'DELETE /properties/:id/ownerships/:ownershipId': 'PropertyOwnership',
    'DELETE /properties/:propertyId/valuations/:valuationId': 'PropertyValuation',
  }),

  // Adjuntos: una foto o un documento eliminado deja de verse, de abrirse y de publicarse, y su archivo se da de baja;
  // el objeto queda (la supresión física es solo a pedido del titular). Sin restauración.
  ...soft({
    'DELETE /properties/:id/media/:mediaId': 'PropertyMedia',
    'DELETE /persons/:id/documents/:docId': 'PersonDocument',
  }),

  // Borradores de liquidación: eliminar uno (en borrador o en revisión) lo marca con sus renglones y lo saca de todo
  // total; la emitida no se elimina, se anula. No se restaura: se genera otra vez el mes.
  ...soft({
    'DELETE /liquidaciones/:id': 'Liquidacion',
  }),

  // Partes internas: se quitan en duro con auditoría
  ...audited({
    'DELETE /tickets/:id/quotes/:quoteId': 'TicketQuote',
    'DELETE /fees/:id/shares/:shareId': 'FeeShare',
    'DELETE /fees/:id/staff-commissions/:commissionId': 'StaffCommission',
    'DELETE /liquidaciones/:id/line-items/:lineItemId': 'LiquidacionLineItem',
    'DELETE /contracts/:id/lessors/:lessorId': 'ContractLessor',
    'DELETE /contracts/:id/persons/:contractPersonId': 'ContractPerson',
    'DELETE /contracts/:id/guarantees/:guaranteeId': 'ContractGuarantee',
    'DELETE /contracts/:id/agreements/:agreementId': 'ContractAgreement',
    'DELETE /contracts/:contractId/commission': 'ContractCommission',
  }),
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
    kind: 'internal',
    reason:
      'Al cambiar el tipo de un seguimiento su lista de pasos se reemplaza como conjunto: las tareas que se repiten conservan si estaban hechas, cuándo, quién y su fecha límite, y la auditoría del seguimiento guarda las tareas de antes y de después (follow-ups.service).',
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
  SalesParty: {
    kind: 'internal',
    reason: 'Las partes de una venta se reemplazan como conjunto (sales.service).',
  },
  ContractTermsVersion: {
    kind: 'internal',
    reason: 'Las versiones de un convenio se quitan junto con el convenio (contract-rules.service).',
  },
  BillDocument: {
    kind: 'internal',
    reason:
      'Si el PDF no entra al almacén por un fallo transitorio (límite por minuto, revisión ocupada, almacenamiento caído), el documento recién creado se deshace antes de que nadie lo vea, para que el reintento del mismo PDF se procese (bill-intake.service).',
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
