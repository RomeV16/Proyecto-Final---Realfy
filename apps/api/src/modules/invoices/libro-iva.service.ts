import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { periodKey, todayInAR } from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { AuditService } from '../../common/audit/audit.service';
import { FileService } from '../../common/files/file.service';
import { S3Service } from '../../common/media/s3.service';
import { isSimulated } from './arca/arca-environment';
import type { ArcaEnvironmentName } from './arca/arca-environment';
import { buildLibroIvaExcel } from './libro-iva.builder';
import { libroIvaFileName, libroIvaRange } from './libro-iva.paths';

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ENVIRONMENTS: ArcaEnvironmentName[] = ['simulado', 'homologacion', 'produccion'];

export interface LibroIvaItem {
  id: string;
  period: string;
  issuerId: string | null;
  issuerName: string | null;
  issuerCuit: string | null;
  environment: ArcaEnvironmentName;
  version: number;
  rowCount: number;
  generatedAt: Date;
  presentedAt: Date | null;
  /** Libro anterior al cambio de emisión con reserva: mezclaba emisores y su ambiente no es confiable. */
  legacy: boolean;
  /** Nombre con el que se baja el archivo: fijo y sin datos del cliente. */
  fileName: string;
  /** Archivo cifrado del libro (se abre por `GET /files/:id` o por la descarga del libro); `null` en los libros anteriores. */
  fileId: string | null;
}

export interface GenerateLibroIvaInput {
  period: string;
  issuerId?: string;
  environment?: ArcaEnvironmentName;
  /** Regenerar un libro ya presentado exige confirmarlo de forma explícita. */
  confirmPresented?: boolean;
}

/** El libro de un servidor simulado es el simulado; en el resto, el de producción salvo que se pida otro. */
export function defaultLibroEnvironment(): ArcaEnvironmentName {
  return isSimulated() ? 'simulado' : 'produccion';
}

/**
 * Los libros IVA Ventas: uno por emisor, período y ambiente, con una versión nueva en cada generación (el archivo
 * anterior se conserva). Un libro presentado no lo regenera el proceso automático y a mano se confirma. El
 * archivo se guarda cifrado en el almacén (ADR-0024, propósito `LibroIva`) y sale por la API (autenticado, con el rol de
 * facturación y registrado): el enlace directo al almacenamiento no se entrega. Los libros anteriores conservan su
 * clave en el almacenamiento hasta que se migren (S8) y se siguen bajando por la misma ruta.
 */
@Injectable()
export class LibroIvaService {
  private readonly logger = new Logger(LibroIvaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly s3: S3Service,
    private readonly files: FileService,
  ) {}

  private assertPeriod(period: string) {
    if (!PERIOD_RE.test(period)) {
      throw new BadRequestException({ error: 'INVALID_PERIOD', message: 'period must be YYYY-MM' });
    }
  }

  async list(): Promise<LibroIvaItem[]> {
    const rows = await this.prisma.client.libroIvaExport.findMany({
      include: { issuer: { select: { businessName: true, cuit: true } } },
      orderBy: [{ period: 'desc' }, { generatedAt: 'desc' }],
    });
    return rows.map((r: any) => this.toItem(r));
  }

  /** Genera el libro del período: uno por emisor con comprobantes, cada uno como una versión nueva. */
  async generate(input: GenerateLibroIvaInput): Promise<LibroIvaItem[]> {
    this.assertPeriod(input.period);
    if (input.period > periodKey(todayInAR())) {
      throw new BadRequestException({ error: 'PERIOD_IN_FUTURE', message: 'The period has not started yet' });
    }
    const environment = input.environment ?? defaultLibroEnvironment();
    if (!ENVIRONMENTS.includes(environment)) {
      throw new BadRequestException({ error: 'INVALID_ENVIRONMENT', message: 'environment is not valid' });
    }
    const tenantId = this.tenantContext.getTenantId()!;
    const created = await this.generateForPeriod(tenantId, input.period, {
      environment,
      issuerId: input.issuerId,
      skipPresented: false,
      confirmPresented: input.confirmPresented === true,
    });
    if (created.length === 0) {
      throw new UnprocessableEntityException({
        error: 'LIBRO_IVA_EMPTY',
        message: 'There are no vouchers emitted in this period',
      });
    }
    for (const item of created) {
      await this.audit.record(this.prisma.client, {
        action: 'CREATE',
        entity: 'LibroIvaExport',
        entityId: item.id,
        after: { period: item.period, version: item.version, rowCount: item.rowCount, environment },
        metadata: { operation: item.replacedPresented ? 'libro-iva-regenerate-presented' : item.version > 1 ? 'libro-iva-regenerate' : 'libro-iva-generate' },
      });
    }
    return created;
  }

