import { type KeyObject, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { FileCryptoUsageError, FileIntegrityError } from './errors';

/**
 * Formatos binarios del cifrado de sobre (ADR-0021). Todos usan AES-256-GCM con
 * nonce aleatorio de 96 bits y etiqueta de 128 bits, y todos empiezan con una
 * marca de cuatro letras y un byte de versión de formato: un formato nuevo se
 * suma con otro valor de ese byte sin migrar lo existente.
 *
 * Objeto cifrado (lo que va al almacenamiento):
 *
 *   0   4  marca "RFYF"
 *   4   1  formato 0x01 (AES-256-GCM en un solo bloque, en memoria)
 *   5  12  nonce
 *  17   n  texto cifrado (n = largo del contenido, de 0 a MAX_PLAINTEXT_BYTES)
 *  17+n 16 etiqueta
 *
 * Sobre (la clave de datos envuelta, que va a la base):
 *
 *   0   4  marca "RFYK"
 *   4   1  formato 0x01
 *   5   2  versión de la clave maestra, entero sin signo big-endian (1 a 65535)
 *   7  12  nonce
 *  19  32  clave de datos cifrada
 *  51  16  etiqueta                                   (67 bytes en total)
 *
 * Testigo (un valor conocido cifrado con cada versión de la clave maestra):
 *
 *   0   4  marca "RFYC"
 *   4   1  formato 0x01
 *   5   2  versión de la clave maestra
 *   7  12  nonce
 *  19  32  CANARY_PLAINTEXT cifrado
 *  51  16  etiqueta                                   (67 bytes en total)
 *
 * Nombre original (va a la base, cifrado con la clave de datos del archivo):
 *
 *   0   4  marca "RFYN"
 *   4   1  formato 0x01
 *   5  12  nonce
 *  17   n  nombre en UTF-8 cifrado (n de 1 a MAX_NAME_BYTES)
 *  17+n 16 etiqueta
 *
 * Campo cifrado (un dato personal en una columna `bytea`, ver `common/pii`):
 *
 *   0   4  marca "RFYV"
 *   4   1  formato 0x01
 *   5   2  versión de la clave maestra
 *   7  12  nonce
 *  19   n  texto cifrado del valor con relleno (n múltiplo de 32, de 32 en adelante)
 *  19+n 16 etiqueta
 *
 * La cabecera de cada estructura (todo lo anterior al nonce) entra en los datos
 * asociados, así que cambiar la versión de formato o la de la clave maestra
 * invalida la etiqueta aunque el parseo la acepte.
 */

export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_BYTES = 32;
const ALGORITHM = 'aes-256-gcm';

/**
 * Tope del contenido en claro. El cifrado es en memoria y de una sola pasada: el
 * archivo ya llega entero en memoria desde la subida, y los topes de subida son
 * 10 MB para imágenes y 15 MB para PDF. Un contenido mayor se rechaza antes de
 * cifrar; para archivos más grandes haría falta un formato por partes (0x02).
 */
export const MAX_PLAINTEXT_BYTES = 15 * 1024 * 1024;

const FORMAT_V1 = 0x01;

const OBJECT_MAGIC = Buffer.from('RFYF', 'ascii');
const OBJECT_HEADER_BYTES = OBJECT_MAGIC.length + 1;
export const OBJECT_OVERHEAD_BYTES = OBJECT_HEADER_BYTES + NONCE_BYTES + TAG_BYTES;

const ENVELOPE_MAGIC = Buffer.from('RFYK', 'ascii');
const ENVELOPE_HEADER_BYTES = ENVELOPE_MAGIC.length + 1 + 2;
export const ENVELOPE_BYTES = ENVELOPE_HEADER_BYTES + NONCE_BYTES + KEY_BYTES + TAG_BYTES;

const CANARY_MAGIC = Buffer.from('RFYC', 'ascii');
const CANARY_HEADER_BYTES = CANARY_MAGIC.length + 1 + 2;
/** Valor conocido del testigo: 32 bytes ASCII, sin nada secreto. */
export const CANARY_PLAINTEXT = Buffer.from('realfy/key-check/v1/known-value.', 'ascii');
export const CANARY_BYTES = CANARY_HEADER_BYTES + NONCE_BYTES + CANARY_PLAINTEXT.length + TAG_BYTES;

const NAME_MAGIC = Buffer.from('RFYN', 'ascii');
const NAME_HEADER_BYTES = NAME_MAGIC.length + 1;
export const NAME_OVERHEAD_BYTES = NAME_HEADER_BYTES + NONCE_BYTES + TAG_BYTES;
/** Tope del nombre original en UTF-8. Quien sube lo sanea antes (120 caracteres). */
export const MAX_NAME_BYTES = 1024;

/** Etiquetas de dominio de los datos asociados: separan un uso de otro. */
export const AAD_LABEL = {
  object: 'realfy/file/v1',
  envelope: 'realfy/dek/v1',
  canary: 'realfy/key-check/v1',
  name: 'realfy/name/v1',
  field: 'realfy/field/v1',
  auditField: 'realfy/audit-field/v1',
} as const;

const MIN_KEY_VERSION = 1;
export const MAX_KEY_VERSION = 0xffff;
/** Largo máximo, en bytes, de cada campo de los datos asociados. */
export const MAX_AAD_FIELD_BYTES = 255;
/** Los campos de texto son ASCII imprimible: su codificación a bytes es única. */
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/**
 * Datos asociados: la etiqueta de dominio y cada campo, en orden, precedidos por
 * su largo en dos bytes big-endian. A diferencia de unir con un separador, esta
 * codificación es inyectiva aunque un campo contenga el separador: dos listas de
 * campos distintas nunca producen los mismos bytes.
 *
 * Los campos de texto tienen que ser ASCII imprimible. Una cadena de JavaScript
 * con un sustituto UTF-16 suelto se codifica en UTF-8 como U+FFFD, así que dos
 * cadenas distintas darían los mismos bytes; con ASCII eso no puede pasar.
 */
export function encodeAad(label: string, fields: ReadonlyArray<string | Buffer>): Buffer {
  const parts: Buffer[] = [];
  for (const field of [label, ...fields]) {
    if (typeof field === 'string' && field.length > 0 && !PRINTABLE_ASCII.test(field)) {
      throw new FileCryptoUsageError('los campos de texto de los datos asociados tienen que ser ASCII imprimible');
    }
    const bytes = typeof field === 'string' ? Buffer.from(field, 'ascii') : field;
    if (bytes.length === 0 || bytes.length > MAX_AAD_FIELD_BYTES) {
      throw new FileCryptoUsageError(
        `cada campo de los datos asociados tiene que tener entre 1 y ${MAX_AAD_FIELD_BYTES} bytes`,
      );
    }
    const length = Buffer.alloc(2);
    length.writeUInt16BE(bytes.length);
    parts.push(length, bytes);
  }
  return Buffer.concat(parts);
}

export function assertKeyVersion(version: number): void {
  if (!Number.isInteger(version) || version < MIN_KEY_VERSION || version > MAX_KEY_VERSION) {
    throw new FileCryptoUsageError(
      `la versión de la clave maestra tiene que ser un entero entre ${MIN_KEY_VERSION} y ${MAX_KEY_VERSION}`,
    );
  }
}

function versionedHeader(magic: Buffer, version: number): Buffer {
  assertKeyVersion(version);
  const header = Buffer.alloc(magic.length + 3);
  magic.copy(header, 0);
  header.writeUInt8(FORMAT_V1, magic.length);
  header.writeUInt16BE(version, magic.length + 1);
  return header;
}

export function objectHeader(): Buffer {
  return Buffer.concat([OBJECT_MAGIC, Buffer.from([FORMAT_V1])]);
}

export function nameHeader(): Buffer {
  return Buffer.concat([NAME_MAGIC, Buffer.from([FORMAT_V1])]);
}

/** Valor de un campo cifrado (`RFYV`, ver `common/pii/field-cipher.ts`): marca, formato y versión de la clave. */
export const fieldHeader = (version: number): Buffer => versionedHeader(Buffer.from('RFYV', 'ascii'), version);

export const envelopeHeader = (version: number): Buffer => versionedHeader(ENVELOPE_MAGIC, version);
export const canaryHeader = (version: number): Buffer => versionedHeader(CANARY_MAGIC, version);

/** Partes de una estructura ya validada por su parser. */
export interface ParsedSealed {
  header: Buffer;
  nonce: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
}

export interface ParsedVersioned extends ParsedSealed {
  version: number;
}

/**
 * Los campos `Bytes` de Prisma llegan como `Uint8Array`, no como `Buffer`. Se
 * aceptan los dos: el `Uint8Array` se envuelve en un `Buffer` sobre la misma
 * memoria, sin copiar. Cualquier otro tipo es un error de uso, distinto de un
 * error de integridad: el problema está en quien llama, no en los datos.
 */
export function asBytes(value: Uint8Array, what: string): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new FileCryptoUsageError(`${what} tiene que ser un Buffer o un Uint8Array`);
}

