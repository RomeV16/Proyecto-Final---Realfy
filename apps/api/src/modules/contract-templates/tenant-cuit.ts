import { validateCuit } from '@realfy/shared';

/**
 * Un CUIT de la inmobiliaria que se puede imprimir en un documento: con el formato `XX-XXXXXXXX-X` y el dígito
 * verificador correcto. Uno vacío, uno provisorio o uno mal cargado no se imprime: el documento avisa que falta.
 */
export function isPrintableCuit(cuit: string | null | undefined): cuit is string {
  const value = cuit?.trim();
  return !!value && /^\d{2}-\d{8}-\d$/.test(value) && validateCuit(value);
}
