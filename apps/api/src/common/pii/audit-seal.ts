import { DataIntegrityError } from '../file-crypto/errors';
import { AAD_LABEL } from '../file-crypto/format';
import { type SealFieldOptions, openWith, sealWith } from './field-cipher';
import type { PiiKeyRegistry } from './pii-key-registry';

/**
 * Sellado de los valores sensibles de un registro de auditoría. Recorre un JSON
 * y, bajo las claves de `SEALED_KEYS` (a cualquier profundidad, también dentro
 * de listas y de `{ from, to }`), cambia cada texto por `{"$sealed": "<base64>"}`.
 * Saber que el CBU pasó de X a Y es la evidencia de un fraude: redactarlo la
 * perdería. Los datos asociados llevan la inmobiliaria y el nombre de la clave,
 * no la fila (la pone la base). Es puro: no toca la base.
 */

export const SEALED_KEYS: ReadonlySet<string> = new Set(['cuit', 'dni', 'cbu', 'alias', 'holder', 'bankAlias']);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isObject = (value: unknown): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isSealedValue = (value: unknown): value is { $sealed: string } =>
  isObject(value) && Object.keys(value).length === 1 && typeof value.$sealed === 'string';

type Leaf = (node: Json, sensitive: string | null) => Json | undefined;

function walk(node: Json, sensitive: string | null, leaf: Leaf): Json {
  const done = leaf(node, sensitive);
  if (done !== undefined) return done;
  if (Array.isArray(node)) return node.map((item) => walk(item, sensitive, leaf));
  if (isObject(node)) {
    const out: Record<string, Json> = {};
    for (const [key, value] of Object.entries(node)) out[key] = walk(value, SEALED_KEYS.has(key) ? key : sensitive, leaf);
    return out;
  }
  return node;
}

/** Sella los textos bajo claves sensibles. Lo ya sellado queda igual, así que repetirlo no cambia nada. */
export function sealAudit(keys: PiiKeyRegistry, tenantId: string, json: Json, options?: SealFieldOptions): Json {
  return walk(json, null, (node, sensitive) => {
    if (isSealedValue(node)) return node;
    if (typeof node === 'string' && sensitive !== null && node !== '') {
      const sealed = sealWith(keys, AAD_LABEL.auditField, [tenantId, sensitive], node, options);
      return { $sealed: sealed.toString('base64') };
    }
    return undefined;
  });
}

/** Abre lo sellado. Un sellado fuera de una clave sensible, o de otra inmobiliaria o clave, es `DataIntegrityError`. */
export function openAudit(keys: PiiKeyRegistry, tenantId: string, json: Json): Json {
  return walk(json, null, (node, sensitive) => {
    if (!isSealedValue(node)) return undefined;
    if (sensitive === null) throw new DataIntegrityError('authentication');
    return openWith(keys, AAD_LABEL.auditField, [tenantId, sensitive], Buffer.from(node.$sealed, 'base64'));
  });
}
