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
 * - Una fila sin cifrado devuelve `null`: desde el retiro del texto en claro (las columnas están `@ignore`) el cifrado es
 *   la única fuente del valor.
 * - Con el cifrado presente y la clave sin cargar, falla con 503 `DATA_KEY_UNAVAILABLE`: devolver `null` emitiría un
 *   comprobante a «consumidor final». Si el cifrado no abre (byte cambiado, otra fila u otra inmobiliaria) falla con 500
 *   `DATA_INTEGRITY_ERROR`, sin el valor.
 * - `compute` es sincrónico y lee las subclaves del registro, que no depende de Nest.
 */
function open<F extends 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder'>(keys: PiiKeyRegistry, field: F, row: Record<string, unknown>): string | null {
  const sealed = row[`${field}Enc`] as Uint8Array | null | undefined;
  if (!sealed) return null;
  return openField(keys, fieldRef(field, row.tenantId as string, row.id as string), sealed);
}


type Row<E extends string> = { id: string; tenantId: string } & Record<E, Uint8Array | null>;

/** Los campos calculados de cada modelo (`needs` y `compute`); aparte de la extensión para poder probarlos sin base. */
export function piiReadResult(keys: PiiKeyRegistry = piiKeyRegistry) {
  const read = (field: 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder', row: object) => open(keys, field, row as Record<string, unknown>);
  return {
    person: {
      cuit: { needs: { id: true, tenantId: true, cuitEnc: true }, compute: (row: Row<'cuitEnc'>) => read('cuit', row) },
      dni: { needs: { id: true, tenantId: true, dniEnc: true }, compute: (row: Row<'dniEnc'>) => read('dni', row) },
    },
    personBankAccount: {
      cbu: { needs: { id: true, tenantId: true, cbuEnc: true }, compute: (row: Row<'cbuEnc'>) => read('cbu', row) },
      alias: { needs: { id: true, tenantId: true, aliasEnc: true }, compute: (row: Row<'aliasEnc'>) => read('alias', row) },
      holder: { needs: { id: true, tenantId: true, holderEnc: true }, compute: (row: Row<'holderEnc'>) => read('holder', row) },
    },
  };
}

export function createPiiReadExtension(keys: PiiKeyRegistry = piiKeyRegistry) {
  return Prisma.defineExtension({ name: 'pii-read', result: piiReadResult(keys) });
}
