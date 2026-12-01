import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, restoreData, softDeleteData } from '../../common/prisma/soft-delete';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { FiscalCondition, cuitDigits, isValidCuit } from '@realfy/shared';
import type {
  IssuerCreateDto,
  IssuerUpdateDto,
  PuntoDeVentaCreateDto,
} from '@realfy/shared';
import { maskCuit } from '../../common/logger/redact';

// ─── Service ──────────────────────────────────────────────────────────────────

/** Como lo guarda y lo manda a ARCA: once dígitos, con o sin guiones (sin puntos ni espacios). */
const ISSUER_CUIT_FORMAT = /^\d{2}-?\d{8}-?\d$/;

@Injectable()
export class IssuersService {
  private readonly logger = new Logger(IssuersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  // ─── Issuers ──────────────────────────────────────────────────────────────

  async listIssuers() {
    const tenantId = this.tenantContext.getTenantId()!;

    return this.prisma.client.arcaIssuer.findMany({
      where: { tenantId, isActive: true },
      include: { puntosDeVenta: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createIssuer(data: IssuerCreateDto, personId: string | null = null) {
    const tenantId = this.tenantContext.getTenantId()!;

    // Validate CUIT checksum
    if (!ISSUER_CUIT_FORMAT.test(data.cuit) || !isValidCuit(data.cuit)) {
      throw new BadRequestException({
        error: 'INVALID_CUIT', params: { cuit: data.cuit },
        message: `CUIT ${data.cuit} failed checksum validation`,
      });
    }

    // Unique CUIT per tenant. El único es completo: un emisor dado de baja con ese CUIT se reactiva (ADR-0020).
    const existing = await this.prisma.client.arcaIssuer.findFirst({
      where: { tenantId, cuit: data.cuit, ...includeDeleted() },
    });
    if (existing && (existing.isActive || existing.personId || personId)) {
      throw new ConflictException({
        error: 'ISSUER_CUIT_DUPLICATE', params: { cuit: data.cuit },
        message: `An issuer with CUIT ${data.cuit} already exists for this tenant`,
      });
    }
    if (existing) {
      // Dar de alta otra vez un emisor dado de baja reutiliza su fila: sus comprobantes siguen vinculados.
      const reactivated = await this.prisma.client.arcaIssuer.update({
        where: { id: existing.id, ...includeDeleted() },
        data: {
          ...restoreData(),
          isActive: true,
          businessName: data.businessName,
          fiscalCondition: data.fiscalCondition as FiscalCondition,
          ingresosBrutos: data.ingresosBrutos ?? null,
          activityStartDate: data.activityStartDate ?? null,
          businessAddress: data.businessAddress ?? null,
          delegationStatus: 'Pending',
          delegationLastError: null,
        },
        include: { puntosDeVenta: true },
      });
      this.logger.log('ArcaIssuer reactivated', { tenantId, issuerId: reactivated.id, cuit: maskCuit(reactivated.cuit) });
      return reactivated;
    }

    // Auto-flag isSelf if CUIT matches tenant.cuit
    const tenant = await this.prisma.client.tenant.findFirst({
      where: { id: tenantId },
    });
    // Un emisor delegado de un locador nunca es el propio de la inmobiliaria.
    const isSelf = !personId && tenant ? (tenant as any).cuit === data.cuit : false;

    const issuer = await this.prisma.client.arcaIssuer.create({
      data: {
        tenantId,
        cuit: data.cuit,
        businessName: data.businessName,
        fiscalCondition: data.fiscalCondition as FiscalCondition,
        ingresosBrutos: data.ingresosBrutos ?? null,
        activityStartDate: data.activityStartDate ?? null,
        businessAddress: data.businessAddress ?? null,
        isSelf,
        personId,
      },
      include: { puntosDeVenta: true },
    });

    this.logger.log('ArcaIssuer created', { tenantId, issuerId: issuer.id, cuit: maskCuit(issuer.cuit), isSelf });

    return issuer;
  }

  async updateIssuer(id: string, data: IssuerUpdateDto) {
    const tenantId = this.tenantContext.getTenantId()!;

    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id, tenantId },
    });
    if (!issuer) {
      throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `Issuer ${id} not found` });
    }

    if (data.cuit !== undefined && cuitDigits(data.cuit) !== cuitDigits(issuer.cuit)) {
      if (!ISSUER_CUIT_FORMAT.test(data.cuit) || !isValidCuit(data.cuit)) {
        throw new BadRequestException({ error: 'INVALID_CUIT', params: { cuit: data.cuit }, message: `CUIT ${data.cuit} failed checksum validation` });
      }
      // El CUIT identifica al emisor ante ARCA y en cada comprobante emitido: con comprobantes (o intentos de
      // emisión) no se cambia; se da de alta otro emisor.
      const [comprobantes, attempts] = await Promise.all([
        this.prisma.client.comprobante.count({ where: { issuerId: id } }),
        this.prisma.client.emissionAttempt.count({ where: { issuerId: id } }),
      ]);
      if (comprobantes + attempts > 0) {
        throw new ConflictException({
          error: 'ISSUER_CUIT_LOCKED',
          message: 'The CUIT of an issuer with vouchers cannot be changed: create another issuer',
        });
      }
    }

    return this.prisma.client.arcaIssuer.update({
      where: { id },
      data: {
        ...(data.cuit !== undefined ? { cuit: data.cuit } : {}),
        ...(data.businessName !== undefined ? { businessName: data.businessName } : {}),
        ...(data.fiscalCondition !== undefined ? { fiscalCondition: data.fiscalCondition as FiscalCondition } : {}),
        ...(data.ingresosBrutos !== undefined ? { ingresosBrutos: data.ingresosBrutos } : {}),
        ...(data.activityStartDate !== undefined ? { activityStartDate: data.activityStartDate } : {}),
        ...(data.businessAddress !== undefined ? { businessAddress: data.businessAddress } : {}),
      },
      include: { puntosDeVenta: true },
    });
  }