  /**
   * Arma y guarda los libros de un período. Con `skipPresented` (el proceso automático) un emisor cuyo libro ya se
   * presentó se saltea; a mano, regenerarlo exige `confirmPresented`.
   */
  async generateForPeriod(
    tenantId: string,
    period: string,
    options: {
      environment: ArcaEnvironmentName;
      issuerId?: string;
      skipPresented: boolean;
      confirmPresented?: boolean;
    },
  ): Promise<Array<LibroIvaItem & { replacedPresented: boolean }>> {
    const { from, to } = libroIvaRange(period);
    const dateFilter = { gte: from, lte: to };
    const base = { status: 'Emitido' as const, environment: options.environment, cbteFch: dateFilter };

    const issuers: Array<{ issuerId: string }> = options.issuerId
      ? [{ issuerId: options.issuerId }]
      : await this.prisma.client.comprobante.findMany({
          where: base,
          select: { issuerId: true },
          distinct: ['issuerId'],
          orderBy: { issuerId: 'asc' },
        });

    const out: Array<LibroIvaItem & { replacedPresented: boolean }> = [];
    for (const { issuerId } of issuers) {
      const vouchers = await this.prisma.client.comprobante.findMany({
        where: { ...base, issuerId },
        include: { issuer: { select: { cuit: true, businessName: true } } },
        orderBy: [{ cbteTipo: 'asc' }, { puntoDeVenta: 'asc' }, { numero: 'asc' }],
      });
      if (vouchers.length === 0) continue;

      const latest = await this.prisma.client.libroIvaExport.findFirst({
        where: { issuerId, period, environment: options.environment, legacy: false },
        orderBy: { version: 'desc' },
      });
      const presented = Boolean(latest?.presentedAt);
      if (presented && options.skipPresented) {
        this.logger.log(`Libro IVA ${period} of issuer ${issuerId} is already presented: not regenerated`);
        continue;
      }
      if (presented && !options.confirmPresented) {
        throw new ConflictException({
          error: 'LIBRO_IVA_PRESENTED',
          message: 'This book was already presented: confirm to generate a new version',
        });
      }

      const issuer = vouchers[0].issuer;
      const buffer = await buildLibroIvaExcel(vouchers as any[], period, {
        environment: options.environment,
        issuerLabel: issuer?.businessName,
      });
      // Dos generaciones simultáneas del mismo libro: la que pierde la carrera por la versión toma la siguiente (cada
      // versión tiene su propio archivo, así que no se pisan).
      let version = (latest?.version ?? 0) + 1;
      let row: any = null;
      for (let tryNumber = 0; tryNumber < 5 && !row; tryNumber++) {
        const stored = await this.files.store({
          purpose: 'LibroIva',
          ownerId: tenantId,
          content: buffer,
          originalName: libroIvaFileName(period, issuer?.cuit ?? null, version, options.environment),
        });
        try {
          row = await this.prisma.client.libroIvaExport.create({
            data: {
              tenantId,
              issuerId,
              period,
              environment: options.environment,
              version,
              rowCount: vouchers.length,
              fileId: stored.id,
              generatedAt: new Date(),
            },
            include: { issuer: { select: { businessName: true, cuit: true } } },
          });
        } catch (err: any) {
          // El archivo ya guardado queda sin libro: se elimina (el almacén conserva la fila hasta la purga).
          await this.files.remove(stored.id).catch(() => this.logger.warn(`Quedó un archivo de libro sin fila (archivo=${stored.id})`));
          if (err?.code !== 'P2002') throw err;
          const newest = await this.prisma.client.libroIvaExport.findFirst({
            where: { issuerId, period, environment: options.environment },
            orderBy: { version: 'desc' },
          });
          version = Math.max(version, newest?.version ?? 0) + 1;
        }
      }
      if (!row) throw new ConflictException({ error: 'LIBRO_IVA_BUSY', message: 'The book is being generated by someone else: retry' });
      this.logger.log(`LibroIVA generated tenantId=${tenantId} issuer=${issuerId} period=${period} v${version} rows=${vouchers.length}`);
      out.push({ ...this.toItem(row), replacedPresented: presented });
    }
    return out;
  }

