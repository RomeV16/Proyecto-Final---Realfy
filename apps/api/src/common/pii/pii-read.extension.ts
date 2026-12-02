import { Prisma } from '@prisma/client';
import { openField } from './field-cipher';
import { fieldRef } from './pii-columns';
import { type PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';

/**
 * Lectura transparente de los datos personales cifrados (ADR-0027). Define campos calculados `cuit` y `dni` en `person`
 * y `cbu`, `alias` y `holder` en `personBankAccount` que devuelven el valor descifrado, en toda lectura y también en las
 * relaciones incluidas o seleccionadas. Quien lee no cambia: ARCA, los PDF, las plantillas, las exportaciones y el
 * enmascarado reciben el mismo texto de siempre.
 *
 * - Se monta como primera extensión sobre el cliente simple: así `baseClient` también la tiene y el `omit` global de las
 *   columnas `*Enc` no la tapa (Prisma vuelve a pedir lo que necesita un campo calculado).
 * - El descifrado es perezoso por propiedad: solo se abre lo que alguien lee.
 * - Una fila sin cifrado (todavía pendiente del relleno, o escrita por un escritor anterior) devuelve su texto en claro:
 *   mientras las columnas en claro existan son la copia que se está rellenando.
 * - Con el cifrado presente y la clave sin cargar, falla con 503 `DATA_KEY_UNAVAILABLE`: devolver `null` emitiría un
 *   comprobante a «consumidor final». Si el cifrado no abre (byte cambiado, otra fila u otra inmobiliaria) falla con 500
 *   `DATA_INTEGRITY_ERROR`, sin el valor.
 * - `compute` es sincrónico y lee las subclaves del registro, que no depende de Nest.
 */
function open<F extends 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder'>(keys: PiiKeyRegistry, field: F, row: Record<string, unknown>): string | null {
  const sealed = row[`${field}Enc`] as Uint8Array | null | undefined;
  if (!sealed) return (row[field] as string | null | undefined) ?? null;
  return openField(keys, fieldRef(field, row.tenantId as string, row.id as string), sealed);
}

const needs = (field: string, enc: string) => ({ id: true, tenantId: true, [field]: true, [enc]: true }) as const;

/** Los campos calculados de cada modelo (`needs` y `compute`); aparte de la extensión para poder probarlos sin base. */
export function piiReadResult(keys: PiiKeyRegistry = piiKeyRegistry) {
  const computed = (field: 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder') => ({
    needs: needs(field, `${field}Enc`),
    compute: (row: Record<string, unknown>) => open(keys, field, row),
  });
  return {
    person: { cuit: computed('cuit'), dni: computed('dni') },
    personBankAccount: { cbu: computed('cbu'), alias: computed('alias'), holder: computed('holder') },
  };
}

export function createPiiReadExtension(keys: PiiKeyRegistry = piiKeyRegistry) {
  return Prisma.defineExtension({ name: 'pii-read', result: piiReadResult(keys) as any });
}