function startsWith(buf: Buffer, magic: Buffer): boolean {
  return buf.length >= magic.length && buf.subarray(0, magic.length).equals(magic);
}

/**
 * Parseo estricto del objeto cifrado: marca exacta, formato conocido y largo
 * entre el mínimo (contenido vacío) y el tope. No hay bytes opcionales ni de
 * relleno, así que cualquier byte de más o de menos es un error.
 */
export function parseObject(input: Uint8Array): ParsedSealed {
  const object = asBytes(input, 'el objeto cifrado');
  if (object.length < OBJECT_OVERHEAD_BYTES) throw new FileIntegrityError('malformed');
  if (object.length > OBJECT_OVERHEAD_BYTES + MAX_PLAINTEXT_BYTES) throw new FileIntegrityError('malformed');
  if (!startsWith(object, OBJECT_MAGIC)) throw new FileIntegrityError('malformed');
  if (object[OBJECT_MAGIC.length] !== FORMAT_V1) throw new FileIntegrityError('malformed');
  const nonceEnd = OBJECT_HEADER_BYTES + NONCE_BYTES;
  const tagStart = object.length - TAG_BYTES;
  return {
    header: object.subarray(0, OBJECT_HEADER_BYTES),
    nonce: object.subarray(OBJECT_HEADER_BYTES, nonceEnd),
    ciphertext: object.subarray(nonceEnd, tagStart),
    tag: object.subarray(tagStart),
  };
}

