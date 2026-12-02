/**
 * Pantalla a la que lleva cada tipo de entidad de un aviso. Es la lista de lo que la API emite
 * como `entityType`; un tipo que no figura acá no tiene pantalla propia y el aviso no ofrece "Ver".
 */
const ENTITY_ROUTES: Record<string, (id: string) => string> = {
  ticket: (id) => `/tickets/${id}`,
  liquidacion: (id) => `/liquidaciones/${id}`,
  contract: (id) => `/contracts/${id}`,
  // Meses aprobados antes del cambio para revisar a mano: la pestaña Ajustes del contrato.
  contractrentreview: (id) => `/contracts/${id}?tab=ajustes`,
  // El aviso diario de los meses que siguen sin resolver: la pantalla de generar los lista con sus enlaces.
  legacyrentreviewpending: () => '/liquidaciones?generar=1',
  property: (id) => `/properties/${id}`,
  person: (id) => `/persons/${id}`,
  lead: (id) => `/leads/${id}`,
  collectioncase: (id) => `/cobranza/${id}`,
  // La bandeja y la mensajería son listados: el aviso lleva a la pantalla donde se atiende.
  conversation: () => '/bandeja',
  messageoutbox: () => '/mensajeria',
  messaging: () => '/mensajeria',
  // Certificado y emisor de ARCA: se atienden en la configuración fiscal; el Libro IVA, en la misma pantalla.
  arcacertificate: () => '/configuracion/fiscal',
  arcaissuer: () => '/configuracion/fiscal',
  // El aviso del libro trae el período (`AAAA-MM`): la pantalla fiscal lo destaca; el libro se baja ahí, con la sesión.
  libroivaexport: (id) => `/configuracion/fiscal?tab=libroIva${/^\d{4}-(0[1-9]|1[0-2])$/.test(id) ? `&period=${id}` : ''}`,
};

/** Dirección de la entidad a la que se refiere un aviso, o `undefined` si no tiene pantalla. */
export function notificationHref(entityType: string | null, entityId: string | null): string | undefined {
  if (!entityType || !entityId) return undefined;
  return ENTITY_ROUTES[entityType.toLowerCase()]?.(entityId);
}
