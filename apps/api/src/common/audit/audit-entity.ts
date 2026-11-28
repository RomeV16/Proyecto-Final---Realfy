/**
 * Nombre de la entidad que el interceptor escribe en la auditoría, a partir
 * del primer segmento de la ruta. El nombre es el del modelo, igual que el que
 * escriben los servicios en sus propias filas.
 */
export const ROUTE_ENTITY: Readonly<Record<string, string>> = {
  adjustments: 'ContractAdjustment',
  'cash-movements': 'CashMovement',
  charges: 'PendingCharge',
  'collection-cases': 'CollectionCase',
  compensations: 'Compensation',
  contracts: 'Contract',
  conversations: 'Conversation',
  fees: 'Fee',
  'financial-accounts': 'FinancialAccount',
  'follow-ups': 'ContractFollowUp',
  import: 'ImportBatch',
  'index-data': 'IndexData',
  invoices: 'Comprobante',
  keys: 'KeySet',
  leads: 'Lead',
  liquidaciones: 'Liquidacion',
  'move-outs': 'MoveOutSettlement',
  notifications: 'Notification',
  outbox: 'MessageOutbox',
  'owner-statements': 'OwnerStatement',
  payments: 'Payment',
  persons: 'Person',
  pipelines: 'Pipeline',
  properties: 'Property',
  providers: 'ProviderProfile',
  receipts: 'Receipt',
  renditions: 'OwnerRendicion',
  'report-schedules': 'ReportSchedule',
  'sales-operations': 'SalesOperation',
  'service-bills': 'ServiceBill',
  services: 'Service',
  'staff-commissions': 'StaffCommission',
  tenants: 'Tenant',
  'ticket-categories': 'TicketCategory',
  tickets: 'Ticket',
  users: 'User',
};

/** Regla histórica: el segmento sin la "s" final y con la inicial en mayúscula. */
export function legacyEntity(segment: string): string {
  if (!segment) return 'Unknown';
  const singular = segment.endsWith('s') ? segment.slice(0, -1) : segment;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

/** Entidad de una URL: el mapa explícito y, para rutas sin mapear, la regla histórica. */
export function deriveEntity(url: string): string {
  const path = url.replace(/^\/api\//, '').split('?')[0];
  const segment = path.split('/')[0];
  if (!segment) return 'Unknown';
  return ROUTE_ENTITY[segment] ?? legacyEntity(segment);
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
  return [...names];
}
