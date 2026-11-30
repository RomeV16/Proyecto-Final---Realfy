import {
  Injectable,
  Logger,
  ConflictException,
  BadRequestException,
  NotFoundException,
  GatewayTimeoutException,
  HttpException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, onlyDeleted } from '../../common/prisma/soft-delete';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  ComprobanteFilterSchema,
  EmitInvoiceDtoSchema,
  EmitNotaCreditoDtoSchema,
  FiscalCondition,
  todayInAR,
  voucherTypeInfo,
  voucherTypesForIssuer,
} from '@realfy/shared';
import { ArcaService, resolveIvaBreakdown } from './arca/arca.service';
import type { ArcaEmitPayload } from './arca/arca.service';
import { environmentFilter, resolveEnvironment } from './arca/arca-environment';
import type { ArcaEnvironmentName } from './arca/arca-environment';
import type { EmitInvoiceDto, EmitNotaCreditoDto } from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { EmissionService, hashRequest, isDbTimeout } from './emission.service';
import { clearRequiresCreditNote, invoicingTimings, notifyManagers } from './payment-invoice-guard';
import { isCreditable } from './payment-fiscal-status';
import type { AttemptPayload, AttemptRow, SeriesRef } from './emission.service';
import { assertWithinOriginal, creditedOfRequest, pendingCreditNote } from './credit-note-cap';
import type { IvaLine } from './credit-note-cap';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * ARCA identifies the currency with its own code; the table only stores the
 * currencies the platform handles (ARS and USD).
 */
const SUPPORTED_MON_IDS = new Set(['PES', 'DOL']);

function assertSupportedCurrency(monId: string | undefined): void {
  if (!SUPPORTED_MON_IDS.has(monId ?? 'PES')) {
    throw new BadRequestException({
      error: 'UNSUPPORTED_CURRENCY', params: { monId },
      message: `monId ${monId} is not supported (use PES or DOL)`,
    });
  }
}

type EmitOperation = 'emit' | 'emitNotaCredito';
type AnyDto = EmitInvoiceDto | EmitNotaCreditoDto;

const day = (value?: string) => (value ? new Date(`${value}T00:00:00Z`) : undefined);
const isoDay = (date: Date) => date.toISOString().split('T')[0];

// ─── Preview result ───────────────────────────────────────────────────────────

export interface PreviewEmitResult {
  nextNumero: number;
  payload: ArcaEmitPayload;
  warnings: string[];
}

// ─── Service ──────────────────────────────────────────────────────────────────

/** Margen sobre el plazo total de la llamada con el que la cola en memoria de la serie libera el turno. */
function seriesTurnMarginMs(): number {
  const raw = Number(process.env['ARCA_TURN_MARGIN_MS']);
  return Number.isFinite(raw) && raw >= 0 && process.env['ARCA_TURN_MARGIN_MS'] !== undefined ? raw : 60_000;
}

