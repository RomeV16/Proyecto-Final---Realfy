import { randomBytes } from 'node:crypto';
import {
  AAD_LABEL,
  KEY_BYTES,
  MAX_NAME_BYTES,
  MAX_PLAINTEXT_BYTES,
  asBytes,
  encodeAad,
  envelopeHeader,
  gcmDecrypt,
  gcmEncrypt,
  nameHeader,
  newNonce,
  objectHeader,
  parseEnvelope,
  parseName,
  parseObject,
} from './format';
import { FileCryptoUsageError, FileTooLargeError } from './errors';

/**
 * Cifrado de sobre de un archivo (ADR-0021): cada objeto tiene su propia clave
 * de datos aleatoria, que cifra el contenido una sola vez y se guarda envuelta
 * por la subclave de archivos de la clave maestra activa.
 */

/**
 * Valores cerrados de los datos asociados. Un valor nuevo se agrega al final;
 * cambiar o quitar uno deja ilegibles los objetos que lo usaron.
 */
export const FILE_PURPOSES = ['PersonDocument', 'ContractDocument', 'PropertyPhoto', 'TicketPhoto', 'LibroIva', 'BillPdf'] as const;
export const FILE_VARIANTS = ['Original', 'Miniatura'] as const;
export const FILE_OWNER_TYPES = ['Person', 'Contract', 'Property', 'Ticket', 'Tenant', 'BillDocument'] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];
export type FileVariant = (typeof FILE_VARIANTS)[number];
export type FileOwnerType = (typeof FILE_OWNER_TYPES)[number];

/** A qué registro pertenece un objeto. Cada campo entra en los datos asociados. */
export interface FileCryptoContext {
  /** Inmobiliaria dueña del archivo. */
  tenantId: string;
  /** Identificador del registro del archivo (una fila por objeto). */
  fileId: string;
  /** Para qué es: documento de persona, foto de reclamo, Libro IVA… */
  purpose: FilePurpose;
  /** Original o miniatura: cada una es un objeto con su propia clave. */
  variant: FileVariant;
  /** Tipo de la entidad dueña. */
  ownerType: FileOwnerType;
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

/**
 * Resultado de cifrar. La versión de clave maestra no se devuelve aparte: vive en
 * la cabecera del sobre (`envelopeKeyVersion`) y no hace falta otra columna.
 */
export interface SealedFile {
  /** Objeto cifrado, para el almacenamiento. */
  object: Buffer;
  /** Clave de datos envuelta, para la base. */
  envelope: Buffer;
  /** Nombre original cifrado con la misma clave de datos, para la base; solo si se pidió. */
  name?: Buffer;
}

export interface SealOptions {
  /** Nombre original para mostrar (ya saneado). Se cifra con la clave de datos del archivo. */
  name?: string;
}

/**
 * El objeto queda atado a la inmobiliaria, al registro, al propósito y a la
 * variante, y a su propia cabecera. El dueño va solo en el sobre: así un cambio
 * legítimo de dueño vuelve a envolver la clave sin recifrar el contenido.
 */
function objectAad(ctx: FileCryptoContext, header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.object, [header, ctx.tenantId, ctx.fileId, ctx.purpose, ctx.variant]);
}

/**
 * El nombre queda atado a la inmobiliaria, al registro, al propósito y a la variante, como el objeto, con su propia
 * etiqueta de dominio y su propia marca: no se puede leer como contenido, pasar a otro archivo ni mostrarse si alguien
 * con escritura en la base le cambia el propósito (por ejemplo, de documento a foto, que lee todo el personal). No
 * lleva el dueño, por la misma razón que el objeto.
 */
function nameAad(ctx: FileCryptoContext, header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.name, [header, ctx.tenantId, ctx.fileId, ctx.purpose, ctx.variant]);
}

function nameBytes(name: string): Buffer {
  const bytes = typeof name === 'string' ? Buffer.from(name, 'utf8') : Buffer.alloc(0);
  if (bytes.length === 0 || bytes.length > MAX_NAME_BYTES) {
    throw new FileCryptoUsageError(`el nombre original tiene que tener entre 1 y ${MAX_NAME_BYTES} bytes`);
  }
  return bytes;
}

