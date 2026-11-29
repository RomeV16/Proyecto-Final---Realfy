import { randomBytes } from 'node:crypto';
import {
  AAD_LABEL,
  KEY_BYTES,
  MAX_PLAINTEXT_BYTES,
  encodeAad,
  envelopeHeader,
  gcmDecrypt,
  gcmEncrypt,
  newNonce,
  objectHeader,
  parseEnvelope,
  parseObject,
} from './format';
import { FileCryptoUsageError, FileTooLargeError } from './errors';

/**
 * Cifrado de sobre de un archivo (ADR-0021): cada objeto tiene su propia clave
 * de datos aleatoria, que cifra el contenido una sola vez y se guarda envuelta
 * por la subclave de archivos de la clave maestra activa.
 */

/** A qué registro pertenece un objeto. Cada campo entra en los datos asociados. */
export interface FileCryptoContext {
  /** Inmobiliaria dueña del archivo. */
  tenantId: string;
  /** Identificador del registro del archivo (una fila por objeto). */
  fileId: string;
  /** Para qué es: documento de persona, foto de reclamo, Libro IVA… */
  purpose: string;
  /** Original o miniatura: cada una es un objeto con su propia clave. */
  variant: string;
  /** Tipo de la entidad dueña: persona, contrato, propiedad… */
  ownerType: string;
  /** Identificador de la entidad dueña. */
  ownerId: string;
}

/** Nuevo dueño al volver a envolver: el caso legítimo es la fusión de personas. */
export type FileOwner = Pick<FileCryptoContext, 'ownerType' | 'ownerId'>;

/** De dónde salen las subclaves de archivos. Devuelve copias que quien llama borra. */
export interface FileKeySource {
  activeVersion(): number;
  /** Lanza `FileKeyUnavailableError` si la versión no está configurada. */
  fileKey(version: number): Buffer;
}

export interface SealedFile {
  /** Objeto cifrado, para el almacenamiento. */
  object: Buffer;
  /** Clave de datos envuelta, para la base. */
  envelope: Buffer;
  /** Versión de la clave maestra que envolvió la clave de datos. */
  keyVersion: number;
}

/**
 * El objeto queda atado a la inmobiliaria, al registro, al propósito y a la
 * variante, y a su propia cabecera. El dueño va solo en el sobre: así un cambio
 * legítimo de dueño vuelve a envolver la clave sin recifrar el contenido.
 */
function objectAad(ctx: FileCryptoContext, header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.object, [header, ctx.tenantId, ctx.fileId, ctx.purpose, ctx.variant]);
}

/** El sobre queda atado a la inmobiliaria, al registro, al dueño y a su cabecera (con la versión de clave). */
function envelopeAad(ctx: FileCryptoContext, header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.envelope, [header, ctx.tenantId, ctx.fileId, ctx.ownerType, ctx.ownerId]);
}

function assertContext(ctx: FileCryptoContext): void {
  for (const field of ['tenantId', 'fileId', 'purpose', 'variant', 'ownerType', 'ownerId'] as const) {
    if (typeof ctx?.[field] !== 'string' || ctx[field].length === 0) {
      throw new FileCryptoUsageError(`falta ${field} en el contexto del archivo`);
    }
  }
}

function wrapDataKey(keys: FileKeySource, version: number, dataKey: Buffer, ctx: FileCryptoContext): Buffer {
  const kek = keys.fileKey(version);
  try {
    const header = envelopeHeader(version);
    const nonce = newNonce();
    const { ciphertext, tag } = gcmEncrypt(kek, nonce, envelopeAad(ctx, header), dataKey);
    return Buffer.concat([header, nonce, ciphertext, tag]);
  } finally {
    kek.fill(0);
  }
}

function unwrapDataKey(keys: FileKeySource, envelope: Buffer, ctx: FileCryptoContext): Buffer {
  const parsed = parseEnvelope(envelope);
  const kek = keys.fileKey(parsed.version);
  try {
    return gcmDecrypt(kek, parsed, envelopeAad(ctx, parsed.header));
  } finally {
    kek.fill(0);
  }
}

/** Cifra un contenido con una clave de datos nueva y la envuelve con la versión activa. */
export function sealFile(plaintext: Buffer, ctx: FileCryptoContext, keys: FileKeySource): SealedFile {
  if (!Buffer.isBuffer(plaintext)) throw new FileCryptoUsageError('el contenido tiene que ser un Buffer');
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new FileTooLargeError(MAX_PLAINTEXT_BYTES);
  assertContext(ctx);
  const keyVersion = keys.activeVersion();
  const dataKey = randomBytes(KEY_BYTES);
  try {
    const envelope = wrapDataKey(keys, keyVersion, dataKey, ctx);
    const header = objectHeader();
    const nonce = newNonce();
    const { ciphertext, tag } = gcmEncrypt(dataKey, nonce, objectAad(ctx, header), plaintext);
    return { object: Buffer.concat([header, nonce, ciphertext, tag]), envelope, keyVersion };
  } finally {
    dataKey.fill(0);
  }
}

/**
 * Abre un objeto con su sobre. Falla con `FileIntegrityError` si cualquiera de
 * los dos está mal formado, fue modificado, pertenece a otro registro, a otra
 * inmobiliaria u otro dueño, o la clave de esa versión no es la que lo envolvió;
 * con `FileKeyUnavailableError` si su versión de clave no está configurada.
 */
export function openFile(object: Buffer, envelope: Buffer, ctx: FileCryptoContext, keys: FileKeySource): Buffer {
  assertContext(ctx);
  const parsedObject = parseObject(object);
  const dataKey = unwrapDataKey(keys, envelope, ctx);
  try {
    return gcmDecrypt(dataKey, parsedObject, objectAad(ctx, parsedObject.header));
  } finally {
    dataKey.fill(0);
  }
}

export interface RewrapOptions {
  /** Dueño nuevo; por defecto, el mismo del contexto. */
  owner?: FileOwner;
}

/**
 * Vuelve a envolver la clave de datos de un objeto con la versión activa de la
 * clave maestra, desde la versión que diga su sobre, y opcionalmente para otro
 * dueño, sin tocar el objeto cifrado. Antes de devolver el sobre nuevo lo abre
 * para comprobarlo.
 *
 * El destino es siempre la versión activa, porque es la única cuyo testigo se
 * crea al arrancar: así toda versión que alguna vez envolvió una clave tiene su
 * testigo y una clave equivocada para ella se detecta al arrancar. Para volver
 * a una versión anterior, se la activa.
 */
export function rewrapEnvelope(
  envelope: Buffer,
  ctx: FileCryptoContext,
  keys: FileKeySource,
  options: RewrapOptions = {},
): { envelope: Buffer; keyVersion: number } {
  assertContext(ctx);
  // Solo cambian el dueño y la versión: la inmobiliaria y el registro quedan los del contexto.
  const { owner } = options;
  const target: FileCryptoContext = owner ? { ...ctx, ownerType: owner.ownerType, ownerId: owner.ownerId } : ctx;
  assertContext(target);
  const keyVersion = keys.activeVersion();
  const dataKey = unwrapDataKey(keys, envelope, ctx);
  try {
    const rewrapped = wrapDataKey(keys, keyVersion, dataKey, target);
    // Verificación antes de entregar: el sobre nuevo abre con la clave y el dueño de destino.
    unwrapDataKey(keys, rewrapped, target).fill(0);
    return { envelope: rewrapped, keyVersion };
  } finally {
    dataKey.fill(0);
  }
}
