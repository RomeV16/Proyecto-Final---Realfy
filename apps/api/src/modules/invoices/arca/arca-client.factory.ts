import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { includeDeleted } from '../../../common/prisma/soft-delete';
import { CryptoService } from '../../../common/crypto/crypto.service';
import { WsaaService } from './wsaa/wsaa.service';
import { Wsfev1Client } from './wsfev1-client';
import { certificateMissing, resolveEnvironment } from './arca-environment';
import type { ArcaEnvironmentName } from './arca-environment';
import type { WsfevAuthorizedVoucher } from './wsfev1-client';
import { maskCuit } from '../../../common/logger/redact';

/**
 * ElectronicBilling-compatible binding shape.
 * Matches the subset of AfipSDK's ElectronicBilling API that our code uses.
 */
export interface ElectronicBillingBinding {
  getServerStatus(): Promise<{ AppServer: string; DbServer: string; AuthServer: string }>;
  getLastVoucher(ptoVta: number, cbteTipo: number): Promise<number>;
  /** FECompConsultar: el comprobante autorizado con ese número, o `null` si ARCA no lo tiene. */
  getVoucher(ptoVta: number, cbteTipo: number, numero: number): Promise<WsfevAuthorizedVoucher | null>;
  createVoucher(data: Record<string, unknown>): Promise<{ CAE: string; CAEFchVto: string }>;
  getSalesPoints(): Promise<any[]>;
  getVoucherTypes(): Promise<any[]>;
  getDocumentTypes(): Promise<any[]>;
  getAliquotTypes(): Promise<any[]>;
  getConceptTypes(): Promise<any[]>;
  getCondicionIvaReceptor?: () => Promise<any[]>;
}

/**
 * An ArcaClient instance together with the tenantId that owns it.
 * The `afip` property now exposes an ElectronicBillingBinding instead of AfipSDK.
 */
export interface AfipClient {
  afip: {
    ElectronicBilling: ElectronicBillingBinding;
  };
  tenantId: string;
  issuerId: string;
  issuerCuit: string;
  expiresAt: number; // ms epoch
}

/**
 * Cache entry — short TTL since the TA is now managed by WsaaService separately.
 */
interface CacheEntry {
  client: AfipClient;
  lastUsed: number;
}

const TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE = 64;

/**
 * ArcaClientFactory — resolves ArcaCertificate + ArcaIssuer for a tenant and
 * returns an ElectronicBilling-compatible binding backed by our own WSFEv1 SOAP client.
 *
 * This replaces the previous AfipSDK-based factory. The public API shape is preserved
 * so all callers (ArcaService, ArcaParamCacheService, ArcaTaManager) continue to work.
 *
 * Note: ARCA_MOCK=1 still uses the mock shim (imported from __mocks__) for test isolation.
 */
@Injectable()
export class ArcaClientFactory {
  private readonly logger = new Logger(ArcaClientFactory.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly wsaa: WsaaService,
    private readonly wsfev1: Wsfev1Client,
  ) {}

  /**
   * Get (or create) a live ElectronicBilling binding for a given (tenantId, issuerId) pair.
   *
   * @param tenantId  The agency tenant
   * @param issuerId  The ArcaIssuer whose CUIT is used for WSFEv1 calls
   * @param actor     Identifier for the access log (e.g. "system:emit")
   */
  async getClient(
    tenantId: string,
    issuerId: string,
    actor: string,
    expectedEnvironment?: ArcaEnvironmentName,
  ): Promise<AfipClient> {
    // El ambiente y la fecha del certificado entran en la clave: un cliente armado contra otro ambiente o con el
    // certificado anterior no se reutiliza.
    const { environment, stamp, certificate } = await resolveEnvironment(this.prisma, tenantId);
    // El pedido se armó para un ambiente: si el cliente que corresponde ahora es de otro, no se manda a ningún lado.
    if (expectedEnvironment && expectedEnvironment !== environment) {
      throw new ConflictException({
        error: 'ENVIRONMENT_CHANGED', params: { expected: expectedEnvironment, current: environment },
        message: `The request is for the ${expectedEnvironment} environment but the billing environment is now ${environment}`,
      });
    }
    // El candado de la emisión real se comprueba también acá: un certificado que ya figura en producción (por SQL o de
    // antes del candado) no emite con el servidor sin habilitar.
    if (environment === 'produccion' && process.env['ARCA_PRODUCTION_ENABLED'] !== '1') {
      throw new ConflictException({
        error: 'ARCA_PRODUCTION_DISABLED',
        message:
          'Real emission is not enabled on this server: it is enabled (ARCA_PRODUCTION_ENABLED=1) after the billing is ' +
          'verified in the homologation environment',
      });
    }
    const cacheKey = `${tenantId}:${issuerId}:${environment}:${stamp}`;
    const now = Date.now();

    const cached = this.cache.get(cacheKey);
    if (cached && now < cached.client.expiresAt) {
      cached.lastUsed = now;
      return cached.client;
    }

    if (cached) {
      this.cache.delete(cacheKey);
    }

    // ── ARCA_MOCK=1 fast-path ─────────────────────────────────────────────────
    if (process.env['ARCA_MOCK'] === '1') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { MockAfipConstructor } = require('./__mocks__/afip-mock');
      const mockIssuer = await this.prisma.client.arcaIssuer.findFirst({
        where: { id: issuerId, tenantId, ...includeDeleted() },
      });
      const mockCuit = mockIssuer?.cuit ?? '00-00000000-0';
      const mockInstance = new MockAfipConstructor({
        CUIT: mockCuit,
        production: false,
        numbering: this.simulatorNumbering(tenantId, issuerId),
      });
      const mockClient: AfipClient = {
        afip: mockInstance,
        tenantId,
        issuerId,
        issuerCuit: mockCuit,
        expiresAt: now + TTL_MS,
      };
      this.cache.set(cacheKey, { client: mockClient, lastUsed: now });
      this.logger.debug('Mock client created (ARCA_MOCK=1)', { tenantId, issuerId, mockCuit: maskCuit(mockCuit) });
      return mockClient;
    }

