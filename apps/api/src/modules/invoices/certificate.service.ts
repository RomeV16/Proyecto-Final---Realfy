import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as forge from 'node-forge';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, onlyDeleted, restoreData, softDeleteData } from '../../common/prisma/soft-delete';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { ArcaClientFactory } from './arca/arca-client.factory';
import { WsaaService } from './arca/wsaa/wsaa.service';
import { dayParam } from '../../common/errors/error-params';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CertificateMetadata {
  id: string;
  tenantId: string;
  commonName: string;
  notBefore: Date;
  notAfter: Date;
  isProduction: boolean;
  isActive: boolean;
  /** `false` en los certificados guardados sin clave de datos propia: no se pueden usar y hay que volver a subirlos. */
  keyReadable: boolean;
  daysUntilExpiry: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface UploadCertificateInput {
  /** PEM-encoded certificate */
  certPem: string;
  /** PEM-encoded private key */
  keyPem: string;
  /** Sin él, reemplazar un certificado conserva su ambiente (y subir el primero es homologación). */
  isProduction?: boolean;
}

/** Estado del ambiente de facturación, sin ningún dato del certificado. */
export interface BillingEnvironment {
  /** `ARCA_MOCK=1`: se factura contra un simulador y nada llega a ARCA. */
  simulated: boolean;
  hasCertificate: boolean;
  /** `null` si no hay certificado cargado. */
  isProduction: boolean | null;
  /**
   * `false`: la clave privada del certificado guardado no se puede leer (un certificado cargado antes de que la clave tuviera su
   * propia clave de datos) y hay que volver a subirlo; `null` sin certificado. Es un sí o no, nada del certificado.
   */
  keyReadable: boolean | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** CUIT del titular de un certificado de ARCA: viene como `CUIT 20123456789` en `serialNumber`. */
function cuitOf(cert: forge.pki.Certificate): string | null {
  // `getField('serialNumber')` no lo encuentra: forge solo busca por sigla u OID.
  const field = cert.subject.attributes.find((a) => a.type === '2.5.4.5' || a.name === 'serialNumber');
  const raw = field?.value as string | undefined;
  const digits = raw?.replace(/\D/g, '') ?? '';
  return digits.length === 11 ? digits : null;
}

const digitsOnly = (value: string) => value.replace(/\D/g, '');

/**
 * La emisión real se habilita con `ARCA_PRODUCTION_ENABLED=1` en el servidor, después de verificar la facturación en
 * homologación con un certificado real: hasta entonces ningún certificado puede quedar en producción.
 */
export function productionEnabled(): boolean {
  return process.env['ARCA_PRODUCTION_ENABLED'] === '1';
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class CertificateService {
  private readonly logger = new Logger(CertificateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly cryptoService: CryptoService,
    private readonly audit: AuditService,
    private readonly clientFactory: ArcaClientFactory,
    private readonly wsaa: WsaaService,
  ) {}

  /** Actor que queda en el registro de accesos: la persona que hizo el cambio. */
  private actor(): string {
    const userId = this.tenantContext.getUserId();
    return userId ? `user:${userId}` : 'system';
  }

  /** El cliente de ARCA y el ticket de acceso se arman con el certificado y su ambiente: hay que descartarlos al cambiarlos. */
  private dropCachedAccess(tenantId: string) {
    this.clientFactory.invalidate(tenantId);
    this.wsaa.invalidateAll(tenantId);
  }

  private assertProductionAllowed() {
    if (!productionEnabled()) {
      throw new ConflictException({
        error: 'ARCA_PRODUCTION_DISABLED',
        message:
          'Real emission is not enabled on this server: it is enabled (ARCA_PRODUCTION_ENABLED=1) after the billing is ' +
          'verified in the homologation environment',
      });
    }
  }

  /**
   * Cambiar de ambiente o quitar el certificado se rechaza mientras haya emisiones sin resolver DEL AMBIENTE QUE SE
   * ABANDONA, que son las que todavía se pueden consultar con su cliente. Un intento simulado nunca traba el paso a
   * homologación o a producción: se cierra contra la base (el simulador numera desde ella) o lo cierra un Admin.
   */
  private async assertNoUnresolved(tenantId: string, abandoned: 'homologacion' | 'produccion') {
    const count = await this.prisma.client.emissionAttempt.count({
      where: { tenantId, environment: abandoned, status: { in: ['EnCurso', 'SinGuardar'] } },
    });
    if (count > 0) {
      throw new ConflictException({
        error: 'UNRESOLVED_ATTEMPTS', params: { count },
        message: `There are ${count} emission attempt(s) waiting to be resolved: resolve them before changing the certificate environment or removing the certificate`,
        count,
      });
    }
  }

  /**
   * Un certificado en producción lleva el CUIT de su titular y es el de un emisor activo: uno ajeno firmaría comprobantes
   * reales que no son de la inmobiliaria. Los mismos controles en la subida y en el cambio de ambiente.
   */
  private async assertProductionCertificate(tenantId: string, certCuit: string | null) {
    if (!certCuit) {
      throw new BadRequestException({
        error: 'CERTIFICATE_CUIT_REQUIRED',
        message: 'A production certificate must carry the CUIT of its holder in the subject',
      });
    }
    const issuers = await this.prisma.client.arcaIssuer.findMany({
      where: { tenantId, isActive: true },
      select: { cuit: true },
    });
    if (!issuers.some((i: { cuit: string }) => digitsOnly(i.cuit) === certCuit)) {
      throw new BadRequestException({
        error: 'CERTIFICATE_CUIT_MISMATCH',
        message: 'The CUIT of the certificate does not match any active issuer',
      });
    }
  }

  // ─── Upload / replace ─────────────────────────────────────────────────────

  async uploadCertificate(input: UploadCertificateInput): Promise<CertificateMetadata> {
    const tenantId = this.tenantContext.getTenantId()!;

    // Validate it's real X.509
    let cert: forge.pki.Certificate;
    try {
      cert = forge.pki.certificateFromPem(input.certPem);
    } catch (err) {
      throw new BadRequestException({
        error: 'INVALID_CERTIFICATE',
        message: 'certPem is not a valid X.509 PEM certificate',
      });
    }

    // Validate private key PEM
    let privateKey: forge.pki.PrivateKey;
    try {
      privateKey = forge.pki.privateKeyFromPem(input.keyPem);
    } catch (err) {
      throw new BadRequestException({
        error: 'INVALID_PRIVATE_KEY',
        message: 'keyPem is not a valid PEM private key',
      });
    }

    // La clave tiene que ser la del certificado: con otra, ARCA rechaza cada firma.
    const publicKey = cert.publicKey as forge.pki.rsa.PublicKey;
    const rsaKey = privateKey as forge.pki.rsa.PrivateKey;
    if (!publicKey?.n || !rsaKey?.n || publicKey.n.compareTo(rsaKey.n) !== 0 || publicKey.e.compareTo(rsaKey.e) !== 0) {
      throw new BadRequestException({
        error: 'KEY_CERTIFICATE_MISMATCH',
        message: 'The private key does not belong to the certificate',
      });
    }

    const commonName = (cert.subject.getField('CN')?.value as string) ?? '';
    const notBefore = cert.validity.notBefore;
    const notAfter = cert.validity.notAfter;

    // Vigencia
    const now = new Date();
    if (notAfter.getTime() < now.getTime()) {
      throw new BadRequestException({
        error: 'CERTIFICATE_EXPIRED', params: { expiredDate: dayParam(notAfter) },
        message: `The certificate expired on ${notAfter.toISOString().slice(0, 10)}`,
      });
    }
    if (notBefore.getTime() > now.getTime()) {
      throw new BadRequestException({
        error: 'CERTIFICATE_NOT_YET_VALID', params: { validFromDate: dayParam(notBefore) },
        message: `The certificate is valid from ${notBefore.toISOString().slice(0, 10)}`,
      });
    }

    const existing = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId },
    });
    // Reemplazar conserva el ambiente salvo que se pida otro de forma explícita.
    const isProduction = input.isProduction ?? existing?.isProduction ?? false;

    // El certificado es de la inmobiliaria: su CUIT tiene que ser el de su emisor propio.
    const certCuit = cuitOf(cert);
    if (certCuit) {
      const own = await this.prisma.client.arcaIssuer.findFirst({
        where: { tenantId, isSelf: true, isActive: true },
        select: { cuit: true },
      });
      if (own && digitsOnly(own.cuit) !== certCuit) {
        throw new BadRequestException({
          error: 'CERTIFICATE_CUIT_MISMATCH',
          message: 'The CUIT of the certificate does not match the CUIT of the own issuer',
        });
      }
    }
    // Ningún certificado queda en producción sin que el servidor lo habilite, y con los controles del titular.
    if (isProduction) {
      this.assertProductionAllowed();
      await this.assertProductionCertificate(tenantId, certCuit);
    }
    // Cambiar de ambiente al reemplazar es un cambio de ambiente: no con emisiones sin resolver.
    if (existing && existing.isProduction !== isProduction) await this.assertNoUnresolved(tenantId, existing.isProduction ? 'produccion' : 'homologacion');

    // Encrypt cert + key
    const certBuf = Buffer.from(input.certPem, 'utf8');
    const keyBuf = Buffer.from(input.keyPem, 'utf8');

    // Cada cifrado genera su propia clave de datos: la del certificado va en `dekWrapped` y la de la clave
    // privada en `keyDekWrapped`. Sin guardar esta última, la clave no se podría volver a leer.
    const certBlob = await this.cryptoService.encrypt(certBuf);
    const keyBlob = await this.cryptoService.encrypt(keyBuf);

    const certData: any = {
      commonName,
      notBefore,
      notAfter,
      isProduction,
      isActive: true,
      certEncrypted: certBlob.ciphertext,
      keyEncrypted: keyBlob.ciphertext,
      dekWrapped: certBlob.dek_wrapped,
      keyDekWrapped: keyBlob.dek_wrapped,
      kekVersion: 1,
    };

    // Uno por inmobiliaria (único completo): el eliminado se reutiliza y vuelve a estar vivo (ADR-0020). Su ambiente
    // no cuenta: un certificado nuevo sobre uno eliminado arranca en homologación salvo que se pida otro.
    const deleted = existing
      ? null
      : await this.prisma.client.arcaCertificate.findFirst({ where: { tenantId, ...onlyDeleted() }, select: { id: true } });

    let row: any;
    if (existing) {
      row = await this.prisma.client.arcaCertificate.update({
        where: { id: existing.id },
        data: certData,
      });
    } else if (deleted) {
      row = await this.prisma.client.arcaCertificate.update({
        where: { id: deleted.id, ...includeDeleted() },
        data: { ...certData, ...restoreData() },
      });
    } else {
      row = await this.prisma.client.arcaCertificate.create({
        data: { tenantId, ...certData },
      });
    }

    // El anterior deja de usarse: nada del cliente ni del ticket de acceso viejo se reutiliza.
    this.dropCachedAccess(tenantId);

    const replaced = Boolean(existing);
    await this.recordAccess(tenantId, row.id, replaced ? 'certificate:replaced' : 'certificate:uploaded');
    await this.audit.record(this.prisma.client, {
      action: replaced ? 'UPDATE' : 'CREATE',
      entity: 'ArcaCertificate',
      entityId: row.id,
      before: existing
        ? { commonName: existing.commonName, notAfter: existing.notAfter, isProduction: existing.isProduction }
        : undefined,
      after: { commonName, notAfter, isProduction },
      metadata: { operation: replaced ? 'certificate-replace' : 'certificate-upload' },
    });

    this.logger.log('Certificate uploaded', { tenantId, commonName, isProduction, replaced });

    return this.toMetadata(row);
  }

  // ─── Ambiente (homologación o producción) ─────────────────────────────────

  async setEnvironment(isProduction: boolean): Promise<CertificateMetadata & { simulated: boolean }> {
    const tenantId = this.tenantContext.getTenantId()!;
    const row = await this.prisma.client.arcaCertificate.findFirst({ where: { tenantId } });
    if (!row) {
      throw new NotFoundException({ error: 'CERT_NOT_FOUND', message: 'No certificate found for tenant' });
    }

    if (isProduction && !row.keyDekWrapped) {
      throw new BadRequestException({
        error: 'CERT_KEY_UNREADABLE',
        message: 'The stored private key cannot be read: upload the certificate and its key again',
      });
    }
    if (row.isProduction !== isProduction) {
      await this.assertNoUnresolved(tenantId, row.isProduction ? 'produccion' : 'homologacion');
      if (isProduction) {
        this.assertProductionAllowed();
        // Los mismos controles que la subida: el CUIT del titular sale del certificado guardado.
        const pem = (
          await this.cryptoService.decrypt({ ciphertext: Buffer.from(row.certEncrypted), dek_wrapped: Buffer.from(row.dekWrapped) })
        ).toString('utf8');
        let certCuit: string | null = null;
        try {
          certCuit = cuitOf(forge.pki.certificateFromPem(pem));
        } catch {
          certCuit = null;
        }
        await this.assertProductionCertificate(tenantId, certCuit);
      }
      const updated = await this.prisma.client.arcaCertificate.update({
        where: { id: row.id },
        data: { isProduction },
      });
      this.dropCachedAccess(tenantId);
      await this.recordAccess(tenantId, row.id, `certificate:environment:${isProduction ? 'production' : 'homologation'}`);
      await this.audit.record(this.prisma.client, {
        action: 'UPDATE',
        entity: 'ArcaCertificate',
        entityId: row.id,
        before: { isProduction: row.isProduction },
        after: { isProduction },
        metadata: { operation: 'certificate-environment', simulated: this.simulated() },
      });
      this.logger.warn('Certificate environment changed', { tenantId, isProduction });
      return { ...this.toMetadata(updated), simulated: this.simulated() };
    }
    return { ...this.toMetadata(row), simulated: this.simulated() };
  }

  /** `ARCA_MOCK=1`: el servidor factura contra un simulador, sea cual sea el ambiente del certificado. */
  simulated(): boolean {
    return process.env['ARCA_MOCK'] === '1';
  }

  /** Lo que cualquiera que vea facturas puede saber del ambiente: nada del certificado. */
  async getEnvironment(): Promise<BillingEnvironment> {
    const tenantId = this.tenantContext.getTenantId()!;
    const row = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId },
      select: { isProduction: true, keyDekWrapped: true },
    });
    return {
      simulated: this.simulated(),
      hasCertificate: Boolean(row),
      isProduction: row ? row.isProduction : null,
      keyReadable: row ? Boolean(row.keyDekWrapped) : null,
    };
  }

  // ─── Metadata (no key material) ──────────────────────────────────────────

  async getCertificateMetadata(): Promise<CertificateMetadata | null> {
    const tenantId = this.tenantContext.getTenantId()!;

    const row = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId },
    });

    if (!row) return null;

    return this.toMetadata(row);
  }

  // ─── Delete ───────────────────────────────────────────────────────────────

  async deleteCertificate(force = false): Promise<void> {
    const tenantId = this.tenantContext.getTenantId()!;

    const row = await this.prisma.client.arcaCertificate.findFirst({
      where: { tenantId },
    });
    if (!row) {
      throw new NotFoundException({ error: 'CERT_NOT_FOUND', message: 'No certificate found for tenant' });
    }

    await this.assertNoUnresolved(tenantId, row.isProduction ? 'produccion' : 'homologacion');
    if (!force) {
      // Block if any issuers are Active
      const activeIssuerCount = await this.prisma.client.arcaIssuer.count({
        where: { tenantId, isActive: true, delegationStatus: 'Active' },
      });
      if (activeIssuerCount > 0) {
        throw new BadRequestException({
          error: 'CERT_IN_USE', params: { count: activeIssuerCount },
          message: `Cannot delete certificate: ${activeIssuerCount} issuer(s) have Active delegation. Pass ?force=true to override.`,
        });
      }
    }

    // Eliminación lógica (ADR-0020): la fila queda con nombre, vigencia, quién y cuándo, y su registro de accesos
    // sigue; el material cifrado (certificado, clave privada y sus claves de datos) se vacía, porque una clave
    // privada eliminada no se conserva. Subir otro certificado reutiliza la fila.
    await this.prisma.client.$transaction(async (tx: any) => {
      const empty = Buffer.alloc(0);
      await tx.arcaCertificate.update({
        where: { id: row.id },
        data: {
          ...softDeleteData(this.tenantContext.getUserId()),
          certEncrypted: empty,
          keyEncrypted: empty,
          dekWrapped: empty,
          keyDekWrapped: null,
        },
      });
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'ArcaCertificate',
        entityId: row.id,
        before: { commonName: row.commonName, notAfter: row.notAfter, isProduction: row.isProduction },
        metadata: { operation: 'certificate-delete', force },
      });
    });
    this.dropCachedAccess(tenantId);
    await this.recordAccess(tenantId, row.id, 'certificate:deleted');
    this.logger.log('Certificate deleted', { tenantId, certId: row.id, force });
  }

  // ─── Helper ───────────────────────────────────────────────────────────────

  /** Deja en el registro de accesos quién cambió el certificado y qué hizo. */
  private async recordAccess(tenantId: string, certificateId: string, reason: string) {
    try {
      await this.prisma.client.arcaCertificateAccessLog.create({
        data: { tenantId, certificateId, actor: this.actor(), reason },
      });
    } catch (err) {
      this.logger.warn(`Failed to write ArcaCertificateAccessLog: ${(err as Error).message}`);
    }
  }

  private toMetadata(row: any): CertificateMetadata {
    const now = new Date();
    const daysUntilExpiry = Math.floor(
      (new Date(row.notAfter).getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
    );

    return {
      id: row.id,
      tenantId: row.tenantId,
      commonName: row.commonName,
      notBefore: row.notBefore,
      notAfter: row.notAfter,
      isProduction: row.isProduction,
      isActive: row.isActive,
      keyReadable: Boolean(row.keyDekWrapped),
      daysUntilExpiry,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
