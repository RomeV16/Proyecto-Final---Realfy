import {
  InternalServerErrorException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * Errores del cifrado de archivos. Hacia afuera cada uno responde solo su código
 * y un mensaje fijo: ninguno lleva la clave, el contenido ni el detalle de por
 * qué falló el descifrado. El motivo interno (`reason`) es para el registro de
 * la API y nunca se copia al cuerpo de la respuesta.
 */

/** Por qué un objeto o un sobre no se pudo abrir. */
export type FileIntegrityReason =
  /** La estructura no es la del formato: largo, marca o versión de formato. */
  | 'malformed'
  /**
   * La etiqueta de autenticación no coincide. Puede ser un byte cambiado, datos
   * asociados de otro registro o una clave equivocada: el algoritmo no permite
   * distinguirlos y el sistema tampoco lo intenta.
   */
  | 'authentication';

export class FileIntegrityError extends InternalServerErrorException {
  constructor(readonly reason: FileIntegrityReason) {
    super({
      error: 'FILE_INTEGRITY_ERROR',
      message: 'El archivo no se pudo verificar y no se entrega.',
    });
    this.name = 'FileIntegrityError';
  }
}

/** Por qué no hay una clave maestra utilizable. */
export type FileKeyUnavailableReason =
  /** No está configurada (o, fuera de producción, se configuró a medias). */
  | 'key-missing'
  /** Está configurada con un formato, largo o versión inválidos. */
  | 'key-invalid'
  /** No abre el testigo guardado en la base: no es la que cifró lo existente. */
  | 'key-mismatch'
  /** La base no respondió al verificar el testigo; se reintenta. */
  | 'unverified'
  /** El sobre pide una versión de clave maestra que no está configurada. */
  | 'version-not-configured';

/**
 * La clave de datos no está lista: ni los archivos ni los campos cifrados se
 * pueden leer o escribir. Hacia afuera es un 503 con un código fijo.
 */
export class DataKeyUnavailableError extends ServiceUnavailableException {
  constructor(
    readonly reason: FileKeyUnavailableReason,
    body: { error: string; message: string } = {
      error: 'DATA_KEY_UNAVAILABLE',
      message: 'Los datos protegidos no están disponibles en este momento.',
    },
  ) {
    super(body);
    this.name = 'DataKeyUnavailableError';
  }
}

/** Mismo error para los archivos, con su código histórico `FILES_KEY_UNAVAILABLE`. */
export class FileKeyUnavailableError extends DataKeyUnavailableError {
  constructor(reason: FileKeyUnavailableReason) {
    super(reason, {
      error: 'FILES_KEY_UNAVAILABLE',
      message: 'Los archivos no están disponibles en este momento.',
    });
    this.name = 'FileKeyUnavailableError';
  }
}

/**
 * Un campo cifrado no se pudo verificar (byte cambiado, otra inmobiliaria, otra
 * tabla, columna o fila, o clave equivocada). Nunca lleva el valor.
 */
export class DataIntegrityError extends InternalServerErrorException {
  constructor(readonly reason: FileIntegrityReason) {
    super({
      error: 'DATA_INTEGRITY_ERROR',
      message: 'Un dato protegido no se pudo verificar y no se entrega.',
    });
    this.name = 'DataIntegrityError';
  }
}

export class FileTooLargeError extends PayloadTooLargeException {
  constructor(readonly limitBytes: number) {
    super({
      error: 'FILE_TOO_LARGE',
      message: 'El archivo supera el tamaño máximo permitido.',
    });
    this.name = 'FileTooLargeError';
  }
}

/**
 * Uso incorrecto de la biblioteca: datos asociados vacíos, demasiado largos o
 * un cambio de inmobiliaria al volver a envolver. Es un error de programación,
 * así que el filtro global lo responde como un 500 genérico.
 */
export class FileCryptoUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileCryptoUsageError';
  }
}
