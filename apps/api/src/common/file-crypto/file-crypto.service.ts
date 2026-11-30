import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../tenant/tenant-context.service';
import {
  type FileCryptoContext,
  type RewrapOptions,
  type RewrapResult,
  type SealOptions,
  type SealedFile,
  openFile,
  openFileName,
  rewrapEnvelope,
  sealFile,
} from './envelope';
import { FileCryptoUsageError } from './errors';
import { KeyringService } from './keyring.service';

/** Qué archivo es, sin la inmobiliaria: esa sale del contexto del pedido. */
export type FileRef = Omit<FileCryptoContext, 'tenantId'>;

/** Operaciones de cifrado atadas a una inmobiliaria ya resuelta. */
export interface TenantFileCrypto {
  seal(content: Uint8Array, ref: FileRef, options?: SealOptions): Promise<SealedFile>;
  open(object: Uint8Array, envelope: Uint8Array, ref: FileRef): Promise<Buffer>;
  /** Nombre original cifrado con la clave de datos del archivo (`SealOptions.name`). */
  openName(name: Uint8Array, envelope: Uint8Array, ref: FileRef): Promise<string>;
  /** Ver el contrato de escritura de `rewrapEnvelope`: comparar e intercambiar sobre `previous`. */
  rewrap(envelope: Uint8Array, ref: FileRef, options?: RewrapOptions): Promise<RewrapResult>;
}

/**
 * Punto de entrada del cifrado de archivos para el resto de la API (ADR-0021).
 * Antes de cada operación exige que la clave maestra esté lista: sin clave, con
 * una clave que no abre el testigo o con una versión faltante, falla cerrado
 * con `FileKeyUnavailableError` (503 `FILES_KEY_UNAVAILABLE`).
 *
 * La inmobiliaria de los datos asociados es la del pedido en curso (la misma que
 * usa el filtro de Prisma), nunca un dato que el llamador saque de la fila: así
 * una fila de otra inmobiliaria no se puede abrir ni escribir por error. Para
 * procesos sin pedido (un script de migración, un proceso programado) está
 * `forTenantWithoutRequest`, que recibe la inmobiliaria de forma explícita.
 *
 * Todo ocurre en memoria, con un tope de `MAX_PLAINTEXT_BYTES` por archivo.
 */
@Injectable()
export class FileCryptoService implements TenantFileCrypto {
  constructor(
    private readonly keyring: KeyringService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async seal(content: Uint8Array, ref: FileRef, options?: SealOptions): Promise<SealedFile> {
    return this.bound(this.requestTenant()).seal(content, ref, options);
  }

  async open(object: Uint8Array, envelope: Uint8Array, ref: FileRef): Promise<Buffer> {
    return this.bound(this.requestTenant()).open(object, envelope, ref);
  }

  async openName(name: Uint8Array, envelope: Uint8Array, ref: FileRef): Promise<string> {
    return this.bound(this.requestTenant()).openName(name, envelope, ref);
  }

  async rewrap(envelope: Uint8Array, ref: FileRef, options?: RewrapOptions): Promise<RewrapResult> {
    return this.bound(this.requestTenant()).rewrap(envelope, ref, options);
  }

  /**
   * Solo para procesos que corren fuera de un pedido y ya resolvieron la
   * inmobiliaria por su cuenta. Dentro de un pedido se usan `seal`, `open` y
   * `rewrap`, que la toman del contexto.
   */
  forTenantWithoutRequest(tenantId: string): TenantFileCrypto {
    return this.bound(tenantId);
  }

  private requestTenant(): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) {
      throw new FileCryptoUsageError('no hay inmobiliaria en el contexto del pedido; fuera de un pedido, usar forTenantWithoutRequest');
    }
    return tenantId;
  }

  private bound(tenantId: string): TenantFileCrypto {
    const ctx = (ref: FileRef): FileCryptoContext => ({ ...ref, tenantId });
    return {
      seal: async (content, ref, options) => {
        await this.keyring.assertReady();
        return sealFile(content, ctx(ref), this.keyring, options);
      },
      open: async (object, envelope, ref) => {
        await this.keyring.assertReady();
        return openFile(object, envelope, ctx(ref), this.keyring);
      },
      openName: async (name, envelope, ref) => {
        await this.keyring.assertReady();
        return openFileName(name, envelope, ctx(ref), this.keyring);
      },
      rewrap: async (envelope, ref, options) => {
        await this.keyring.assertReady();
        return rewrapEnvelope(envelope, ctx(ref), this.keyring, options);
      },
    };
  }
}
