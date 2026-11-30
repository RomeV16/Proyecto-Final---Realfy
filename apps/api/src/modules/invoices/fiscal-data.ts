/**
 * Motivo de las rutas de facturación que entregan CUIT sin el enmascarado de documentos (`@UnmaskedReads`): el CUIT
 * del emisor y el del receptor son datos fiscales del comprobante, figuran impresos en él y en el Libro IVA que se
 * presenta a ARCA. Quién los ve lo decide el recurso `invoices` de la política de lectura (`@ReadResource`), no
 * `persons.document`.
 */
export const FISCAL_DATA_BY_DESIGN =
  'CUIT del emisor y del receptor: datos fiscales del comprobante y del Libro IVA; los gobierna el recurso invoices';
