/**
 * Nombre de la entidad que el interceptor escribe en la auditoría, a partir
 * del primer segmento de la ruta. El nombre es el del modelo, igual que el que
 * escriben los servicios en sus propias filas.
 */
export const ROUTE_ENTITY: Readonly<Record<string, string>> = {
  adjustments: 'ContractAdjustment',
  ai: 'ContractClosureSummary',
  auth: 'User',
  'bills-intake': 'BillDocument',
  'cash-movements': 'CashMovement',
  charges: 'PendingCharge',
  'collection-cases': 'CollectionCase',
  compensations: 'Compensation',
  'contract-templates': 'ContractTemplate',
  contracts: 'Contract',
  conversations: 'Conversation',
  custody: 'FinancialAccount',
  'data-quality': 'Person',
  'email-templates': 'EmailTemplate',
  'portal-access-reviews': 'PortalAccessReview',
  fees: 'Fee',
  'financial-accounts': 'FinancialAccount',
  'follow-ups': 'ContractFollowUp',
  import: 'ImportFile',
  inbox: 'InboundMessage',
  'index-data': 'IndexData',
  invoices: 'Comprobante',
  keys: 'KeySet',
  leads: 'Lead',
  liquidaciones: 'Liquidacion',
  listings: 'PropertyListing',
  messaging: 'MessageOutbox',
  'move-outs': 'MoveOutSettlement',
  notifications: 'Notification',
  outbox: 'MessageOutbox',
  'owner-statements': 'OwnerStatement',
  owners: 'OwnerLedgerEntry',
  payments: 'Payment',
  penalties: 'Penalty',
  persons: 'Person',
  pipelines: 'Pipeline',
  portal: 'Portal',
  properties: 'Property',
  providers: 'ProviderProfile',
  receipts: 'Receipt',
  renditions: 'OwnerRendicion',
  'report-schedules': 'ReportSchedule',
  'sales-operations': 'SalesOperation',
  scoring: 'TenantScore',
  'service-bills': 'ServiceBill',
  services: 'Service',
  'staff-commissions': 'StaffCommission',
  tenants: 'Tenant',
  'ticket-categories': 'TicketCategory',
  tickets: 'Ticket',
  users: 'User',
};

/**
 * Raíces de rutas que modifican datos y que no tienen entrada en el mapa,
 * con la razón. El test de cobertura de controladores las exige acá.
 */
export const UNMAPPED_ROUTE_ROOTS: Readonly<Record<string, string>> = {
  public: 'Rutas del portal público: sin sesión ni inmobiliaria en el contexto, el interceptor no escribe nada.',
  access: 'Activación de un enlace de acceso: pública, sin sesión ni inmobiliaria en el contexto; el servicio no deja el token en ningún registro.',
  webhooks: 'Llamadas de proveedores externos: sin sesión ni inmobiliaria en el contexto, el interceptor no escribe nada.',
};

/** Rutas cuyo segundo segmento ya es otro recurso (`/import/batches`, `/invoices/issuers`). */
export const SUBROUTE_ENTITY: Readonly<Record<string, string>> = {
  'import/batches': 'ImportBatch',
  'invoices/certificate': 'ArcaCertificate',
  'invoices/issuers': 'ArcaIssuer',
  'invoices/libro-iva': 'LibroIvaExport',
  'invoices/emission-attempts': 'EmissionAttempt',
  'invoices/numbering': 'Comprobante',
  'invoices/pdv': 'ArcaPuntoDeVenta',
};

/**
 * Colecciones anidadas (`/persons/:id/roles/:roleId`): el registro genérico se
 * escribe sobre el hijo y no sobre el padre, que sigue existiendo.
 */