/**
 * Parseo estricto del nombre cifrado: marca exacta, formato conocido y entre 1 y
 * `MAX_NAME_BYTES` bytes de nombre. Un nombre vacío nunca se cifra.
 */
export function parseName(input: Uint8Array): ParsedSealed {
  const name = asBytes(input, 'el nombre cifrado');
  if (name.length <= NAME_OVERHEAD_BYTES || name.length > NAME_OVERHEAD_BYTES + MAX_NAME_BYTES) {
    throw new FileIntegrityError('malformed');
  }
  if (!startsWith(name, NAME_MAGIC)) throw new FileIntegrityError('malformed');
  if (name[NAME_MAGIC.length] !== FORMAT_V1) throw new FileIntegrityError('malformed');
  const nonceEnd = NAME_HEADER_BYTES + NONCE_BYTES;
  const tagStart = name.length - TAG_BYTES;
  return {
    header: name.subarray(0, NAME_HEADER_BYTES),
    nonce: name.subarray(NAME_HEADER_BYTES, nonceEnd),
    ciphertext: name.subarray(nonceEnd, tagStart),
    tag: name.subarray(tagStart),
  };
}

function parseFixedVersioned(buf: Buffer, magic: Buffer, totalBytes: number, bodyBytes: number): ParsedVersioned {
  if (buf.length !== totalBytes) throw new FileIntegrityError('malformed');
  if (!startsWith(buf, magic)) throw new FileIntegrityError('malformed');
  if (buf[magic.length] !== FORMAT_V1) throw new FileIntegrityError('malformed');
  const version = buf.readUInt16BE(magic.length + 1);
  if (version < MIN_KEY_VERSION) throw new FileIntegrityError('malformed');
  const headerBytes = magic.length + 3;
  const nonceEnd = headerBytes + NONCE_BYTES;
  const bodyEnd = nonceEnd + bodyBytes;
  return {
    version,
    header: buf.subarray(0, headerBytes),
    nonce: buf.subarray(headerBytes, nonceEnd),
    ciphertext: buf.subarray(nonceEnd, bodyEnd),
    tag: buf.subarray(bodyEnd),
  };
}

