import { Logger } from '@nestjs/common';
import { DataIntegrityError } from '../file-crypto/errors';
import { AAD_LABEL } from '../file-crypto/format';
import { type SealFieldOptions, openWith, sealWith } from './field-cipher';
import type { PiiKeyRegistry } from './pii-key-registry';

/**
 * Sellado de los valores sensibles de un registro de auditoría. Recorre un JSON
 * y, bajo las claves de `SEALED_KEYS` (a cualquier profundidad, también dentro
 * de listas y de `{ from, to }`), cambia cada texto o número por
 * `{"$sealed": "<base64>"}`. Saber que el CBU pasó de X a Y es la evidencia de
 * un fraude: redactarlo la perdería.
 *
 * Los datos asociados llevan la inmobiliaria, el id del registro de auditoría y
 * la ruta del valor dentro del JSON (`dni.from`, `banks.0.cbu`): un sellado
 * copiado a otro registro, a otra posición o intercambiado entre `from` y `to`
 * no abre. Sellar no confía en la forma de la entrada: todo objeto entrante
 * con una clave que empiece con `$` se escapa (`$sealed` pasa a `$$sealed`), así
 * que un `{"$sealed": …}` que viene de afuera nunca se toma por uno ya sellado
 * y `openAudit` lo devuelve como estaba. Abrir es tolerante: un sellado que no
 * abre se reemplaza por `UNREADABLE` (marca de símbolo, ver `isUnreadable`), se registra y el resto del documento sigue
 * legible. Es puro: no toca la base.
 */

export const SEALED_KEYS: ReadonlySet<string> = new Set([
  'cuit',
  'dni',
  'cbu',
  'bankAccountCbu',
  'alias',
  'holder',
  'bankAlias',
  'holderName',
  'cuil',
  'docNro',
  'issuerCuit',
]);

/** Entidades donde una clave de la lista no es un dato personal (un enum o un dato público). */
const NOT_SENSITIVE: Readonly<Record<string, ReadonlySet<string>>> = {
  KeySet: new Set(['holder']),
  KeyMovement: new Set(['holder']),
  Tenant: new Set(['cuit']),
};

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface AuditSealOptions extends SealFieldOptions {
  /** Tipo de la entidad auditada; deja en claro las claves que ahí no son datos personales. */
  entityType?: string;
}

export interface AuditOpenOptions {
  /**
   * La fila ya pasó por el sellado (`piiKeyVersion` no es `NULL`): un texto o un número en claro bajo una clave sensible no
   * excluida es lo que dejaría quien bajó un sellado a texto en la base, así que se trata como ilegible y se registra, igual
   * que un sellado que no abre. Las filas anteriores al sellado no se marcan.
   */
  sealedRow?: boolean;
  /** Tipo de la entidad auditada; deja en claro las claves que ahí no son datos personales. */
  entityType?: string;
}

const UNREADABLE_TAG = Symbol('realfy.audit.unreadable');

/**
 * Valor que reemplaza a un sellado que no se pudo abrir. Se reconoce por una
 * marca de símbolo que no existe en ningún JSON de entrada (no hay forma de
 * escribirla en datos de un usuario), no por la forma `{"$unreadable": true}`
 * que un usuario sí puede cargar: usá `isUnreadable`. Al serializar sale como
 * `{"$unreadable": true}` para quien solo muestra el JSON.
 */
export const UNREADABLE = Object.freeze({
  [UNREADABLE_TAG]: true,
  toJSON: () => ({ $unreadable: true }),
}) as unknown as Json;

export const isUnreadable = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[UNREADABLE_TAG] === true;

/** Un sellado que no abrió: sirve para dejar registro de seguridad más allá del log. */
export interface UnreadableSealedValue {
  auditId: string;
  tenantId: string;
  path: string;
  reason: string;
}

const logger = new Logger('AuditSeal');

const isObject = (value: unknown): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isSealedValue = (value: unknown): value is { $sealed: string } =>
  isObject(value) && Object.keys(value).length === 1 && typeof value.$sealed === 'string';

/** Una ruta en ASCII imprimible e inyectiva: cada segmento codificado, con el punto también. */
const pathOf = (segments: readonly string[]): string =>
  segments.map((s) => encodeURIComponent(s).replace(/\./g, '%2E')).join('.') || '-';

const set = (out: Record<string, Json>, key: string, value: Json): void => {
  // `defineProperty` y no `out[key] =`: una clave `__proto__` cambiaría el prototipo y el contenido se perdería.
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
};