    // El certificado es el mismo que fijó el ambiente de la clave de la caché.
    const cert = certificate;
    if (!cert) {
      throw certificateMissing(tenantId);
    }

    // Load ArcaIssuer. También el dado de baja: el cliente sirve para consultar lo ya emitido; emitir lo frena
    // `ArcaService.resolveIssuer` (ADR-0020).
    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: issuerId, tenantId, ...includeDeleted() },
    });

    if (!issuer) {
      throw new NotFoundException(`ArcaIssuer ${issuerId} not found for tenant ${tenantId}`);
    }

    // Write access log (non-fatal)
    try {
      await this.prisma.client.arcaCertificateAccessLog.create({
        data: {
          tenantId,
          certificateId: cert.id,
          actor,
          reason: `arca-client-factory:getClient:issuerId=${issuerId}`,
        },
      });
    } catch (logErr) {
      this.logger.warn('Failed to write ArcaCertificateAccessLog', { logErr });
    }

    // Get TA from WsaaService (single-flight, cached ~10h, signed with agency cert)
    const ta = await this.wsaa.getTa(tenantId, 'wsfe');

    // Build ElectronicBilling binding
    const binding = this.wsfev1.createBinding(
      issuer.cuit,
      ta,
      cert.isProduction,
    );

    const client: AfipClient = {
      afip: { ElectronicBilling: binding },
      tenantId,
      issuerId,
      issuerCuit: issuer.cuit,
      expiresAt: now + TTL_MS,
    };

    if (this.cache.size >= MAX_CACHE) {
      this._evictLru();
    }

    this.cache.set(cacheKey, { client, lastUsed: now });

    this.logger.debug('WSFEv1 client binding created', {
      tenantId,
      issuerId,
      issuerCuit: maskCuit(issuer.cuit),
      isProduction: cert.isProduction,
    });

    return client;
  }

  /** Lo que el simulador lee de la base: la numeración sigue a lo guardado, no a un contador en memoria. */
  private simulatorNumbering(tenantId: string, issuerId: string) {
    const serie = (puntoDeVenta: number, cbteTipo: number) => ({
      tenantId,
      issuerId,
      puntoDeVenta,
      cbteTipo,
      environment: 'simulado' as const,
    });
    return {
      last: async (ptoVta: number, cbteTipo: number) => {
        const result = await this.prisma.client.comprobante.aggregate({
          where: serie(ptoVta, cbteTipo),
          _max: { numero: true },
        });
        return result._max.numero ?? 0;
      },
      find: async (ptoVta: number, cbteTipo: number, numero: number) => {
        const row = await this.prisma.client.comprobante.findFirst({
          where: { ...serie(ptoVta, cbteTipo), numero },
          select: { cae: true, caeFchVto: true, impTotal: true, docTipo: true, docNro: true, cbteFch: true },
        });
        return row
          ? {
              cae: row.cae,
              caeFchVto: row.caeFchVto.toISOString().slice(0, 10),
              impTotal: row.impTotal.toString(),
              docTipo: row.docTipo,
              docNro: row.docNro,
              cbteFch: row.cbteFch.toISOString().slice(0, 10),
            }
          : null;
      },
    };
  }

  /**
   * Descarta los clientes armados para la inmobiliaria. Se llama al cambiar su
   * certificado o su ambiente: el cliente guarda contra qué URL de ARCA habla.
   */
  invalidate(tenantId: string): void {
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${tenantId}:`)) this.cache.delete(key);
    }
  }

  private _evictLru(): void {
    let lruKey = '';
    let lruTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.lastUsed < lruTime) {
        lruTime = entry.lastUsed;
        lruKey = key;
      }
    }

    if (lruKey) {
      this.cache.delete(lruKey);
      this.logger.debug('Evicted LRU client binding', { key: lruKey });
    }
  }

  /** Kept for backward compat — now a no-op since no PEM in client */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  private _zeroClient(_client: AfipClient): void {
    // No-op: we no longer store PEMs in the client object
  }
}
