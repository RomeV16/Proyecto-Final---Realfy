import { type KeyObject, createHmac, createSecretKey, hkdfSync } from 'node:crypto';
import { FileCryptoUsageError } from '../file-crypto/errors';
import { KEY_BYTES } from '../file-crypto/format';
import type { PiiKeyRegistry } from './pii-key-registry';

/**
 * Índice ciego: permite buscar por igualdad un dato cifrado sin descifrarlo.
 * `hex(HMAC-SHA256(K_t, dominio ‖ 0x00 ‖ clave))` truncado a 128 bits (32
 * hexadecimales), con `K_t = HKDF(raíz de la versión, info = inmobiliaria)`. La
 * clave es por inmobiliaria: la misma persona en dos inmobiliarias no se puede
 * cruzar en una copia de la base. El índice se calcula siempre sobre la clave
 * normalizada de `identity-keys.ts`, nunca sobre el texto cargado.
 */

export type BlindDomain = 'cuit' | 'dni' | 'optout';
const DOMAINS: ReadonlySet<string> = new Set<BlindDomain>(['cuit', 'dni', 'optout']);
const HKDF_SALT = Buffer.from('realfy/bidx/v1', 'ascii');
const INDEX_HEX_CHARS = 32;
/** Forma de la clave normalizada de cada dominio (la que devuelve `identity-keys.ts`); otra cosa es texto sin normalizar. */
const KEY_SHAPE: Record<BlindDomain, RegExp> = {
  cuit: /^\d{11}$/,
  dni: /^(?:\d{7,8}|T:\S{6,})$/,
  /** Baja de comunicaciones: `canal:dirección normalizada` (ver `common/messaging/opt-out-key.ts`). */
  optout: /^(?:Email|WhatsApp):\S{3,}$/,
};

/** Clave de índice de una inmobiliaria y una versión, guardada en el registro. */
export function tenantIndexKey(keys: PiiKeyRegistry, tenantId: string, version: number): KeyObject {
  if (!tenantId) throw new FileCryptoUsageError('el índice ciego necesita la inmobiliaria');
  return keys.memo(`bidx/${version}/${tenantId}`, () =>
    createSecretKey(Buffer.from(hkdfSync('sha256', keys.blindIndexRoot(version), HKDF_SALT, tenantId, KEY_BYTES))),
  );
}

/** Índice ciego de una clave normalizada. `version` es la de la inmobiliaria (`tenants.piiIndexKeyVersion`). */
export function bidx(keys: PiiKeyRegistry, tenantId: string, version: number, domain: BlindDomain, key: string): string {
  if (!DOMAINS.has(domain)) throw new FileCryptoUsageError('dominio de índice ciego desconocido');
  if (!key) throw new FileCryptoUsageError('no hay clave para indexar');
  if (!KEY_SHAPE[domain].test(key)) throw new FileCryptoUsageError('la clave de índice tiene que venir normalizada (identity-keys)');
  return createHmac('sha256', tenantIndexKey(keys, tenantId, version))
    .update(`${domain}\0${key}`, 'utf8')
    .digest('hex')
    .slice(0, INDEX_HEX_CHARS);
}
