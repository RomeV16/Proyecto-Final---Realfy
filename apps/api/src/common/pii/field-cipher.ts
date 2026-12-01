import { DataIntegrityError, FileCryptoUsageError, FileIntegrityError } from '../file-crypto/errors';
import {
  AAD_LABEL,
  FIELD_BLOCK_BYTES,
  encodeAad,
  fieldHeader,
  gcmDecrypt,
  gcmEncrypt,
  newNonce,
  parseField,
} from '../file-crypto/format';
import type { PiiKeyRegistry } from './pii-key-registry';

/**
 * Cifrado de un campo de la base (CUIT, DNI, CBU, alias, titular). AES-256-GCM
 * directo con la subclave `fields` de la versión, sin clave de datos por fila:
 * el valor es chico y rotar es volver a cifrar unos pocos bytes.
 *
 * El texto se rellena a un múltiplo de 32 bytes (`largo u16 ‖ valor ‖ ceros`):
 * un DNI de 7 dígitos y uno de 8 dan cifrados del mismo largo. Los datos
 * asociados atan el valor a la inmobiliaria, la tabla, la columna y la fila:
 * copiar un CBU cifrado a otra fila o a otra inmobiliaria hace fallar la lectura.
 */

/** Tope del valor en claro, en bytes de UTF-8. */
export const MAX_FIELD_BYTES = 1024;
const LENGTH_BYTES = 2;

/** Dónde vive un campo: lo que entra en los datos asociados. */
export interface FieldRef {
  tenantId: string;
  table: string;
  column: string;
  rowId: string;
}

export interface SealFieldOptions {
  /** Versión de la clave; por defecto la activa. */
  version?: number;
}

/** Relleno del valor (`largo u16 ‖ valor ‖ ceros`); lo usa también el ayudante de pruebas de vectores. */
export function padField(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > MAX_FIELD_BYTES) throw new FileCryptoUsageError(`un campo cifrado no puede pasar de ${MAX_FIELD_BYTES} bytes`);
  const total = Math.ceil((LENGTH_BYTES + bytes.length) / FIELD_BLOCK_BYTES) * FIELD_BLOCK_BYTES;
  const out = Buffer.alloc(total);
  out.writeUInt16BE(bytes.length, 0);
  bytes.copy(out, LENGTH_BYTES);
  return out;
}

function unpad(padded: Buffer): string {
  const length = padded.readUInt16BE(0);
  const end = LENGTH_BYTES + length;
  if (end > padded.length || padded.subarray(end).some((b) => b !== 0)) throw new DataIntegrityError('malformed');
  return padded.subarray(LENGTH_BYTES, end).toString('utf8');
}

/** Sella con los datos asociados ya armados; lo comparten el campo y el valor de la auditoría. */
export function sealWith(
  keys: PiiKeyRegistry,
  label: string,
  aadFields: ReadonlyArray<string>,
  value: string,
  options: SealFieldOptions = {},
): Buffer {
  const version = options.version ?? keys.activeVersion();
  const key = keys.fieldKey(version);
  const header = fieldHeader(version);
  // El nonce es siempre aleatorio y propio de cada sellado: no hay forma de fijarlo fuera de `pii.testing.ts`.
  const nonce = newNonce();
  const plain = padField(value);
  try {
    const { ciphertext, tag } = gcmEncrypt(key, nonce, encodeAad(label, [...aadFields, header]), plain);
    return Buffer.concat([header, nonce, ciphertext, tag]);
  } finally {
    plain.fill(0);
  }
}

export function openWith(keys: PiiKeyRegistry, label: string, aadFields: ReadonlyArray<string>, sealed: Uint8Array): string {
  let plain: Buffer | undefined;
  try {
    const parsed = parseField(sealed);
    // Una versión mayor que todas las configuradas no es una clave que falta: es un dato manipulado.
    if (keys.ready && parsed.version > keys.highestVersion()) throw new DataIntegrityError('malformed');
    const key = keys.fieldKey(parsed.version);
    plain = gcmDecrypt(key, parsed, encodeAad(label, [...aadFields, parsed.header]));
    return unpad(plain);
  } catch (err) {
    if (err instanceof FileIntegrityError) throw new DataIntegrityError(err.reason);
    throw err;
  } finally {
    plain?.fill(0);
  }
}

const refFields = (ref: FieldRef): string[] => [ref.tenantId, ref.table, ref.column, ref.rowId];

export function sealField(keys: PiiKeyRegistry, ref: FieldRef, value: string, options?: SealFieldOptions): Buffer {
  return sealWith(keys, AAD_LABEL.field, refFields(ref), value, options);
}

export function openField(keys: PiiKeyRegistry, ref: FieldRef, sealed: Uint8Array): string {
  return openWith(keys, AAD_LABEL.field, refFields(ref), sealed);
}

/** Versión de la clave con que se selló un campo, leída de su cabecera (bytes 5 y 6). */
export function fieldKeyVersion(sealed: Uint8Array): number {
  try {
    return parseField(sealed).version;
  } catch (err) {
    if (err instanceof FileIntegrityError) throw new DataIntegrityError(err.reason);
    throw err;
  }
}
