import {
  Injectable,
  Logger,
  InternalServerErrorException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  ComprobanteFilterSchema,
  ComprobanteType,
  ComprobanteStatus,
  FiscalCondition,
} from '@realfy/shared';
import { ArcaService } from './arca/arca.service';
import type { ArcaEmitPayload } from './arca/arca.service';
import type {
  EmitInvoiceDto,
  EmitNotaCreditoDto,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import {
  beginPaymentInvoicing,
  type CaeRequest,
  clearRequiresCreditNote,
  endPaymentInvoicing,
  markPaymentInvoicingAuthorized,
  runArcaWithinClaim,
  storePaymentComprobante,
} from './payment-invoice-guard';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function mapCbteTipoToEnum(cbteTipo: number): ComprobanteType {
  const map: Record<number, ComprobanteType> = {
    1: ComprobanteType.FacturaA,
    2: ComprobanteType.NotaDebitoA,
    3: ComprobanteType.NotaCreditoA,
    6: ComprobanteType.FacturaB,
    7: ComprobanteType.NotaDebitoB,
    8: ComprobanteType.NotaCreditoB,
    11: ComprobanteType.FacturaC,
    12: ComprobanteType.NotaDebitoC,
    13: ComprobanteType.NotaCreditoC,
  };
  return map[cbteTipo] ?? ComprobanteType.FacturaB;
}

/**
 * ARCA identifies the currency with its own code; the table only stores the
 * currencies the platform handles (ARS and USD).
 */
const MON_ID_TO_CURRENCY: Record<string, 'ARS' | 'USD'> = { PES: 'ARS', DOL: 'USD' };

function currencyFromMonId(monId: string | undefined): 'ARS' | 'USD' {
  const currency = MON_ID_TO_CURRENCY[monId ?? 'PES'];
  if (!currency) {
    throw new BadRequestException({
      error: 'UNSUPPORTED_CURRENCY',
      message: `monId ${monId} is not supported (use PES or DOL)`,
    });
  }
  return currency;
}

const PERSIST_ATTEMPTS = 3;
const PERSIST_RETRY_DELAY_MS = 150;

// ─── Preview result ───────────────────────────────────────────────────────────

export interface PreviewEmitResult {
  nextNumero: number;
  payload: ArcaEmitPayload;
  warnings: string[];
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly arcaService: ArcaService,
  ) {}

  // ─── Resolve issuer and punto de venta ────────────────────────────────────

  /**
   * Resolve the ArcaIssuer to use for emission.
   * If `issuerId` is provided, use it. Otherwise, find the self-issuer for the tenant.
   */
  private async resolveIssuerContext(tenantId: string, issuerId?: string) {
    if (issuerId) {
      const issuer = await this.prisma.client.arcaIssuer.findFirst({
        where: { id: issuerId, tenantId },
      });
      if (!issuer) {
        throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `ArcaIssuer ${issuerId} not found` });
      }
      return issuer;
    }

    // Fall back to self-issuer
    const selfIssuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { tenantId, isSelf: true, isActive: true },
    });

    if (selfIssuer) return selfIssuer;

    throw new BadRequestException({
      error: 'ARCA_NOT_CONFIGURED',
      message: 'No ArcaIssuer configured for this tenant. Create an issuer or pass issuerId.',
    });
  }

  /**
   * Resolve the punto de venta: explicit param → first active PdV for issuer.
   */
  async resolvePuntoDeVenta(issuerId: string, explicit?: number): Promise<number> {
    if (explicit !== undefined) return explicit;

    const pdv = await this.prisma.client.arcaPuntoDeVenta.findFirst({
      where: { issuerId, bloqueado: false },
      orderBy: { number: 'asc' },
    });

    if (!pdv) {
      throw new BadRequestException({
        error: 'NO_PUNTO_DE_VENTA',
        message: 'No PuntoDeVenta configured for this issuer. Run syncPuntosDeVenta first.',
      });
    }
    return pdv.number;
  }

  // ─── List ─────────────────────────────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(ComprobanteFilterSchema, query, 'Invalid filter parameters');

    const where: any = {};
    if (filters.paymentId) where.paymentId = filters.paymentId;
    if (filters.feeInstallmentId) where.feeInstallmentId = filters.feeInstallmentId;
    if (filters.ownerStatementId) where.ownerStatementId = filters.ownerStatementId;
    // Emitida por cuenta de un locador: el emisor es el delegado de esa persona.
    if (filters.personId) where.issuer = { personId: filters.personId };
    if (filters.source === 'Payment') where.paymentId = { not: null };
    if (filters.source === 'OwnerStatement') where.ownerStatementId = { not: null };
    if (filters.source === 'FeeInstallment') where.feeInstallmentId = { not: null };
    if (filters.type) where.type = filters.type;

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.comprobante.findMany({
        where,
        include: { payment: true, originalComprobante: true, creditNotes: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.client.comprobante.count({ where }),
    ]);

    return {
      items,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Detail ───────────────────────────────────────────────────────────────

  async findOne(id: string) {
    const comprobante = await this.prisma.client.comprobante.findFirst({
      where: { id },
      include: { payment: true, originalComprobante: true, creditNotes: true },
    });

    if (!comprobante) {
      throw new NotFoundException({ error: 'COMPROBANTE_NOT_FOUND', message: 'Comprobante not found' });
    }

    return comprobante;
  }

  // ─── previewEmitFromDto ───────────────────────────────────────────────────

  /**
   * Build the WSFE payload and get next numero from the EmitInvoiceDto.
   * No AFIP round-trip for CAE.
   */
  async previewEmitFromDto(dto: EmitInvoiceDto): Promise<PreviewEmitResult> {
    const tenantId = this.tenantContext.getTenantId()!;
    const warnings: string[] = [];

    const issuer = await this.resolveIssuerContext(tenantId, dto.issuerId);
    if (issuer.delegationStatus === 'Pending') {
      warnings.push('Issuer delegation is Pending — emission may fail');
    }

    const puntoDeVenta = await this.resolvePuntoDeVenta(issuer.id, dto.ptoVta);
    const nextNumero = await this.arcaService
      .getLastVoucher(tenantId, issuer.id, puntoDeVenta, dto.cbteTipo)
      .then((n) => n + 1);

    const ivaArray = (dto.iva ?? []).map((i) => ({
      Id: i.id,
      BaseImp: parseFloat(i.baseImp),
      Importe: parseFloat(i.importe),
    }));

    const payload: ArcaEmitPayload = {
      puntoDeVenta,
      cbteTipo: dto.cbteTipo,
      letra: this.resolveletra(dto.cbteTipo),
      amount: dto.impTotal,
      ivaRate: 21,
      concepto: dto.concepto,
      docTipo: dto.receptor.docTipo,
      docNro: dto.receptor.docNro,
      receptorFiscalCondition: dto.receptor.fiscalCondition,
      condicionIVAReceptorId: dto.receptor.condicionIVAReceptorId,
      description: dto.description,
      monId: dto.monId,
      monCotiz: parseFloat(dto.monCotiz),
      ivaArray: ivaArray.length > 0 ? ivaArray : undefined,
      cbtesAsoc: dto.cbtesAsoc?.map((c) => ({ tipo: c.tipo, ptoVta: c.ptoVta, nro: c.nro })),
    };

    if (dto.concepto !== 1 && dto.fchServDesde && dto.fchServHasta && dto.fchVtoPago) {
      payload.fchServDesde = new Date(dto.fchServDesde);
      payload.fchServHasta = new Date(dto.fchServHasta);
      payload.fchVtoPago = new Date(dto.fchVtoPago);
    }

    return { nextNumero, payload, warnings };
  }

  // ─── emitFromDto ──────────────────────────────────────────────────────────

  /**
   * Emit from an EmitInvoiceDto. Returns { comprobante, isIdempotentReplay }.
   */
  async emitFromDto(dto: EmitInvoiceDto): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    const tenantId = this.tenantContext.getTenantId()!;

    // Idempotency
    if (dto.clientRequestId) {
      const existing = await this.prisma.client.comprobante.findFirst({
        where: { tenantId, clientRequestId: dto.clientRequestId },
        include: { payment: true, originalComprobante: true, creditNotes: true },
      });
      if (existing) {
        // La misma clave sobre otro cobro no es un reintento: no devuelve un comprobante ajeno (DEF-438).
        if ((existing.paymentId ?? null) !== (dto.paymentId ?? null)) {
          throw new ConflictException({ error: 'IDEMPOTENCY_KEY_REUSED', message: 'Esa clave de emisión ya se usó para otro cobro.' });
        }
        return { comprobante: existing, isIdempotentReplay: true };
      }
    }

    if (dto.feeInstallmentId) {
      const installment = await this.prisma.client.feeInstallment.findFirst({ where: { id: dto.feeInstallmentId }, select: { id: true } });
      if (!installment) {
        throw new NotFoundException({ error: 'FEE_INSTALLMENT_NOT_FOUND', message: 'Fee installment not found' });
      }
    }
    const issuer = await this.resolveIssuerContext(tenantId, dto.issuerId);
    const puntoDeVenta = await this.resolvePuntoDeVenta(issuer.id, dto.ptoVta);
    const currency = currencyFromMonId(dto.monId);

    const ivaArray = (dto.iva ?? []).map((i) => ({
      Id: i.id,
      BaseImp: parseFloat(i.baseImp),
      Importe: parseFloat(i.importe),
    }));

    const emitPayload: ArcaEmitPayload = {
      puntoDeVenta,
      cbteTipo: dto.cbteTipo,
      letra: this.resolveletra(dto.cbteTipo),
      amount: dto.impTotal,
      ivaRate: 21,
      concepto: dto.concepto,
      docTipo: dto.receptor.docTipo,
      docNro: dto.receptor.docNro,
      receptorFiscalCondition: dto.receptor.fiscalCondition,
      condicionIVAReceptorId: dto.receptor.condicionIVAReceptorId,
      description: dto.description,
      monId: dto.monId,
      monCotiz: parseFloat(dto.monCotiz),
      ivaArray: ivaArray.length > 0 ? ivaArray : undefined,
      cbtesAsoc: dto.cbtesAsoc?.map((c) => ({ tipo: c.tipo, ptoVta: c.ptoVta, nro: c.nro })),
    };

    if (dto.concepto !== 1 && dto.fchServDesde && dto.fchServHasta && dto.fchVtoPago) {
      emitPayload.fchServDesde = new Date(dto.fchServDesde);
      emitPayload.fchServHasta = new Date(dto.fchServHasta);
      emitPayload.fchVtoPago = new Date(dto.fchVtoPago);
    }

    // Ningún comprobante sobre un cobro anulado, y la anulación espera mientras se emite (DEF-274).
    const claimId = dto.paymentId ? await beginPaymentInvoicing(this.prisma.client, tenantId, dto.paymentId) : null;
    const userId = this.tenantContext.getUserId?.() ?? null;
    // Los datos del comprobante sin el CAE ni el número: la marca los guarda antes de pedir el CAE,
    // para guardarlo aunque la emisión muera (DEF-460).
    const draft: any = {
      tenantId,
      issuerId: issuer.id,
      paymentId: dto.paymentId ?? null,
      feeInstallmentId: dto.feeInstallmentId ?? null,
      ownerStatementId: dto.ownerStatementId ?? null,
      clientRequestId: dto.clientRequestId ?? null,
      type: mapCbteTipoToEnum(dto.cbteTipo),
      status: ComprobanteStatus.Emitido,
      cbteTipo: dto.cbteTipo,
      puntoDeVenta,
      concepto: dto.concepto,
      docTipo: dto.receptor.docTipo,
      docNro: dto.receptor.docNro,
      receptorName: dto.receptor.businessName,
      receptorFiscalCondition: dto.receptor.fiscalCondition,
      condicionIVAReceptorId: dto.receptor.condicionIVAReceptorId,
      impTotal: dto.impTotal,
      impNeto: dto.impNeto,
      impIva: dto.impIVA,
      impExento: '0.00',
      impTotConc: dto.impTotConc ?? '0',
      impOpEx: dto.impOpEx ?? '0',
      impTrib: dto.impTrib ?? '0',
      monId: dto.monId ?? 'PES',
      monCotiz: parseFloat(dto.monCotiz ?? '1'),
      currency,
      ivaArray: emitPayload.ivaArray ?? null,
      cbtesAsoc: dto.cbtesAsoc ?? null,
    };
    // Guardar lo que ARCA autorizó: lo usan la respuesta a tiempo y la que llega tarde (DEF-435, H1).
    const saveAuthorized = async (result: any) => {
      const comprobanteData: any = {
        ...draft,
        numero: result.numero,
        cae: result.cae,
        caeFchVto: new Date(result.caeFchVto),
        emittedAt: new Date(),
      };
      if (claimId) {
        await markPaymentInvoicingAuthorized(
          this.prisma.client,
          claimId,
          { cae: result.cae, cbteTipo: dto.cbteTipo, puntoDeVenta, numero: result.numero },
          { paymentId: dto.paymentId },
        );
      }
      return this.persistAuthorized(comprobanteData, result, (data) =>
        claimId ? storePaymentComprobante(this.prisma.client, claimId, data, { userId }) : this.prisma.client.comprobante.create({ data }),
      );
    };
    let authorizedNotStored = false;
    try {
      let result: any;
      try {
        const call = (options: { beforeCae?: (next: CaeRequest) => Promise<void> } = {}) =>
          this.arcaService.emit(tenantId, issuer.id, emitPayload, options);
        result = claimId
          ? await runArcaWithinClaim(
              this.prisma.client,
              claimId,
              call,
              async (late) => {
                await saveAuthorized(late);
              },
              { draft },
            )
          : await call();
      } catch (err: any) {
        const afipCode = err?.code ?? err?.errorCode ?? 'AFIP_UNKNOWN';
        throw new UnprocessableEntityException({
          errorCode: afipCode,
          message: err?.message ?? 'AFIP emission failed',
          detail: err?.detail ?? null,
        });
      }

      authorizedNotStored = true;
      const comprobante = await saveAuthorized(result);
      authorizedNotStored = false;
      if (comprobante.requiresCreditNote) {
        throw new ConflictException({
          error: 'PAYMENT_VOIDED_DURING_INVOICING',
          message: 'ARCA autorizó el comprobante, pero el cobro se anuló mientras tanto: quedó guardado y marcado «requiere nota de crédito».',
          comprobanteId: comprobante.id,
        });
      }

      return { comprobante, isIdempotentReplay: false };
    } finally {
      if (claimId) await endPaymentInvoicing(this.prisma.client, claimId, { authorizedNotStored });
    }
  }

  // ─── emitNotaCreditoFromDto ───────────────────────────────────────────────

  async emitNotaCreditoFromDto(dto: EmitNotaCreditoDto): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    const tenantId = this.tenantContext.getTenantId()!;

    if (dto.clientRequestId) {
      const existing = await this.prisma.client.comprobante.findFirst({
        where: { tenantId, clientRequestId: dto.clientRequestId },
        include: { payment: true, originalComprobante: true, creditNotes: true },
      });
      if (existing) return { comprobante: existing, isIdempotentReplay: true };
    }

    const issuer = await this.resolveIssuerContext(tenantId, dto.issuerId);
    const puntoDeVenta = await this.resolvePuntoDeVenta(issuer.id, dto.ptoVta);
    const currency = currencyFromMonId(dto.monId);

    const ivaArray = (dto.iva ?? []).map((i) => ({
      Id: i.id,
      BaseImp: parseFloat(i.baseImp),
      Importe: parseFloat(i.importe),
    }));

    const emitPayload: ArcaEmitPayload = {
      puntoDeVenta,
      cbteTipo: dto.cbteTipo,
      letra: this.resolveletra(dto.cbteTipo),
      amount: dto.impTotal,
      ivaRate: 21,
      concepto: dto.concepto,
      docTipo: dto.receptor.docTipo,
      docNro: dto.receptor.docNro,
      receptorFiscalCondition: dto.receptor.fiscalCondition,
      condicionIVAReceptorId: dto.receptor.condicionIVAReceptorId,
      description: dto.description,
      monId: dto.monId,
      monCotiz: parseFloat(dto.monCotiz),
      ivaArray: ivaArray.length > 0 ? ivaArray : undefined,
      cbtesAsoc: dto.cbtesAsoc.map((c) => ({ tipo: c.tipo, ptoVta: c.ptoVta, nro: c.nro })),
    };

    if (dto.concepto !== 1 && dto.fchServDesde && dto.fchServHasta && dto.fchVtoPago) {
      emitPayload.fchServDesde = new Date(dto.fchServDesde);
      emitPayload.fchServHasta = new Date(dto.fchServHasta);
      emitPayload.fchVtoPago = new Date(dto.fchVtoPago);
    }

    let result: any;
    try {
      result = await this.arcaService.emitNotaCredito(tenantId, issuer.id, emitPayload);
    } catch (err: any) {
      const afipCode = err?.code ?? err?.errorCode ?? 'AFIP_UNKNOWN';
      throw new UnprocessableEntityException({
        errorCode: afipCode,
        message: err?.message ?? 'AFIP NC emission failed',
        detail: err?.detail ?? null,
      });
    }

    const ncData: any = {
      tenantId,
      issuerId: issuer.id,
      paymentId: dto.paymentId ?? null,
      clientRequestId: dto.clientRequestId ?? null,
      type: mapCbteTipoToEnum(dto.cbteTipo),
      status: ComprobanteStatus.Emitido,
      cbteTipo: dto.cbteTipo,
      puntoDeVenta,
      numero: result.numero,
      concepto: dto.concepto,
      docTipo: dto.receptor.docTipo,
      docNro: dto.receptor.docNro,
      receptorName: dto.receptor.businessName,
      receptorFiscalCondition: dto.receptor.fiscalCondition,
      condicionIVAReceptorId: dto.receptor.condicionIVAReceptorId,
      impTotal: dto.impTotal,
      impNeto: dto.impNeto,
      impIva: dto.impIVA,
      impExento: '0.00',
      impTotConc: dto.impTotConc ?? '0',
      impOpEx: dto.impOpEx ?? '0',
      impTrib: dto.impTrib ?? '0',
      monId: dto.monId ?? 'PES',
      monCotiz: parseFloat(dto.monCotiz ?? '1'),
      currency,
      cae: result.cae,
      caeFchVto: new Date(result.caeFchVto),
      emittedAt: new Date(),
      ivaArray: emitPayload.ivaArray ?? null,
      cbtesAsoc: dto.cbtesAsoc,
    };
    const comprobante = await this.persistAuthorized(ncData, result);

    return { comprobante, isIdempotentReplay: false };
  }

  // ─── voidComprobante ──────────────────────────────────────────────────────

  /**
   * Void a comprobante by emitting a nota de crédito for its full amount.
   */
  async voidComprobante(id: string, options: Record<string, any> = {}) {
    const tenantId = this.tenantContext.getTenantId()!;

    const original = await this.prisma.client.comprobante.findFirst({
      where: { id, tenantId },
    });

    if (!original) {
      throw new NotFoundException({ error: 'COMPROBANTE_NOT_FOUND', message: `Comprobante ${id} not found` });
    }

    const ncCbteTipo = this.resolveNcTipo(original.cbteTipo);
    const clientRequestId = options.clientRequestId ?? undefined;
    // La nota de crédito repite el desglose de IVA del original: con importe de
    // IVA y sin las alícuotas, ARCA la rechaza (facturas A y B).
    const iva = (Array.isArray(original.ivaArray) ? (original.ivaArray as any[]) : [])
      .filter((i) => i && i.Id != null)
      .map((i) => ({ id: Number(i.Id), baseImp: String(i.BaseImp), importe: String(i.Importe) }));

    const dto: EmitNotaCreditoDto = {
      issuerId: original.issuerId!,
      ptoVta: original.puntoDeVenta,
      cbteTipo: ncCbteTipo,
      concepto: original.concepto as 1 | 2 | 3,
      cbteFch: new Date().toISOString().split('T')[0],
      receptor: {
        docTipo: original.docTipo,
        docNro: original.docNro,
        businessName: original.receptorName ?? '',
        fiscalCondition: original.receptorFiscalCondition as FiscalCondition,
        condicionIVAReceptorId: original.condicionIVAReceptorId ?? 5,
      },
      impTotal: original.impTotal.toString(),
      impNeto: original.impNeto.toString(),
      impTotConc: (original.impTotConc ?? '0').toString(),
      impOpEx: (original.impOpEx ?? '0').toString(),
      impTrib: (original.impTrib ?? '0').toString(),
      impIVA: (original.impIva ?? '0').toString(),
      ...(iva.length > 0 ? { iva } : {}),
      monId: original.monId ?? 'PES',
      monCotiz: (original.monCotiz ?? 1).toString(),
      cbtesAsoc: [{ tipo: original.cbteTipo, ptoVta: original.puntoDeVenta, nro: original.numero }],
      clientRequestId,
      ...(original.concepto !== 1
        ? {
            fchServDesde: original.fchServDesde
              ? original.fchServDesde.toISOString().split('T')[0]
              : new Date().toISOString().split('T')[0],
            fchServHasta: original.fchServHasta
              ? original.fchServHasta.toISOString().split('T')[0]
              : new Date().toISOString().split('T')[0],
            fchVtoPago: original.fchVtoPago
              ? original.fchVtoPago.toISOString().split('T')[0]
              : new Date().toISOString().split('T')[0],
          }
        : {}),
    };

    const { comprobante } = await this.emitNotaCreditoFromDto(dto);

    // Link originalComprobanteId
    await this.prisma.client.comprobante.update({
      where: { id: comprobante.id },
      data: { originalComprobanteId: original.id },
    });
    // Anulado por completo: el comprobante deja de requerir su nota de crédito.
    await clearRequiresCreditNote(this.prisma.client, original, comprobante, { userId: this.tenantContext.getUserId?.() ?? null });

    return comprobante;
  }

  // ─── findOneWithLogs ──────────────────────────────────────────────────────

  async findOneWithLogs(id: string) {
    const comprobante = await this.prisma.client.comprobante.findFirst({
      where: { id },
      include: { payment: true, originalComprobante: true, creditNotes: true },
    });

    if (!comprobante) {
      throw new NotFoundException({ error: 'COMPROBANTE_NOT_FOUND', message: 'Comprobante not found' });
    }

    // Tail of request logs
    const logs = await this.prisma.client.arcaRequestLog.findMany({
      where: { tenantId: comprobante.tenantId, comprobanteId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    return { ...comprobante, arcaRequestLogs: logs };
  }

  // ─── Helper ───────────────────────────────────────────────────────────────

  /**
   * Store a voucher ARCA already authorised. The CAE and the number cannot be
   * requested again, so a failing INSERT is retried and, if it keeps failing,
   * the authorisation is written to the ARCA request log and reported to the
   * caller so the voucher can be recovered by hand instead of being lost.
   */
  private async persistAuthorized(
    data: any,
    result: { cae: string; numero: number; caeFchVto: string },
    create: (data: any) => Promise<any> = (d) => this.prisma.client.comprobante.create({ data: d }),
  ) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= PERSIST_ATTEMPTS; attempt++) {
      try {
        return await create(data);
      } catch (err) {
        lastError = err;
        this.logger.warn(`Comprobante insert failed (attempt ${attempt}/${PERSIST_ATTEMPTS}): ${(err as Error)?.message}`);
        if (attempt < PERSIST_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, PERSIST_RETRY_DELAY_MS * attempt));
        }
      }
    }

    const authorised = {
      cae: result.cae,
      caeFchVto: result.caeFchVto,
      numero: result.numero,
      issuerId: data.issuerId,
      puntoDeVenta: data.puntoDeVenta,
      cbteTipo: data.cbteTipo,
      clientRequestId: data.clientRequestId,
    };
    this.logger.error(
      `ARCA authorised voucher ${data.puntoDeVenta}-${data.numero} (CAE ${result.cae}) but it could not be stored`,
    );
    try {
      await this.prisma.client.arcaRequestLog.create({
        data: {
          tenantId: data.tenantId,
          issuerId: data.issuerId,
          operation: 'persistComprobante',
          requestPayload: JSON.parse(JSON.stringify(data)),
          responsePayload: authorised,
          latencyMs: 0,
          success: false,
          errorCode: 'COMPROBANTE_PERSIST_FAILED',
          errorMessage: (lastError as Error)?.message ?? 'unknown error',
        },
      });
    } catch (logErr) {
      this.logger.error(`Could not record the authorised voucher either: ${(logErr as Error)?.message}`);
    }

    throw new InternalServerErrorException({
      errorCode: 'COMPROBANTE_PERSIST_FAILED',
      message: 'ARCA authorised the voucher but it could not be stored; recover it with the data below',
      ...authorised,
    });
  }

  private resolveletra(cbteTipo: number): any {
    const A_TIPOS = [1, 2, 3];
    const B_TIPOS = [6, 7, 8];
    const C_TIPOS = [11, 12, 13];
    if (A_TIPOS.includes(cbteTipo)) return 'A';
    if (B_TIPOS.includes(cbteTipo)) return 'B';
    if (C_TIPOS.includes(cbteTipo)) return 'C';
    return 'B';
  }

  private resolveNcTipo(cbteTipo: number): number {
    const ncMap: Record<number, number> = {
      1: 3,   // Factura A → NC A
      6: 8,   // Factura B → NC B
      11: 13, // Factura C → NC C
    };
    return ncMap[cbteTipo] ?? 8;
  }

}
