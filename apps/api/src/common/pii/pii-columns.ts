import type { FieldRef } from './field-cipher';

/**
 * Dónde vive cada campo cifrado: lo que entra en los datos asociados del sellado (`tabla` y `columna` son las del
 * texto en claro). Quien lee el cifrado tiene que usar exactamente estas referencias. Vive aparte, sin dependencias de
 * Nest, porque la extensión de lectura de Prisma lo necesita y no puede importar el servicio de cifrado.
 */
export const PII_COLUMNS = {
  cuit: { table: 'persons', column: 'cuit' },
  dni: { table: 'persons', column: 'dni' },
  cbu: { table: 'person_bank_accounts', column: 'cbu' },
  alias: { table: 'person_bank_accounts', column: 'alias' },
  holder: { table: 'person_bank_accounts', column: 'holder' },
} as const;
export type PiiField = keyof typeof PII_COLUMNS;

export const fieldRef = (field: PiiField, tenantId: string, rowId: string): FieldRef => ({
  tenantId,
  ...PII_COLUMNS[field],
  rowId,
});