export const NESTED_ENTITY: Readonly<Record<string, string>> = {
  actions: 'CollectionAction',
  agreements: 'ContractAgreement',
  'bank-accounts': 'PersonBankAccount',
  'charge-rules': 'ContractChargeRule',
  deposits: 'SalesDeposit',
  docs: 'SalesDocCheck',
  documents: 'PersonDocument',
  'line-items': 'LiquidacionLineItem',
  lessors: 'ContractLessor',
  media: 'PropertyMedia',
  operations: 'PropertyOperation',
  ownerships: 'PropertyOwnership',
  powers: 'PowerOfAttorney',
  valuations: 'PropertyValuation',
  quotes: 'TicketQuote',
  roles: 'PersonRoleAssignment',
  shares: 'FeeShare',
  'staff-commissions': 'StaffCommission',
  stages: 'PipelineStage',
  tasks: 'FollowUpTask',
  visits: 'LeadVisit',
};

/** Regla histórica: el segmento sin la "s" final y con la inicial en mayúscula. */
export function legacyEntity(segment: string): string {
  if (!segment) return 'Unknown';
  const singular = segment.endsWith('s') ? segment.slice(0, -1) : segment;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

function segmentsOf(path: string): string[] {
  return path
    .replace(/^\/?api\//, '')
    .replace(/^\//, '')
    .split('?')[0]
    .split('/')
    .filter(Boolean);
}

function rootEntity(segments: string[]): string {
  if (segments.length === 0) return 'Unknown';
  const two = segments.length > 1 ? SUBROUTE_ENTITY[`${segments[0]}/${segments[1]}`] : undefined;
  return two ?? ROUTE_ENTITY[segments[0]] ?? legacyEntity(segments[0]);
}

/** Entidad de una URL: el mapa explícito y, para rutas sin mapear, la regla histórica. */
export function deriveEntity(url: string): string {
  return rootEntity(segmentsOf(url));
}

export interface AuditTarget {
  entity: string;
  /** Id del hijo cuando la ruta es una colección anidada; si no, lo decide quien llama. */
  entityId?: string;
  /** Solo en rutas anidadas: el documento al que pertenece el hijo. */
  parent?: { entity: string; id: string | null };
  /** Plantilla de la ruta (`/api/persons/:id/roles/:roleId`), solo en rutas anidadas. */
  route?: string;
}

/**
 * Entidad (y, en una colección anidada, id del hijo y su padre) de un pedido.
 * `routePath` es la plantilla de la ruta; sin ella se usa la URL.
 */
export function resolveAuditTarget(
  routePath: string | undefined,
  url: string,
  params: Record<string, string | undefined> = {},
): AuditTarget {
  const segments = segmentsOf(routePath ?? url);
  const entity = rootEntity(segments);
  const last = segments.map((s) => s.startsWith(':')).lastIndexOf(true);
  const hasParentParam = segments.slice(0, Math.max(last - 1, 0)).some((s) => s.startsWith(':'));
  const collection = last > 1 ? segments[last - 1] : undefined;
  if (!routePath || last < 2 || !hasParentParam || !collection || !NESTED_ENTITY[collection]) {
    return { entity };
  }
  const firstParam = segments.find((s) => s.startsWith(':'))!.slice(1);
  return {
    entity: NESTED_ENTITY[collection],
    entityId: params[segments[last].slice(1)],
    parent: { entity, id: params[firstParam] ?? null },
    route: routePath,
  };
}

/**
 * Los otros nombres con los que la misma entidad quedó escrita antes de que
 * el mapa existiera (`Propertie`, `Ticket-categorie`). Los registros viejos no
 * se reescriben, así que un filtro por entidad tiene que encontrar ambos.
 */
export function entityAliases(entity: string): string[] {
  const names = new Set<string>([entity]);
  for (const [segment, name] of Object.entries(ROUTE_ENTITY)) {
    const legacy = legacyEntity(segment);
    if (name === entity || legacy === entity) {
      names.add(name);
      names.add(legacy);
    }
  }
  for (const [path, name] of Object.entries(SUBROUTE_ENTITY)) {
    const legacy = legacyEntity(path.split('/')[0]);
    if (name === entity) names.add(legacy);
  }
  return [...names];
}