/** El sobre queda atado a la inmobiliaria, al registro, al dueño y a su cabecera (con la versión de clave). */
function envelopeAad(ctx: FileCryptoContext, header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.envelope, [header, ctx.tenantId, ctx.fileId, ctx.ownerType, ctx.ownerId]);
}

const CLOSED_VALUES: Array<[keyof FileCryptoContext, ReadonlyArray<string>]> = [
  ['purpose', FILE_PURPOSES],
  ['variant', FILE_VARIANTS],
  ['ownerType', FILE_OWNER_TYPES],
];

/** Los tipos son uniones cerradas, pero los valores pueden venir de la base: se comprueban también al ejecutar. */
function assertContext(ctx: FileCryptoContext): void {
  for (const field of ['tenantId', 'fileId', 'purpose', 'variant', 'ownerType', 'ownerId'] as const) {
    if (typeof ctx?.[field] !== 'string' || ctx[field].length === 0) {
      throw new FileCryptoUsageError(`falta ${field} en el contexto del archivo`);
    }
  }
  for (const [field, allowed] of CLOSED_VALUES) {
    if (!allowed.includes(ctx[field])) throw new FileCryptoUsageError(`${field} no es un valor conocido`);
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

function unwrapDataKey(keys: FileKeySource, envelope: Uint8Array, ctx: FileCryptoContext): { dataKey: Buffer; version: number } {
  const parsed = parseEnvelope(envelope);
  const kek = keys.fileKey(parsed.version);
  try {
    return { dataKey: gcmDecrypt(kek, parsed, envelopeAad(ctx, parsed.header)), version: parsed.version };
  } finally {
    kek.fill(0);
  }
}

/**
 * Cifra un contenido con una clave de datos nueva y la envuelve con la versión activa. Con `options.name`, cifra
 * también el nombre original con la misma clave de datos (nonce propio), así volver a envolver la clave no lo toca.
 */
export function sealFile(
  content: Uint8Array,
  ctx: FileCryptoContext,
  keys: FileKeySource,
  options: SealOptions = {},
): SealedFile {
  const plaintext = asBytes(content, 'el contenido');
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new FileTooLargeError(MAX_PLAINTEXT_BYTES);
  assertContext(ctx);
  const plainName = options.name === undefined ? undefined : nameBytes(options.name);
  const dataKey = randomBytes(KEY_BYTES);
  try {
    const envelope = wrapDataKey(keys, keys.activeVersion(), dataKey, ctx);
    const header = objectHeader();
    const nonce = newNonce();
    const { ciphertext, tag } = gcmEncrypt(dataKey, nonce, objectAad(ctx, header), plaintext);
    const sealed: SealedFile = { object: Buffer.concat([header, nonce, ciphertext, tag]), envelope };
    if (plainName) {
      const nHeader = nameHeader();
      const nNonce = newNonce();
      const encName = gcmEncrypt(dataKey, nNonce, nameAad(ctx, nHeader), plainName);
      sealed.name = Buffer.concat([nHeader, nNonce, encName.ciphertext, encName.tag]);
    }
    return sealed;
  } finally {
    dataKey.fill(0);
  }
}

/**
 * Abre el nombre original de un archivo con su sobre. Falla como `openFile`: `FileIntegrityError` si el nombre o el
 * sobre están mal formados, fueron modificados o son de otro registro, inmobiliaria o dueño.
 */
export function openFileName(sealedName: Uint8Array, envelope: Uint8Array, ctx: FileCryptoContext, keys: FileKeySource): string {
  assertContext(ctx);
  const parsedName = parseName(sealedName);
  const { dataKey } = unwrapDataKey(keys, envelope, ctx);
  try {
    return gcmDecrypt(dataKey, parsedName, nameAad(ctx, parsedName.header)).toString('utf8');
  } finally {
    dataKey.fill(0);
  }
}

/**
 * Abre un objeto con su sobre. Acepta `Buffer` o `Uint8Array` (como llegan los
 * campos `Bytes` de Prisma). Falla con `FileIntegrityError` si cualquiera de los
 * dos está mal formado, fue modificado, pertenece a otro registro, a otra
 * inmobiliaria u otro dueño, o la clave de esa versión no es la que lo envolvió;
 * con `FileKeyUnavailableError` si su versión de clave no está configurada.
 *
 * No garantiza frescura: un par objeto y sobre anterior del mismo archivo, con
 * el mismo contexto, sigue abriendo (ADR-0021).
 */
export function openFile(object: Uint8Array, envelope: Uint8Array, ctx: FileCryptoContext, keys: FileKeySource): Buffer {
  assertContext(ctx);
  const parsedObject = parseObject(object);
  const { dataKey } = unwrapDataKey(keys, envelope, ctx);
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

export interface RewrapResult {
  /** Sobre a guardar. Si `changed` es falso, es el mismo que se recibió. */
  envelope: Buffer;
  /** El sobre recibido, para la condición de la escritura (comparar e intercambiar). */
  previous: Buffer;
  /** Falso si el sobre ya estaba en la versión activa y el dueño no cambia: no hay nada que escribir. */
  changed: boolean;
}

/**
 * Vuelve a envolver la clave de datos de un objeto con la versión activa de la
 * clave maestra, desde la versión que diga su sobre, y opcionalmente para otro
 * dueño, sin tocar el objeto cifrado. Siempre abre el sobre recibido con el
 * contexto dado (así un contexto equivocado falla aunque no haya nada que
 * cambiar) y, si escribe uno nuevo, lo abre antes de devolverlo.
 *
 * El destino es siempre la versión activa, porque es la única cuyo testigo se
 * crea al arrancar: así toda versión que alguna vez envolvió una clave tiene su
 * testigo y una clave equivocada para ella se detecta al arrancar. Para volver
 * a una versión anterior, se la activa.
 *
 * **Contrato de escritura** (esta función no escribe nada):
 *
 * - Si `changed` es falso, no se escribe.
 * - Si no, se escribe con comparar e intercambiar sobre el sobre leído:
 *   `UPDATE … SET <sobre> = $nuevo WHERE id = $id AND <sobre> = $previous`, y se
 *   comprueba que afectó exactamente una fila. Si afectó cero, otro proceso
 *   cambió el sobre entre la lectura y la escritura: se vuelve a leer y se
 *   reintenta, nunca se pisa. Sin esa condición, una rotación que leyó el sobre
 *   viejo mientras una fusión cambiaba el dueño guardaría un sobre para el dueño
 *   anterior y el archivo quedaría ilegible.
 * - Un cambio de dueño escribe el dueño nuevo y el sobre nuevo en la misma
 *   transacción y con la misma condición: el dueño de la fila y el del sobre
 *   nunca pueden quedar distintos.
 */
export function rewrapEnvelope(
  envelope: Uint8Array,
  ctx: FileCryptoContext,
  keys: FileKeySource,
  options: RewrapOptions = {},
): RewrapResult {
  assertContext(ctx);
  const previous = asBytes(envelope, 'el sobre');
  // Solo cambian el dueño y la versión: la inmobiliaria y el registro quedan los del contexto.
  const { owner } = options;
  const target: FileCryptoContext = owner ? { ...ctx, ownerType: owner.ownerType, ownerId: owner.ownerId } : ctx;
  assertContext(target);
  const ownerChanges = target.ownerType !== ctx.ownerType || target.ownerId !== ctx.ownerId;
  const activeVersion = keys.activeVersion();
  const { dataKey, version } = unwrapDataKey(keys, previous, ctx);
  try {
    if (version === activeVersion && !ownerChanges) return { envelope: previous, previous, changed: false };
    const rewrapped = wrapDataKey(keys, activeVersion, dataKey, target);
    // Verificación antes de entregar: el sobre nuevo abre con la clave y el dueño de destino.
    unwrapDataKey(keys, rewrapped, target).dataKey.fill(0);
    return { envelope: rewrapped, previous, changed: true };
  } finally {
    dataKey.fill(0);
  }
}