/** Parseo estricto del sobre: exactamente 67 bytes con marca, formato y versión válidos. */
export function parseEnvelope(envelope: Uint8Array): ParsedVersioned {
  return parseFixedVersioned(asBytes(envelope, 'el sobre'), ENVELOPE_MAGIC, ENVELOPE_BYTES, KEY_BYTES);
}

/** Parseo estricto del testigo: exactamente 67 bytes con marca, formato y versión válidos. */
export function parseCanary(canary: Uint8Array): ParsedVersioned {
  return parseFixedVersioned(asBytes(canary, 'el testigo'), CANARY_MAGIC, CANARY_BYTES, CANARY_PLAINTEXT.length);
}

/**
 * Versión de clave maestra con que se envolvió un sobre, leída de su cabecera
 * (bytes 5 y 6) sin abrirlo. Es la única fuente de esa versión: guardarla además
 * en una columna aparte permitiría que las dos se desalineen. En SQL, sobre una
 * columna `bytea`: `get_byte(sobre, 5) * 256 + get_byte(sobre, 6)`.
 */
export function envelopeKeyVersion(envelope: Uint8Array): number {
  return parseEnvelope(envelope).version;
}

/** Bloque de relleno de un campo cifrado: el largo del texto cifrado es siempre un múltiplo de este. */
export const FIELD_BLOCK_BYTES = 32;
/** Tope del cuerpo cifrado de un campo: un valor de 1024 bytes más su largo, redondeado al bloque. Algo mayor es malformado sin descifrarlo. */
export const MAX_FIELD_BODY_BYTES = Math.ceil((2 + 1024) / FIELD_BLOCK_BYTES) * FIELD_BLOCK_BYTES;

/**
 * Parseo estricto de un campo cifrado: marca, formato, versión y un texto
 * cifrado cuyo largo es un múltiplo de `FIELD_BLOCK_BYTES`, de al menos uno.
 */
export function parseField(input: Uint8Array): ParsedVersioned {
  const buf = asBytes(input, 'el campo cifrado');
  const magic = Buffer.from('RFYV', 'ascii');
  const headerBytes = magic.length + 3;
  const bodyStart = headerBytes + NONCE_BYTES;
  const body = buf.length - bodyStart - TAG_BYTES;
  if (body < FIELD_BLOCK_BYTES || body % FIELD_BLOCK_BYTES !== 0) throw new FileIntegrityError('malformed');
  if (body > MAX_FIELD_BODY_BYTES) throw new FileIntegrityError('malformed');
  if (!startsWith(buf, magic) || buf[magic.length] !== FORMAT_V1) throw new FileIntegrityError('malformed');
  const version = buf.readUInt16BE(magic.length + 1);
  if (version < MIN_KEY_VERSION) throw new FileIntegrityError('malformed');
  return {
    version,
    header: buf.subarray(0, headerBytes),
    nonce: buf.subarray(headerBytes, bodyStart),
    ciphertext: buf.subarray(bodyStart, bodyStart + body),
    tag: buf.subarray(bodyStart + body),
  };
}

export function newNonce(): Buffer {
  return randomBytes(NONCE_BYTES);
}

/** AES-256-GCM de una pasada. Devuelve el texto cifrado y la etiqueta por separado. */
export function gcmEncrypt(key: Buffer | KeyObject, nonce: Buffer, aad: Buffer, plaintext: Buffer): { ciphertext: Buffer; tag: Buffer } {
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ciphertext = cipher.update(plaintext);
  // En GCM `final()` no produce bytes: cierra el cálculo de la etiqueta.
  cipher.final();
  return { ciphertext, tag: cipher.getAuthTag() };
}

/**
 * Descifrado AES-256-GCM. `authTagLength` fijo impide que Node acepte una
 * etiqueta truncada. Lo descifrado antes de verificar la etiqueta se borra si
 * la verificación falla, y solo se devuelve contenido autenticado.
 */
export function gcmDecrypt(key: Buffer | KeyObject, parsed: ParsedSealed, aad: Buffer): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, parsed.nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(parsed.tag);
  const plaintext = decipher.update(parsed.ciphertext);
  try {
    // En GCM `final()` no produce bytes: solo verifica la etiqueta.
    decipher.final();
    return plaintext;
  } catch {
    plaintext.fill(0);
    throw new FileIntegrityError('authentication');
  }
}
