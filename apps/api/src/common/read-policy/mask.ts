import type { ReadResource } from '@realfy/shared';

/**
 * Campos de la respuesta que protege cada recurso enmascarable. `bankAccount` es la cuenta elegida de un locador en
 * el contrato (la fila entera: banco, CBU, alias y titular) y `alias` el alias de una fila de cuenta bancaria.
 */
const MASKED_FIELDS: Partial<Record<ReadResource, readonly string[]>> = {
  'persons.document': ['dni', 'cuit'],
  'persons.bankAccounts': ['cbu', 'bankAlias', 'bankName', 'bankAccounts', 'bankAccount', 'alias'],
  'contracts.commission': ['commission'],
};

/**
 * Recursos que se enmascaran en TODAS las respuestas del personal, aunque la ruta no lo pida con `@MaskReads`: los
 * documentos y los datos bancarios de una persona pueden llegar anidados en casi cualquier lectura (un contrato, una
 * liquidación, un interesado). Una ruta que los entrega por diseño lo declara con `@UnmaskedReads(motivo)`.
 */
export const DEFAULT_MASKED_RESOURCES: readonly ReadResource[] = ['persons.document', 'persons.bankAccounts'];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Devuelve una copia de la respuesta con los campos dados en null, a cualquier
 * profundidad. Fechas, decimales y demás instancias no se recorren.
 */
export function maskFields<T>(value: T, fields: ReadonlySet<string>): T {
  if (Array.isArray(value)) {
    return value.map((item) => maskFields(item, fields)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = fields.has(key) ? null : maskFields(v, fields);
    }
    return out as T;
  }
  return value;
}

/** True si la respuesta tiene, a cualquier profundidad, alguno de los campos dados con un valor (no nulo). */
export function hasMaskedField(value: unknown, fields: ReadonlySet<string>): boolean {
  if (Array.isArray(value)) return value.some((item) => hasMaskedField(item, fields));
  if (isPlainObject(value)) {
    for (const [key, v] of Object.entries(value)) {
      if (fields.has(key) && v !== null && v !== undefined) return true;
      if (hasMaskedField(v, fields)) return true;
    }
  }
  return false;
}

export function fieldsToMask(resources: readonly ReadResource[]): Set<string> {
  const set = new Set<string>();
  for (const r of resources) for (const f of MASKED_FIELDS[r] ?? []) set.add(f);
  return set;
}
