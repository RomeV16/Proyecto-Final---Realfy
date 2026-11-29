import { validateCuit } from '@realfy/shared';

/**
 * Un CUIT de la inmobiliaria que se puede imprimir en un documento: con el formato `XX-XXXXXXXX-X` y el dígito
 * verificador correcto. Uno vacío, uno provisorio o uno mal cargado no se imprime.
 */
export function isPrintableCuit(cuit: string | null | undefined): cuit is string {
  const value = cuit?.trim();
  return !!value && /^\d{2}-\d{8}-\d$/.test(value) && validateCuit(value);
}

/** El CUIT listo para imprimir, o `null` si falta o no es válido. Es el único camino de todos los documentos. */
export function printableCuit(cuit: string | null | undefined): string | null {
  return isPrintableCuit(cuit) ? cuit.trim() : null;
}

/** La línea `CUIT: …` de un encabezado o pie, o `null` si no hay un CUIT imprimible (entonces se omite la línea). */
export function cuitLine(cuit: string | null | undefined): string | null {
  const value = printableCuit(cuit);
  return value ? `CUIT: ${value}` : null;
}