/**
 * Espera una promesa hasta un plazo. Si vence, falla con un resultado desconocido (el pedido pudo llegar a ARCA: el intento
 * queda en curso y se concilia) y la espera termina, aunque la promesa original siga pendiente.
 */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`ARCA call exceeded its ${ms} ms deadline`), { arcaUnknown: true })), ms);
    timer.unref?.();
  });
  return Promise.race([promise, deadline]).finally(() => timer && clearTimeout(timer)) as Promise<T>;
}

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly arcaService: ArcaService,
    private readonly emission: EmissionService,
  ) {}

  // ─── Resolve issuer and punto de venta ────────────────────────────────────

  /**
   * Resolve the ArcaIssuer to use for emission.
   * If `issuerId` is provided, use it. Otherwise, find the self-issuer for the tenant.
   */
  private async resolveIssuerContext(tenantId: string, issuerId?: string, options: { allowInactive?: boolean } = {}) {
    if (issuerId) {
      // También el dado de baja (ADR-0020): para decir que lo está antes de reservar nada, o para contestar el reintento
      // de algo ya autorizado (`allowInactive`; quien llama controla después con `assertIssuerActive`).
      const issuer = await this.prisma.client.arcaIssuer.findFirst({
        where: { id: issuerId, tenantId, ...includeDeleted() },
      });
      if (!issuer) {
        throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: `ArcaIssuer ${issuerId} not found` });
      }
      if (!options.allowInactive) this.assertIssuerActive(issuer);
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

  /** Un emisor dado de baja no emite nada nuevo (ADR-0020). */
  private assertIssuerActive(issuer: { id: string; deletedAt: Date | null; isActive: boolean }) {
    if (issuer.deletedAt || !issuer.isActive) {
      throw new BadRequestException({ error: 'ISSUER_INACTIVE', message: `ArcaIssuer ${issuer.id} is inactive` });
    }
  }

  /**
   * Un punto de venta eliminado no se usa para una factura ni una nota de débito nuevas; uno que no está cargado lo
   * valida ARCA, como siempre. Una nota de crédito no pasa por acá: se emite en el punto del comprobante que acredita,
   * aunque se haya eliminado, para que lo emitido se pueda anular siempre.
   */
  private async assertPdvNotDeleted(issuerId: string, number: number) {
    const deleted = await this.prisma.client.arcaPuntoDeVenta.findFirst({
      where: { issuerId, number, ...onlyDeleted() },
      select: { id: true },
    });
    if (deleted) {
      throw new BadRequestException({
        error: 'PDV_DELETED',
        message: `Punto de venta ${number} was deleted: create it again or use another one`,
        ptoVta: number,
      });
    }
  }

  /**
   * Resolve the punto de venta: explicit param → first active PdV for issuer. Con `checkDeleted`, uno explícito que se
   * eliminó responde 400 `PDV_DELETED` (ver {@link assertPdvNotDeleted}).
   */
  async resolvePuntoDeVenta(issuerId: string, explicit?: number, options: { checkDeleted?: boolean } = {}): Promise<number> {
    if (explicit !== undefined) {
      if (options.checkDeleted) await this.assertPdvNotDeleted(issuerId, explicit);
      return explicit;
    }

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
    // Por defecto solo el ambiente actual (un simulado no se mezcla con lo real); `environment=all` los trae todos.
    const requested = (query as Record<string, unknown> | null)?.['environment'];
    if (requested !== 'all') {
      const tenantId = this.tenantContext.getTenantId()!;
      Object.assign(where, requested === 'simulado' || requested === 'homologacion' || requested === 'produccion'
        ? { environment: requested }
        : await environmentFilter(this.prisma, tenantId));
    }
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

  // ─── Armado del cuerpo para ARCA ──────────────────────────────────────────

  /**
   * Cuerpo de ARCA a partir del DTO ya validado. Los importes, las fechas, los
   * tributos y los opcionales se informan como los mandó el cliente: nada se
   * deduce del total si el cliente ya los calculó.
   */
  private buildEmitPayload(
    dto: AnyDto,
    puntoDeVenta: number,
    issuerCuit: string,
    associatedDate?: Date | null,
  ): ArcaEmitPayload {
    const letra = this.resolveletra(dto.cbteTipo);
    const ivaGiven = (dto.iva ?? []).map((i) => ({
      Id: i.id,
      BaseImp: parseFloat(i.baseImp),
      Importe: parseFloat(i.importe),
    }));
    const ivaArray = resolveIvaBreakdown(letra, new Decimal(dto.impNeto), new Decimal(dto.impIVA), ivaGiven);

    return {
      puntoDeVenta,
      cbteTipo: dto.cbteTipo,
      letra,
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
      cbteFch: day(dto.cbteFch),
      impNeto: dto.impNeto,
      impIVA: dto.impIVA,
      impTotConc: dto.impTotConc,
      impOpEx: dto.impOpEx,
      impTrib: dto.impTrib,
      ivaArray,
      tributos: dto.tributos?.map((t) => ({
        Id: t.id,
        Desc: t.desc ?? '',
        BaseImp: parseFloat(t.baseImp),
        Alic: parseFloat(t.alic),
        Importe: parseFloat(t.importe),
      })),
      opcionales: dto.opcionales?.map((o) => ({ Id: o.id, Valor: o.valor })),
      cbtesAsoc: dto.cbtesAsoc?.map((c, index) => ({
        tipo: c.tipo,
        ptoVta: c.ptoVta,
        nro: c.nro,
        // Con los comprobantes del propio emisor ARCA pide su CUIT y la fecha del original.
        cuit: c.cuit ?? issuerCuit,
        fecha: index === 0 && associatedDate ? associatedDate : day(c.fecha),
      })),
      fchServDesde: dto.concepto !== 1 ? day(dto.fchServDesde) : undefined,
      fchServHasta: dto.concepto !== 1 ? day(dto.fchServHasta) : undefined,
      fchVtoPago: dto.concepto !== 1 ? day(dto.fchVtoPago) : undefined,
      periodoAsocDesde: day(dto.periodoAsocDesde),
      periodoAsocHasta: day(dto.periodoAsocHasta),
    };
  }

  /**
   * Reglas que dependen del emisor y de la fecha de hoy (el esquema compartido
   * no las conoce): el tipo de comprobante que el emisor puede emitir y la
   * ventana de fechas que acepta ARCA (5 días para productos, 10 para
   * servicios).
   */
  private assertEmittable(issuer: { fiscalCondition: string }, dto: AnyDto) {
    if (!voucherTypesForIssuer(issuer.fiscalCondition).includes(dto.cbteTipo)) {
      throw new BadRequestException({
        error: 'VOUCHER_TYPE_NOT_ALLOWED', params: { condition: issuer.fiscalCondition, voucherType: dto.cbteTipo },
        message: `An issuer with condition ${issuer.fiscalCondition} cannot emit voucher type ${dto.cbteTipo}`,
      });
    }
    const today = todayInAR().getTime();
    const diffDays = Math.abs(new Date(`${dto.cbteFch}T00:00:00Z`).getTime() - today) / 86_400_000;
    const window = dto.concepto === 1 ? 5 : 10;
    if (diffDays > window) {
      throw new BadRequestException({
        error: 'INVALID_CBTE_DATE', params: { days: window },
        message: `cbteFch must be within ${window} days of today`,
      });
    }
  }

  /**
   * Todos los caminos que emiten (el asistente, la cuenta del locador, la anulación) pasan por el mismo esquema
   * compartido: lo que arma el servidor no se salta las reglas que valida la web.
   */
  private revalidate(dto: AnyDto, operation: EmitOperation): AnyDto {
    const schema = operation === 'emitNotaCredito' ? EmitNotaCreditoDtoSchema : EmitInvoiceDtoSchema;
    return parseOrThrow(schema as typeof EmitInvoiceDtoSchema, dto, 'Validation failed');
  }

  /**
   * El comprobante al que apunta una nota (el primero de `cbtesAsoc`). Una nota de crédito exige que el original
   * lo haya emitido este sistema, con el mismo emisor, ambiente, receptor y moneda; el de una nota de débito
   * puede ser externo.
   */
  private async resolveOriginal(
    tenantId: string,
    issuerId: string,
    environment: ArcaEnvironmentName,
    dto: AnyDto,
  ): Promise<{ id: string; cbteFch: Date; paymentId: string | null } | null> {
    const info = voucherTypeInfo(dto.cbteTipo);
    const ref = dto.cbtesAsoc?.[0];
    if (!info || info.kind === 'factura' || !ref) return null;
    const isCredit = info.kind === 'credito';
    if (isCredit && (dto.cbtesAsoc?.length ?? 0) > 1) {
      throw new BadRequestException({
        error: 'ONE_ASSOCIATED_VOUCHER',
        message: 'A credit note refers to exactly one voucher',
      });
    }
    const original = await this.prisma.client.comprobante.findFirst({
      where: { tenantId, issuerId, puntoDeVenta: ref.ptoVta, cbteTipo: ref.tipo, numero: ref.nro, environment },
    });
    if (!original) {
      if (isCredit) {
        throw new ConflictException({
          error: 'ORIGINAL_NOT_FOUND',
          message: 'The credit note must refer to a voucher emitted by this system for this issuer and environment',
        });
      }
      return null;
    }
    if (original.origin === 'externo') {
      throw new ConflictException({
        error: 'EXTERNAL_VOUCHER_NOT_CREDITABLE',
        message: 'This voucher was issued outside the system: a note cannot be issued over it from here',
      });
    }
    if (original.monId !== dto.monId) {
      throw new BadRequestException({
        error: 'ASSOCIATED_CURRENCY_MISMATCH',
        message: 'The note must use the currency of the voucher it refers to',
      });
    }
    if (isCredit) {
      if (voucherTypeInfo(original.cbteTipo)?.kind === 'credito') {
        throw new ConflictException({
          error: 'CANNOT_CREDIT_A_CREDIT_NOTE',
          message: 'A credit note cannot refer to another credit note',
        });
      }
      if (original.docTipo !== dto.receptor.docTipo || original.docNro !== dto.receptor.docNro) {
        throw new ConflictException({
          error: 'CREDIT_NOTE_RECEPTOR_MISMATCH',
          message: 'The credit note must be addressed to the receptor of the original voucher',
        });
      }
      if (voucherTypeInfo(original.cbteTipo)?.letra !== info.letra) {
        throw new ConflictException({
          error: 'CREDIT_NOTE_LETTER_MISMATCH',
          message: 'The credit note must have the same letter as the original voucher',
        });
      }
    }
    return { id: original.id, cbteFch: original.cbteFch, paymentId: original.paymentId ?? null };
  }

  /**
   * Una nota de débito sobre un comprobante de un cobro es parte de ese cobro: se emite con su `paymentId` (pasa por el bloqueo
   * del cobro y la anulación del cobro la ve como vigente hasta que se acredite). Una nota de crédito no lleva el cobro.
   */
  private withInheritedPayment<T extends AnyDto>(dto: T, original: { paymentId: string | null } | null): T {
    if (!original || voucherTypeInfo(dto.cbteTipo)?.kind !== 'debito') return dto;
    // El cobro de la nota de débito es el de su comprobante: uno distinto (o uno cuando el comprobante no tiene) es un error.
    if (dto.paymentId && dto.paymentId !== original.paymentId) {
      throw new BadRequestException({
        error: 'DEBIT_NOTE_PAYMENT_MISMATCH',
        message: 'A debit note belongs to the payment of the voucher it refers to: send that paymentId or none',
        expectedPaymentId: original.paymentId,
      });
    }
    return original.paymentId ? { ...dto, paymentId: original.paymentId } : dto;
  }

  /**
   * La nota de crédito no puede pasar de lo pendiente del original (el mismo tope que la reserva, sin bloquear: la reserva lo
   * vuelve a comprobar con el original bloqueado). La vista previa responde el mismo error que la emisión.
   */
  private async assertCreditFits(
    tenantId: string,
    environment: ArcaEnvironmentName,
    dto: AnyDto,
    original: { id: string } | null,
    ivaArray: IvaLine[] | null,
  ): Promise<void> {
    if (!original || voucherTypeInfo(dto.cbteTipo)?.kind !== 'credito') return;
    const state = await this.emission.creditState(this.prisma.client, tenantId, environment, original.id, dto.clientRequestId ?? null);
    assertWithinOriginal(state.original, state.credited, creditedOfRequest(dto.impTotal, dto, ivaArray));
  }

  // ─── previewEmitFromDto ───────────────────────────────────────────────────

  /**
   * Build the WSFE payload and get next numero from the EmitInvoiceDto.
   * No AFIP round-trip for CAE.
   */
  async previewEmitFromDto(dto: AnyDto): Promise<PreviewEmitResult> {
    const tenantId = this.tenantContext.getTenantId()!;
    const warnings: string[] = [];

    const issuer = await this.resolveIssuerContext(tenantId, dto.issuerId);
    if (issuer.delegationStatus === 'Pending') {
      warnings.push('Issuer delegation is Pending — emission may fail');
    }
    this.assertEmittable(issuer, dto);

    // Una nota de crédito va al punto del comprobante que acredita, aunque se haya eliminado.
    const puntoDeVenta = await this.resolvePuntoDeVenta(issuer.id, dto.ptoVta, { checkDeleted: isCreditable(dto.cbteTipo) });
    const { environment } = await resolveEnvironment(this.prisma, tenantId);
    const original = await this.resolveOriginal(tenantId, issuer.id, environment, dto);
    const payload = this.buildEmitPayload(dto, puntoDeVenta, issuer.cuit, original?.cbteFch);
    await this.assertCreditFits(tenantId, environment, dto, original, (payload.ivaArray as IvaLine[] | undefined) ?? null);
    const nextNumero = await this.arcaService
      .getLastVoucher(tenantId, issuer.id, puntoDeVenta, dto.cbteTipo)
      .then((n) => n + 1);

    return { nextNumero, payload, warnings };
  }

  // ─── emitFromDto ──────────────────────────────────────────────────────────

  /**
   * Emit from an EmitInvoiceDto. Returns { comprobante, isIdempotentReplay }.
   * Una factura o una nota de débito; la nota de crédito va por `emitNotaCreditoFromDto`.
   */
  async emitFromDto(dto: EmitInvoiceDto): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    return this.emitVoucher(dto, 'emit');
  }

  // ─── emitNotaCreditoFromDto ───────────────────────────────────────────────

  async emitNotaCreditoFromDto(dto: EmitNotaCreditoDto): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    return this.emitVoucher(dto, 'emitNotaCredito');
  }

  private readonly seriesQueues = new Map<string, Promise<unknown>>();

  /**
   * Los pedidos de una misma serie de un proceso hacen cola: ARCA exige el número siguiente, así que no se emiten
   * dos a la vez. Es solo una cola en memoria; no mantiene ninguna conexión ni transacción abierta. Entre
   * procesos ordena la reserva en la base. El fallo de uno no frena al siguiente.
   */
  private async inQueue<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.seriesQueues.get(key) ?? Promise.resolve();
    // El turno de la serie se libera aunque el trabajo no termine: nada deja la serie trabada para siempre.
    const run = previous.then(() =>
      withDeadline(work(), invoicingTimings.totalMs + seriesTurnMarginMs()).catch((err: any) => {
        if (err?.arcaUnknown && /deadline/.test(err.message ?? '')) {
          throw new GatewayTimeoutException({
            error: 'ARCA_OUTCOME_UNKNOWN',
            errorCode: 'ARCA_OUTCOME_UNKNOWN',
            message: 'The emission took too long: it is not known whether ARCA authorized the voucher. Retry with the same clientRequestId',
          });
        }
        throw err;
      }),
    );
    this.seriesQueues.set(
      key,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async emitVoucher(
    input: AnyDto,
    operation: EmitOperation,
  ): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    const tenantId = this.tenantContext.getTenantId()!;
    const validated = this.revalidate(input, operation);
    // El emisor y el punto de venta se controlan DESPUÉS de buscar el reintento: repetir un pedido ya autorizado devuelve
    // lo guardado aunque después se haya dado de baja el emisor o eliminado el punto de venta (ADR-0020).
    const issuer = await this.resolveIssuerContext(tenantId, validated.issuerId, { allowInactive: true });
    const puntoDeVenta = await this.resolvePuntoDeVenta(issuer.id, validated.ptoVta);
    const { environment } = await resolveEnvironment(this.prisma, tenantId);

    // El cobro, el estado de cuenta y la cuota de honorario se validan dentro de la transacción de reserva. El tipo y la fecha
    // (`assertEmittable`) se controlan DESPUÉS de buscar el reintento: repetir un pedido ya resuelto devuelve lo que quedó
    // guardado aunque su fecha ya esté fuera de la ventana de ARCA.
    assertSupportedCurrency(validated.monId);
    const original = await this.resolveOriginal(tenantId, issuer.id, environment, validated);
    const dto = this.withInheritedPayment(validated, original);
    const feeInstallmentId = 'feeInstallmentId' in dto ? (dto.feeInstallmentId ?? null) : null;
    const ownerStatementId = 'ownerStatementId' in dto ? (dto.ownerStatementId ?? null) : null;
    const emitPayload = this.buildEmitPayload(dto, puntoDeVenta, issuer.cuit, original?.cbteFch);

    const series: SeriesRef = {
      tenantId,
      issuerId: issuer.id,
      puntoDeVenta,
      cbteTipo: dto.cbteTipo,
      environment,
    };
    const key = dto.clientRequestId ?? randomUUID();
    // La huella no incluye lo que cambia con el día (las fechas): un reintento mañana es el mismo pedido.
    const {
      clientRequestId: _omit,
      cbteFch: _d1,
      fchServDesde: _d2,
      fchServHasta: _d3,
      fchVtoPago: _d4,
      periodoAsocDesde: _d5,
      periodoAsocHasta: _d6,
      ...hashed
    } = dto as AnyDto & { clientRequestId?: string };
    void [_omit, _d1, _d2, _d3, _d4, _d5, _d6];
    const hash = hashRequest({ operation, issuerId: issuer.id, puntoDeVenta, environment, request: hashed });
    const payload: AttemptPayload = {
      dto,
      ivaArray: (emitPayload.ivaArray as IvaLine[] | undefined) ?? null,
      issuer: {
        cuit: issuer.cuit,
        businessName: issuer.businessName,
        fiscalCondition: issuer.fiscalCondition,
        businessAddress: issuer.businessAddress ?? null,
        ingresosBrutos: issuer.ingresosBrutos ?? null,
      },
      originalId: original?.id ?? null,
      feeInstallmentId,
      ownerStatementId,
    };

    // Un reintento ya resuelto no toca a ARCA: se contesta con lo que quedó guardado.
    const replay = await this.emission.findReplay(
      tenantId,
      environment,
      key,
      hash,
      { issuerId: issuer.id, puntoDeVenta, cbteTipo: dto.cbteTipo, docNro: dto.receptor.docNro, impTotal: dto.impTotal },
    );
    if (replay) return { comprobante: this.replayOf(replay), isIdempotentReplay: true };
    this.assertIssuerActive(issuer);
    // Una nota de crédito sale en el punto del comprobante que acredita, aunque se haya eliminado: lo emitido se anula
    // siempre. Una factura o una nota de débito nuevas, no.
    if (validated.ptoVta !== undefined && isCreditable(dto.cbteTipo)) await this.assertPdvNotDeleted(issuer.id, puntoDeVenta);
    this.assertEmittable(issuer, dto);

    // Sobre un cobro: existe, no está anulado y no hay otra emisión viva. Se lee sin bloqueo y antes de la cola, para contestar
    // enseguida; la reserva lo vuelve a comprobar con la fila del cobro bloqueada. Una nota de crédito no toma el cobro:
    // acreditar el comprobante de un cobro anulado es justo lo que hace falta.
    if (dto.paymentId && isCreditable(dto.cbteTipo)) await this.emission.assertPaymentAvailable(tenantId, dto.paymentId, key);

    return this.inQueue(`${series.tenantId}:${series.issuerId}:${series.puntoDeVenta}:${series.cbteTipo}:${series.environment}`, () =>
      this.runEmission({ series, key, hash, payload, emitPayload, impTotal: dto.impTotal }),
    );
  }

  /** Reserva, pide el CAE a ARCA y cierra. Ninguna transacción queda abierta durante la llamada. */
  private async runEmission(args: {
    series: SeriesRef;
    key: string;
    hash: string;
    payload: AttemptPayload;
    emitPayload: ArcaEmitPayload;
    impTotal: string;
  }): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    const { series } = args;
    let attempt: AttemptRow | null = null;
    for (let pass = 0; pass < 3 && !attempt; pass++) {
      // 1. Lo que quedó a medias en esta serie (un tiempo de espera, una caída) se resuelve consultando a ARCA.
      await this.emission.settleSeries(series);
      // 2. La numeración de ARCA tiene que coincidir con la del sistema.
      const expectedNumero = await this.emission.expectedNumber(series);
      // 3. Reserva corta.
      const reserved = await this.reserveOnce({ ...args, expectedNumero });
      if (reserved.kind === 'replay') {
        return { comprobante: this.replayOf(await this.emission.getComprobante(series.tenantId, reserved.comprobanteId)), isIdempotentReplay: true };
      }
      if (reserved.kind === 'busy') {
        throw new ConflictException({
          error: 'EMISSION_IN_PROGRESS', params: { reason: reserved.reason === 'key' ? 'key' : 'series' },
          message:
            reserved.reason === 'key'
              ? 'A previous request with this clientRequestId is still being resolved: retry in a moment'
              : 'Another voucher of this series is being emitted: retry in a moment',
        });
      }
      if (reserved.kind === 'reserved') attempt = reserved.attempt;
    }
    if (!attempt) {
      throw new ConflictException({
        error: 'EMISSION_IN_PROGRESS',
        message: 'The numbering of this series is changing: retry in a moment',
      });
    }

    // El ambiente se vuelve a leer justo antes de emitir: un cambio hecho mientras el pedido esperaba no se ignora.
    const current = await resolveEnvironment(this.prisma, series.tenantId);
    if (current.environment !== series.environment) {
      await this.emission.release(attempt.id, 'environment changed before emitting');
      throw new ConflictException({
        error: 'ENVIRONMENT_CHANGED',
        message: 'The billing environment changed while the voucher was waiting: retry',
      });
    }

    // La llamada solo empieza dentro de su ventana desde la reserva: un intento que esperó demasiado se libera, no se manda.
    if (Date.now() - attempt.reservedAt.getTime() > invoicingTimings.startWindowMs) {
      await this.emission.release(attempt.id, 'start window exceeded before calling ARCA');
      throw new UnprocessableEntityException({
        error: 'INVOICING_CLAIM_EXPIRING',
        errorCode: 'INVOICING_CLAIM_EXPIRING',
        message: 'Pasó demasiado tiempo desde que empezó la emisión para pedir el CAE: volvé a intentar.',
      });
    }

    let expired = false;
    const operation = voucherTypeInfo(args.payload.dto.cbteTipo)?.kind === 'credito' ? 'emitNotaCredito' : 'emit';
    const running = this.arcaService[operation](
      series.tenantId,
      series.issuerId,
      args.emitPayload,
      attempt.numero as number,
      series.environment,
      {
        // Justo antes de pedir el CAE queda escrito en el intento que se pidió (con su propio plazo para darlo por abandonado):
        // si no se puede escribir, o el plazo total ya venció, el CAE no se pide. Una emisión que muere después siempre deja rastro.
        beforeCae: async () => {
          if (expired) throw new UnprocessableEntityException({ error: 'ARCA_DEADLINE_PASSED', errorCode: 'ARCA_DEADLINE_PASSED', message: 'El plazo total venció antes de pedir el CAE: no se pidió.' });
          let recorded = false;
          try {
            recorded = await this.emission.markSent(attempt.id);
          } catch (error) {
            this.logger.error(`The CAE request of attempt ${attempt.id} could not be recorded: ${(error as Error).message}`);
          }
          if (!recorded) {
            throw new UnprocessableEntityException({ error: 'CAE_REQUEST_NOT_RECORDED', errorCode: 'CAE_REQUEST_NOT_RECORDED', message: 'No se pudo registrar el pedido del CAE: no se pidió. Volvé a intentar.' });
          }
        },
      },
    );
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), invoicingTimings.totalMs);
      timer.unref?.();
    });
    const first = await Promise.race([running.then((value) => ({ value }), (error) => ({ error })), deadline]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (first === 'deadline') {
      // El plazo total venció: el usuario recibe «resultado desconocido», la llamada sigue y su resultado se resuelve solo
      // (si llega un CAE tarde se guarda con el guardado protegido; si ARCA rechaza, el intento se libera).
      expired = true;
      await this.emission.markIndeterminate(attempt.id, `ARCA did not answer within ${invoicingTimings.totalMs} ms`);
      void this.settleLate(attempt, running);
      throw new UnprocessableEntityException({
        error: 'ARCA_RESULT_PENDING',
        errorCode: 'ARCA_RESULT_PENDING',
        message:
          'ARCA no respondió a tiempo: todavía no se sabe si autorizó el comprobante. El sistema lo resuelve solo: si lo autoriza, lo guarda; no lo vuelvas a emitir.',
      });
    }
    if ('error' in first) {
      const err: any = first.error;
      if (err?.numberTaken) {
        // ARCA dice que el número ya está usado: puede ser nuestro propio pedido anterior. Se consulta, no se libera.
        const outcome = await this.emission.resolveAttempt(attempt, { force: true });
        if (outcome.kind === 'authorized') return { comprobante: this.replayOf(outcome.comprobante), isIdempotentReplay: true };
        await this.emission.markIndeterminate(attempt.id, err.message ?? 'number already used');
        throw new ConflictException({
          error: 'ARCA_NUMBER_TAKEN',
          message:
            'ARCA says that number is not the next one for this series (it can also mean that the voucher date is earlier ' +
            'than the last authorized one). The system keeps checking it with ARCA: retry in a few minutes. If it persists, ' +
            'an administrator can see the unresolved attempts in the fiscal settings',
        });
      }
      throw await this.explainArcaFailure(attempt, err);
    }
    const result = first.value;
    const comprobante = await this.emission.closeAuthorized(attempt, { cae: result.cae, caeFchVto: result.caeFchVto });
    this.replayOf(comprobante);
    // Una nota que anula por completo un comprobante marcado «requiere nota de crédito» apaga esa marca.
    if (args.payload.originalId && voucherTypeInfo(args.payload.dto.cbteTipo)?.kind === 'credito') {
      const original = await this.prisma.client.comprobante.findFirst({ where: { id: args.payload.originalId, tenantId: series.tenantId } });
      if (original) await clearRequiresCreditNote(this.prisma.client, original, comprobante, { userId: this.tenantContext.getUserId?.() ?? null });
    }
    return { comprobante, isIdempotentReplay: false };
  }

  /**
   * La respuesta tardía de una emisión cuyo plazo venció: nunca se descarta. Con CAE se guarda (y se avisa a la gerencia); si ARCA
   * rechaza, el intento se libera; con cualquier otro error queda en curso y lo concilia el proceso periódico.
   */
  private async settleLate(attempt: AttemptRow, running: Promise<Awaited<ReturnType<ArcaService['emit']>>>): Promise<void> {
    let late: Awaited<ReturnType<ArcaService['emit']>>;
    try {
      late = await running;
    } catch (err: any) {
      if (err?.afipRejected || err?.preSend) {
        await this.emission.release(attempt.id, err?.message ?? 'rejected after the deadline').catch(() => undefined);
      }
      return;
    }
    try {
      await this.emission.closeAuthorized(attempt, { cae: late.cae, caeFchVto: late.caeFchVto });
      this.logger.warn(`ARCA authorized late the voucher of attempt ${attempt.id} (CAE ${late.cae}): it was stored`);
    } catch (err) {
      this.logger.error(`ARCA authorized late the voucher of attempt ${attempt.id} (CAE ${late.cae}) but it could not be stored: ${(err as Error).message}`);
      return;
    }
    await notifyManagers(this.prisma.client, attempt.tenantId, {
      title: 'Comprobante autorizado tarde',
      message: `ARCA autorizó tarde el comprobante (CAE ${late.cae}) de una emisión que había superado el plazo: quedó guardado. Si es sobre un cobro, revisá que esté vigente.`,
      entityType: 'EmissionAttempt',
      entityId: attempt.id,
    }).catch((e: Error) => this.logger.error(`Could not notify the late authorization: ${e.message}`));
  }

  /**
   * Un comprobante guardado con «requiere nota de crédito» (el cobro se anuló mientras se emitía) responde siempre el 409 de la
   * anulación durante la emisión, con el comprobante: también al reintentar con la misma clave, no un 201 como si nada.
   */
  private replayOf<T extends { id: string; requiresCreditNote?: boolean | null }>(comprobante: T): T {
    if (comprobante.requiresCreditNote) {
      throw new ConflictException({
        error: 'PAYMENT_VOIDED_DURING_INVOICING',
        message: 'ARCA autorizó el comprobante, pero el cobro se anuló mientras tanto: quedó guardado y marcado «requiere nota de crédito».',
        comprobanteId: comprobante.id,
      });
    }
    return comprobante;
  }

  /** Dos intentos: una clave repetida en dos series a la vez cae en la unicidad de la clave y se vuelve a evaluar. */
  private async reserveOnce(args: {
    series: SeriesRef;
    key: string;
    hash: string;
    payload: AttemptPayload;
    impTotal: string;
    expectedNumero: number;
  }) {
    for (let tryNumber = 0; ; tryNumber++) {
      try {
        return await this.emission.reserve(args);
      } catch (err: any) {
        // Un candado o una consulta que pasó su plazo: la serie está ocupada, se vuelve a intentar (409), no se cuelga.
        if (isDbTimeout(err)) {
          throw new ConflictException({ error: 'EMISSION_IN_PROGRESS', message: 'The series is busy: retry in a moment' });
        }
        const uniqueViolation = err?.code === 'P2002';
        if (!uniqueViolation || tryNumber >= 1) {
          if (uniqueViolation) {
            // Sigue chocando: la clave ya la tomó otro pedido, que ahora se puede leer.
            const again = await this.emission.findReplay(
              args.series.tenantId,
              args.series.environment,
              args.key,
              args.hash,
            );
            if (again) return { kind: 'replay' as const, comprobanteId: again.id };
            return { kind: 'busy' as const, reason: 'key' as const };
          }
          throw err;
        }
      }
    }
  }

  /**
   * ARCA rechazó el comprobante (error definitivo: se libera el número) o no se supo cómo terminó (el intento
   * queda en curso y el reintento con la misma clave consulta antes de volver a emitir).
   */
  private async explainArcaFailure(attempt: AttemptRow, err: any): Promise<Error> {
    if (err instanceof HttpException) {
      await this.emission.release(attempt.id, err.message);
      return err;
    }
    // Falló algo antes de mandar el pedido (ticket, cliente, emisor): no llegó a ARCA, el número vuelve a estar libre.
    if (err?.preSend) {
      await this.emission.release(attempt.id, `before sending: ${err.message ?? 'error'}`);
      return err instanceof Error ? err : new Error(String(err));
    }
    if (err?.afipRejected) {
      await this.emission.release(attempt.id, err.message);
      return new UnprocessableEntityException({
        error: 'ARCA_REJECTED',
        afipCode: err?.afipCode ?? err?.code ?? null,
        errorCode: err?.afipCode ?? err?.code ?? 'AFIP_REJECTED',
        message: err?.message ?? 'AFIP emission failed',
        // El motivo que informa ARCA, tal cual, para mostrarlo debajo del texto traducido; el detalle técnico queda aparte.
        detail: typeof err?.message === 'string' ? err.message : null,
        afipDetail: err?.detail ?? null,
      });
    }
    await this.emission.markIndeterminate(attempt.id, err?.message ?? 'no response from ARCA');
    return new GatewayTimeoutException({
      error: 'ARCA_OUTCOME_UNKNOWN',
      errorCode: 'ARCA_OUTCOME_UNKNOWN',
      message:
        'ARCA did not answer, so it is not known whether the voucher was authorized. Retry with the same ' +
        'clientRequestId: the system checks with ARCA before emitting again',
    });
  }

  // ─── voidComprobante ──────────────────────────────────────────────────────

  /**
   * Anula un comprobante con una nota de crédito por lo que todavía no se acreditó: si ya hay notas parciales, la
   * de la anulación lleva el saldo (total y por alícuota), no el importe completo del original.
   */
  async voidComprobante(id: string, options: Record<string, any> = {}) {
    return (await this.voidVoucher(id, options)).comprobante;
  }

  /**
   * «Anular» con su respuesta de reintento. Un reintento con la MISMA clave devuelve la nota que dejó el primer pedido (como la
   * factura: `isIdempotentReplay`), aunque el original ya esté acreditado por completo; con OTRA clave y nada pendiente, 409
   * `ALREADY_FULLY_CREDITED`. La clave de otro comprobante es un 409 `IDEMPOTENCY_KEY_REUSED`.
   */
  async voidVoucher(id: string, options: Record<string, any> = {}): Promise<{ comprobante: any; isIdempotentReplay: boolean }> {
    const tenantId = this.tenantContext.getTenantId()!;

    const original = await this.prisma.client.comprobante.findFirst({
      where: { id, tenantId },
    });

    if (!original) {
      throw new NotFoundException({ error: 'COMPROBANTE_NOT_FOUND', message: `Comprobante ${id} not found` });
    }
    if (original.origin === 'externo') {
      throw new ConflictException({
        error: 'EXTERNAL_VOUCHER_NOT_CREDITABLE',
        message: 'This voucher was issued outside the system: it cannot be voided from here',
      });
    }
    if (voucherTypeInfo(original.cbteTipo)?.kind === 'credito') {
      throw new ConflictException({
        error: 'CANNOT_VOID_CREDIT_NOTE',
        message: 'A credit note cannot be voided with another credit note',
      });
    }

    const clientRequestId: string | undefined = typeof options.clientRequestId === 'string' && options.clientRequestId ? options.clientRequestId : undefined;
    if (clientRequestId) {
      const replay = await this.voidReplay(tenantId, original, clientRequestId);
      if (replay) return replay;
    }

    const ncCbteTipo = this.resolveNcTipo(original.cbteTipo);
    const today = isoDay(todayInAR());
    const dayOf = (d: Date | null) => (d ? isoDay(d) : today);
    const pending = await this.pendingToCredit(tenantId, original);

    const dto = {
      issuerId: original.issuerId!,
      ptoVta: original.puntoDeVenta,
      cbteTipo: ncCbteTipo,
      concepto: original.concepto as 1 | 2 | 3,
      cbteFch: today,
      receptor: {
        docTipo: original.docTipo,
        docNro: original.docNro,
        businessName: original.receptorName ?? '',
        fiscalCondition: original.receptorFiscalCondition as FiscalCondition,
        condicionIVAReceptorId: original.condicionIVAReceptorId ?? 5,
      },
      impTotal: pending.total,
      impNeto: pending.impNeto,
      impTotConc: pending.impTotConc,
      impOpEx: pending.impOpEx,
      impTrib: pending.impTrib,
      impIVA: pending.impIVA,
      ...(pending.iva.length > 0 ? { iva: pending.iva } : {}),
      ...(pending.tributos.length > 0 ? { tributos: pending.tributos } : {}),
      monId: (original.monId ?? 'PES') as 'PES' | 'DOL',
      monCotiz: (original.monCotiz ?? 1).toString(),
      cbtesAsoc: [{ tipo: original.cbteTipo, ptoVta: original.puntoDeVenta, nro: original.numero }],
      clientRequestId,
      ...(original.concepto !== 1
        ? {
            fchServDesde: dayOf(original.fchServDesde),
            fchServHasta: dayOf(original.fchServHasta),
            fchVtoPago: today,
          }
        : {}),
    } as EmitNotaCreditoDto;

    return this.emitNotaCreditoFromDto(dto);
  }

  /**
   * Lo que ya dejó un «Anular» anterior con la misma clave: la nota guardada (o el intento que la guarda), siempre que sea una
   * nota de ESTE comprobante. El pedido se repite tal como se guardó en el intento, así que pasa por la misma lectura previa de
   * la emisión (`findReplay`): un intento autorizado devuelve su nota, uno «autorizado sin guardar» la guarda y uno en curso
   * responde `EMISSION_IN_PROGRESS`. Uno liberado (ARCA lo rechazó) no es un reintento: se vuelve a emitir por lo pendiente.
   */
  private async voidReplay(tenantId: string, original: { id: string }, key: string) {
    const { environment } = await resolveEnvironment(this.prisma, tenantId);
    const attempt = (await this.prisma.client.emissionAttempt.findFirst({
      where: { tenantId, environment, clientRequestId: key },
    })) as unknown as AttemptRow | null;
    if (attempt) {
      if (attempt.originalComprobanteId !== original.id) this.voidKeyReused();
      if (attempt.status === 'Liberado' || !attempt.payload?.dto) return null;
      return this.emitNotaCreditoFromDto(attempt.payload.dto as EmitNotaCreditoDto);
    }
    // Una nota de antes de los intentos de emisión: se compara por el comprobante al que acredita.
    const saved = await this.prisma.client.comprobante.findFirst({
      where: { tenantId, environment, clientRequestId: key },
      include: { payment: true, originalComprobante: true, creditNotes: true },
    });
    if (!saved) return null;
    if (saved.originalComprobanteId !== original.id) this.voidKeyReused();
    return { comprobante: this.replayOf(saved), isIdempotentReplay: true };
  }

  private voidKeyReused(): never {
    throw new ConflictException({
      error: 'IDEMPOTENCY_KEY_REUSED',
      message: 'clientRequestId was already used for a different voucher',
    });
  }

  /**
   * Lo que queda por acreditar de un comprobante, por componente: lo del original menos lo de las notas emitidas
   * y las que están en curso (la misma cuenta del tope, `outstandingCredit`).
   */
  private async pendingToCredit(tenantId: string, original: any) {
    const { environment } = await resolveEnvironment(this.prisma, tenantId);
    const state = await this.emission.creditState(this.prisma.client, tenantId, environment, original.id, null);
    const pending = pendingCreditNote(original, state.credited.map((amount, i) => ({ amount, tributos: state.tributos[i] })));
    if (!pending) {
      throw new ConflictException({
        error: 'ALREADY_FULLY_CREDITED',
        message: 'The voucher has already been fully credited',
      });
    }
    return pending;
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
    // La nota de crédito de una factura o de una nota de débito es la de su misma letra.
    const ncMap: Record<number, number> = {
      1: 3, // Factura A → NC A
      2: 3, // Nota de débito A → NC A
      6: 8, // Factura B → NC B
      7: 8, // Nota de débito B → NC B
      11: 13, // Factura C → NC C
      12: 13, // Nota de débito C → NC C
    };
    return ncMap[cbteTipo] ?? 8;
  }

}
