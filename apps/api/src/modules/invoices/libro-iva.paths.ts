/** Pantalla donde se ve y se baja el libro de un período. */
export function libroIvaScreenPath(period: string): string {
  return `/configuracion/fiscal?tab=libroIva&period=${period}`;
}

/** Nombre fijo del archivo: lo arman el período, el CUIT del emisor, la versión y el ambiente; nunca texto libre. */
export function libroIvaFileName(period: string, issuerCuit: string | null, version: number, environment: string): string {
  const cuit = issuerCuit?.replace(/\D/g, '');
  const test = environment === 'produccion' ? '' : '-prueba';
  return `libro-iva-ventas-${period}${cuit ? `-${cuit}` : ''}-v${version}${test}.xlsx`;
}

/** Desde el primer día del mes hasta el último: `cbteFch` es un día calendario (fecha de Argentina). */
export function libroIvaRange(period: string): { from: Date; to: Date } {
  const [year, month] = period.split('-').map(Number);
  return { from: new Date(Date.UTC(year, month - 1, 1)), to: new Date(Date.UTC(year, month, 0)) };
}