  /** Marca el libro como presentado: desde ahí el proceso automático no lo regenera. */
  async present(id: string): Promise<LibroIvaItem> {
    const row = await this.requireRow(id);
    if (row.presentedAt) return this.toItem(row);
    const userId = this.tenantContext.getUserId() ?? null;
    const updated = await this.prisma.client.libroIvaExport.update({
      where: { id },
      data: { presentedAt: new Date(), presentedById: userId },
      include: { issuer: { select: { businessName: true, cuit: true } } },
    });
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'LibroIvaExport',
      entityId: id,
      before: { presentedAt: null },
      after: { presentedAt: updated.presentedAt },
      metadata: { operation: 'libro-iva-present', period: row.period, version: row.version },
    });
    return this.toItem(updated);
  }

  /**
   * Qué entregar de una versión: el archivo cifrado (que abre `FileAccessService`, con su rol, su política y su
   * registro) o, en un libro anterior al almacén, el contenido que se lee de la clave guardada.
   */
  async locate(id: string): Promise<{ row: any; fileId: string | null; fileName: string }> {
    const row = await this.requireRow(id);
    if (!row.fileId && !row.s3Key) {
      throw new NotFoundException({ error: 'LIBRO_IVA_NOT_FOUND', message: 'The book was not found' });
    }
    return { row, fileId: row.fileId ?? null, fileName: this.fileNameOf(row) };
  }

  /** El contenido de un libro anterior al almacén cifrado. */
  async readLegacy(row: { s3Key: string | null }): Promise<Buffer> {
    return this.s3.getObject(row.s3Key as string);
  }

  /** Deja registrado quién lo bajó. */
  async recordDownload(row: { id: string; period: string; version: number; rowCount: number }): Promise<void> {
    // El enum de la bitácora no tiene "lectura": la descarga queda como un registro creado.
    await this.audit.record(this.prisma.client, {
      action: 'CREATE',
      entity: 'LibroIvaExport',
      entityId: row.id,
      metadata: { operation: 'libro-iva-download', period: row.period, version: row.version, rowCount: row.rowCount },
    });
  }

  private async requireRow(id: string) {
    const row = await this.prisma.client.libroIvaExport.findFirst({
      where: { id },
      include: { issuer: { select: { businessName: true, cuit: true } } },
    });
    if (!row) {
      throw new NotFoundException({ error: 'LIBRO_IVA_NOT_FOUND', message: 'The book was not found' });
    }
    return row;
  }

  private fileNameOf(row: any): string {
    return libroIvaFileName(row.period, row.issuer?.cuit ?? null, row.version, row.environment);
  }

  private toItem(row: any): LibroIvaItem {
    return {
      id: row.id,
      period: row.period,
      issuerId: row.issuerId ?? null,
      issuerName: row.issuer?.businessName ?? null,
      issuerCuit: row.issuer?.cuit ?? null,
      environment: row.environment,
      version: row.version,
      rowCount: row.rowCount,
      generatedAt: row.generatedAt,
      presentedAt: row.presentedAt ?? null,
      legacy: Boolean(row.legacy),
      fileName: this.fileNameOf(row),
      fileId: row.fileId ?? null,
    };
  }
}