  async deleteIssuer(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id, tenantId },
    });
    if (!issuer) {
      throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `Issuer ${id} not found` });
    }

    // Un emisor con comprobantes no se da de baja (CP-1922): los comprobantes lo nombran y la baja lo sacaría de la
    // emisión de sus notas de crédito. Sin ellos se elimina en forma lógica (ADR-0020), con `isActive = false` por la
    // escritura doble; dar de alta otra vez el mismo CUIT reactiva la fila.
    const comprobanteCount = await this.prisma.client.comprobante.count({
      where: { issuerId: id },
    });
    if (comprobanteCount > 0) {
      throw new BadRequestException({
        error: 'ISSUER_HAS_COMPROBANTES', params: { count: comprobanteCount },
        message: `Cannot delete issuer ${id}: ${comprobanteCount} comprobantes reference it`,
      });
    }
    // Un intento en curso (o autorizado y sin guardar) termina en un comprobante de este emisor: se espera a que se
    // resuelva, como el cambio de CUIT.
    const pendingAttempts = await this.prisma.client.emissionAttempt.count({
      where: { issuerId: id, status: { in: ['EnCurso', 'SinGuardar'] } },
    });
    if (pendingAttempts > 0) {
      throw new ConflictException({
        error: 'ISSUER_HAS_PENDING_EMISSIONS',
        message: `Cannot delete issuer ${id}: ${pendingAttempts} emissions are still being resolved`,
        count: pendingAttempts,
      });
    }

    return this.prisma.client.arcaIssuer.update({
      where: { id },
      data: { ...softDeleteData(this.tenantContext.getUserId()), isActive: false },
    });
  }

  // ─── Puntos de Venta ─────────────────────────────────────────────────────

  async listPdv(issuerId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: issuerId, tenantId },
    });
    if (!issuer) {
      throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `Issuer ${issuerId} not found` });
    }

    return this.prisma.client.arcaPuntoDeVenta.findMany({
      where: { issuerId, tenantId },
      orderBy: { number: 'asc' },
    });
  }

  async createPdv(issuerId: string, data: PuntoDeVentaCreateDto) {
    const tenantId = this.tenantContext.getTenantId()!;

    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: issuerId, tenantId },
    });
    if (!issuer) {
      throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `Issuer ${issuerId} not found` });
    }

    return this.prisma.client.arcaPuntoDeVenta.upsert({
      where: { issuerId_number: { issuerId, number: data.number } },
      create: {
        tenantId,
        issuerId,
        number: data.number,
        nombre: data.nombre ?? null,
        tipo: data.tipo ?? null,
      },
      // Darlo de alta otra vez reactiva el eliminado con el mismo número (el único por emisor y número es completo).
      update: {
        nombre: data.nombre ?? null,
        tipo: data.tipo ?? null,
        ...restoreData(),
      },
    });
  }

  async deletePdv(pdvId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    const pdv = await this.prisma.client.arcaPuntoDeVenta.findFirst({
      where: { id: pdvId, tenantId },
    });
    if (!pdv) {
      throw new NotFoundException({ error: 'PDV_NOT_FOUND', message: `PuntoDeVenta ${pdvId} not found` });
    }

    // Eliminación lógica (ADR-0020): los comprobantes guardan el número, no la fila, así que lo emitido no cambia.
    return this.prisma.client.arcaPuntoDeVenta.update({
      where: { id: pdvId },
      data: softDeleteData(this.tenantContext.getUserId()),
    });
  }
}
