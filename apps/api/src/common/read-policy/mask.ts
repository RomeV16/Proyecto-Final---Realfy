import type { ReadResource } from '@realfy/shared';

/**
 * Campos de la respuesta que protege cada recurso enmascarable, por nombre de clave. `bankAccount` es la cuenta
 * elegida de un locador en el contrato (la fila entera: banco, CBU, alias y titular). `originalName` es el nombre
 * original de un archivo del almacén (ADR-0024): «DNI de Fulano.jpg» ya es un dato de la persona.
 */
const MASKED_FIELDS: Partial<Record<ReadResource, readonly string[]>> = {
  'persons.document': ['dni', 'cuit'],
  'persons.bankAccounts': ['cbu', 'bankAlias', 'bankName', 'bankAccounts', 'bankAccount'],
  'persons.files': ['originalName'],
  'contracts.commission': ['commission'],
};

/**
 * Claves de una fila de cuenta bancaria que solo se tapan DENTRO de esa fila (un objeto con `cbu`), cuando se tapan
 * las cuentas: `alias` o `holder` en cualquier otro lugar son otra cosa (el alias de un bloque de plantilla, quién
 * tiene unas llaves).
 */
const ACCOUNT_ROW_FIELDS = ['alias', 'holder'] as const;

/**
 * Recursos que se enmascaran en TODAS las respuestas del personal, aunque la ruta no lo pida con `@MaskReads`: los
 * documentos y los datos bancarios de una persona pueden llegar anidados en casi cualquier lectura (un contrato, una
 * liquidación, un interesado). Una ruta que los entrega por diseño lo declara con `@UnmaskedReads(motivo)`. El nombre
 * original de un archivo se tapa también acá, además de que el almacén no lo entrega a quien no puede abrirlo.
 */
export const DEFAULT_MASKED_RESOURCES: readonly ReadResource[] = ['persons.document', 'persons.bankAccounts', 'persons.files'];

/**
 * Profundidad máxima que se recorre. Más abajo no se sabe qué hay: `maskFields` corta la rama en `null` (falla
 * cerrado, sin desbordar la pila) y `hasMaskedField` la cuenta como sensible.
 */
export const MAX_MASK_DEPTH = 64;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Un objeto que se serializa con su propio `toJSON`: lo que sale no son sus claves, así que no se recorre. */
function hasOwnSerializer(v: Record<string, unknown>): boolean {
  return typeof v.toJSON === 'function';
}

/**
 * Devuelve una copia de la respuesta con los campos dados en null, a cualquier profundidad (hasta
 * {@link MAX_MASK_DEPTH}; un ciclo se corta en null). No recorre (quedan tal cual): instancias de clase (fechas,
 * decimales, `Buffer`, `StreamableFile`), `Map` y `Set`, ni objetos con `toJSON` propio.
 */
export function maskFields<T>(value: T, fields: ReadonlySet<string>): T {
  return maskAt(value, fields, 0, []) as T;
}

function maskAt(value: unknown, fields: ReadonlySet<string>, depth: number, ancestors: object[]): unknown {
  const container = Array.isArray(value) || (isPlainObject(value) && !hasOwnSerializer(value));
  if (!container) return value;
  if (depth >= MAX_MASK_DEPTH || ancestors.includes(value as object)) return null;
  ancestors.push(value as object);
  try {
    if (Array.isArray(value)) return value.map((item) => maskAt(item, fields, depth + 1, ancestors));
    const row = value as Record<string, unknown>;
    const accountRow = fields.has('cbu') && Object.prototype.hasOwnProperty.call(row, 'cbu');
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(row)) {
      const hidden = fields.has(key) || (accountRow && (ACCOUNT_ROW_FIELDS as readonly string[]).includes(key));
      out[key] = hidden ? null : maskAt(v, fields, depth + 1, ancestors);
    }
    return out;
  } finally {
    ancestors.pop();
  }
}

/**
 * True si la respuesta tiene, a cualquier profundidad, alguno de los campos dados con un valor (no nulo). Recorre lo
 * mismo que {@link maskFields}; más allá de {@link MAX_MASK_DEPTH} responde true (no se sabe qué hay).
 */
export function hasMaskedField(value: unknown, fields: ReadonlySet<string>): boolean {
  return hasAt(value, fields, 0, []);
}

function hasAt(value: unknown, fields: ReadonlySet<string>, depth: number, ancestors: object[]): boolean {
  const container = Array.isArray(value) || (isPlainObject(value) && !hasOwnSerializer(value));
  if (!container || ancestors.includes(value as object)) return false;
  if (depth >= MAX_MASK_DEPTH) return true;
  ancestors.push(value as object);
  try {
    if (Array.isArray(value)) return value.some((item) => hasAt(item, fields, depth + 1, ancestors));
    const row = value as Record<string, unknown>;
    const accountRow = fields.has('cbu') && Object.prototype.hasOwnProperty.call(row, 'cbu');
    for (const [key, v] of Object.entries(row)) {
      const sensitive = fields.has(key) || (accountRow && (ACCOUNT_ROW_FIELDS as readonly string[]).includes(key));
      if (sensitive && v !== null && v !== undefined) return true;
      if (hasAt(v, fields, depth + 1, ancestors)) return true;
    }
    return false;
  } finally {
    ancestors.pop();
  }
}

export function fieldsToMask(resources: readonly ReadResource[]): Set<string> {
  const set = new Set<string>();
  for (const r of resources) for (const f of MASKED_FIELDS[r] ?? []) set.add(f);
  return set;
}
