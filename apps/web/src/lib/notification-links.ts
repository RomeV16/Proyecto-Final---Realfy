/**
 * Pantalla a la que lleva cada tipo de entidad de un aviso. Es la lista de lo que la API emite
 * como `entityType`; un tipo que no figura acá no tiene pantalla propia y el aviso no ofrece "Ver".
 */
const ENTITY_ROUTES: Record<string, (id: string) => string> = {
  ticket: (id) => `/tickets/${id}`,
  liquidacion: (id) => `/liquidaciones/${id}`,
  contract: (id) => `/contracts/${id}`,
  property: (id) => `/properties/${id}`,
  person: (id) => `/persons/${id}`,
  lead: (id) => `/leads/${id}`,
  collectioncase: (id) => `/cobranza/${id}`,
  // La bandeja y la mensajería son listados: el aviso lleva a la pantalla donde se atiende.
  conversation: () => '/bandeja',
  messageoutbox: () => '/mensajeria',
  messaging: () => '/mensajeria',
  // Certificado y emisor de ARCA: se atienden en la configuración fiscal; el Libro IVA, en las facturas.
  arcacertificate: () => '/configuracion/fiscal',
  arcaissuer: () => '/configuracion/fiscal',
  libroivaexport: () => '/invoices',
};

/** Dirección de la entidad a la que se refiere un aviso, o `undefined` si no tiene pantalla. */
export function notificationHref(entityType: string | null, entityId: string | null): string | undefined {
  if (!entityType || !entityId) return undefined;
  return ENTITY_ROUTES[entityType.toLowerCase()]?.(entityId);
}
