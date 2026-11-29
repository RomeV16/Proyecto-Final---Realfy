import { Injectable } from '@nestjs/common';
import {
  type FileCryptoContext,
  type RewrapOptions,
  type SealedFile,
  openFile,
  rewrapEnvelope,
  sealFile,
} from './envelope';
import { KeyringService } from './keyring.service';

/**
 * Punto de entrada del cifrado de archivos para el resto de la API (ADR-0021).
 * Antes de cada operación exige que la clave maestra esté lista: sin clave, con
 * una clave que no abre el testigo o con una versión faltante, falla cerrado
 * con `FileKeyUnavailableError` (503 `FILES_KEY_UNAVAILABLE`).
 *
 * Todo ocurre en memoria, con un tope de `MAX_PLAINTEXT_BYTES` por archivo.
 */
@Injectable()
export class FileCryptoService {
  constructor(private readonly keyring: KeyringService) {}

  /** Cifra un contenido para guardar: el objeto va al almacenamiento y el sobre a la base. */
  async seal(plaintext: Buffer, ctx: FileCryptoContext): Promise<SealedFile> {
    await this.keyring.assertReady();
    return sealFile(plaintext, ctx, this.keyring);
  }

  /** Devuelve el contenido en claro de un objeto con su sobre, o falla sin entregar nada. */
  async open(object: Buffer, envelope: Buffer, ctx: FileCryptoContext): Promise<Buffer> {
    await this.keyring.assertReady();
    return openFile(object, envelope, ctx, this.keyring);
  }

  /**
   * Vuelve a envolver la clave de datos con la versión activa, y opcionalmente
   * para un dueño nuevo, sin recifrar el objeto. Para la rotación de la clave
   * maestra y para la fusión de personas.
   */
  async rewrap(envelope: Buffer, ctx: FileCryptoContext, options?: RewrapOptions): Promise<{ envelope: Buffer; keyVersion: number }> {
    await this.keyring.assertReady();
    return rewrapEnvelope(envelope, ctx, this.keyring, options);
  }
}