const escapeKey = (key: string): string => (key.startsWith('$') ? `$${key}` : key);
const unescapeKey = (key: string): string => (key.startsWith('$$') ? key.slice(1) : key);

interface Mode {
  leaf: (node: Json, sensitive: boolean, path: string[]) => Json | undefined;
  /** Clave tal como se guarda a clave tal como se lee; el sellado y la ruta usan esta última. */
  read: (stored: string) => string;
  /** Clave que se escribe en el resultado a partir de la que se leyó. */
  write: (stored: string) => string;
  excluded: ReadonlySet<string>;
}

function walk(node: Json, sensitive: boolean, path: string[], mode: Mode): Json {
  const done = mode.leaf(node, sensitive, path);
  if (done !== undefined) return done;
  if (Array.isArray(node)) return node.map((item, i) => walk(item, sensitive, [...path, String(i)], mode));
  if (isObject(node)) {
    const out: Record<string, Json> = {};
    for (const [stored, value] of Object.entries(node)) {
      const key = mode.read(stored);
      const sens = sensitive || (SEALED_KEYS.has(key) && !mode.excluded.has(key));
      set(out, mode.write(stored), walk(value, sens, [...path, key], mode));
    }
    return out;
  }
  return node;
}

/**
 * Sella los textos y números bajo claves sensibles. `auditId` es el id del
 * registro de auditoría (se genera antes de sellar). Cada valor lleva su propio
 * nonce aleatorio.
 */
export function sealAudit(
  keys: PiiKeyRegistry,
  tenantId: string,
  auditId: string,
  json: Json,
  options: AuditSealOptions = {},
): Json {
  return walk(json, false, [], {
    leaf: (node, sensitive, path) => {
      if (!sensitive || !((typeof node === 'string' && node !== '') || typeof node === 'number')) return undefined;
      const sealed = sealWith(keys, AAD_LABEL.auditField, [tenantId, auditId, pathOf(path)], String(node), {
        version: options.version,
      });
      return { $sealed: sealed.toString('base64') };
    },
    read: (key) => key,
    write: escapeKey,
    excluded: NOT_SENSITIVE[options.entityType ?? ''] ?? new Set<string>(),
  });
}

/**
 * Abre lo sellado. Un sellado que no abre (otra inmobiliaria, otro registro u
 * otra posición, alterado o malformado) queda como `UNREADABLE` y se
 * registra sin el valor (log de error y `onUnreadable`, para el registro de seguridad); sin clave sigue fallando cerrado (503).
 */
export function openAudit(
  keys: PiiKeyRegistry,
  tenantId: string,
  auditId: string,
  json: Json,
  onUnreadable?: (event: UnreadableSealedValue) => void,
  options: AuditOpenOptions = {},
): Json {
  return walk(json, false, [], {
    leaf: (node, sensitive, path) => {
      if (!isSealedValue(node)) {
        const plain = sensitive && ((typeof node === 'string' && node !== '') || typeof node === 'number');
        if (!(options.sealedRow && plain)) return undefined;
        const event = { auditId, tenantId, path: pathOf(path), reason: 'plaintext-in-sealed-row' };
        logger.error(`SECURITY valor en claro en una fila de auditoría sellada ${auditId}, ruta ${event.path}`);
        onUnreadable?.(event);
        return UNREADABLE;
      }
      try {
        return openWith(keys, AAD_LABEL.auditField, [tenantId, auditId, pathOf(path)], Buffer.from(node.$sealed, 'base64'));
      } catch (err) {
        if (!(err instanceof DataIntegrityError)) throw err;
        const event = { auditId, tenantId, path: pathOf(path), reason: err.reason };
        logger.error(`SECURITY valor sellado ilegible en la auditoría ${auditId}, ruta ${event.path} (${err.reason})`);
        onUnreadable?.(event);
        return UNREADABLE;
      }
    },
    read: unescapeKey,
    write: unescapeKey,
    excluded: NOT_SENSITIVE[options.entityType ?? ''] ?? new Set<string>(),
  });
}

/** Si el JSON ya lleva algún valor sellado (`{"$sealed": …}`) a cualquier profundidad. */
export function containsSealed(json: Json): boolean {
  if (isSealedValue(json)) return true;
  if (Array.isArray(json)) return json.some(containsSealed);
  if (isObject(json)) return Object.values(json).some(containsSealed);
  return false;
}
