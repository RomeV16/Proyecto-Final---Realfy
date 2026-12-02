import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { includeDeleted, onlyDeleted } from '../../../common/prisma/soft-delete';
import { ArcaClientFactory } from './arca-client.factory';
import { ArcaTaManager } from './arca-ta.manager';
import { ArcaParamCacheService } from './arca-param-cache.service';
import { ArcaRequestLogService } from './arca-request-log.service';
import { PadronA5Service } from './padron-a5.service';
import {
  FiscalCondition,
  getIvaTreatment,
} from '@realfy/shared';
import type { ComprobanteLetra } from '@realfy/shared';
import type { ArcaEnvironmentName } from './arca-environment';
import type { WsfevAuthorizedVoucher } from './wsfev1-client';
import Decimal from 'decimal.js';
import { maskCuit } from '../../../common/logger/redact';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ArcaEmitPayload {
  /** Which punto de venta to use */
  puntoDeVenta: number;
  cbteTipo: number;
  letra: ComprobanteLetra;
  /** Total amount (string to preserve Decimal precision) */
  amount: string;
  ivaRate: number;
  concepto: number;
  docTipo: number;
  docNro: string;
  receptorFiscalCondition: FiscalCondition;
  condicionIVAReceptorId?: number;
  description?: string;
  /** Service period */
  fchServDesde?: Date;
  fchServHasta?: Date;
  fchVtoPago?: Date;
  /** Foreign currency */
  monId?: string;
  monCotiz?: number;
  /** Structured IVA / tributos / opcionales */
  ivaArray?: Array<{ Id: number; BaseImp: number; Importe: number }>;
  tributos?: Array<Record<string, unknown>>;
  opcionales?: Array<Record<string, unknown>>;
  /** NC/ND associated comprobantes (con el CUIT del emisor y la fecha del original, como los pide ARCA) */
  cbtesAsoc?: Array<{ tipo: number; ptoVta: number; nro: number; cuit?: string; fecha?: Date }>;
  /** Moneda extranjera: cancelación en la misma moneda (S o N). En pesos no se informa. */
  canMisMonExt?: 'S' | 'N';
  /** Period association */
  periodoAsocDesde?: Date;
  periodoAsocHasta?: Date;
  /** Fecha del comprobante; sin ella, hoy en Buenos Aires. */
  cbteFch?: Date;
  /**
   * Importes ya calculados por quien arma el comprobante (texto decimal). Con
   * `impNeto` presente se informan tal cual; sin él se deducen del total y de
   * `ivaRate`.
   */
  impNeto?: string;
  impIVA?: string;
  impTotConc?: string;
  impOpEx?: string;
  impTrib?: string;
}

export interface ArcaEmitResult {
  cae: string;
  caeFchVto: string; // yyyy-mm-dd
  numero: number;
  raw: Record<string, unknown>;
}

// ─── IVA condition mapping ─────────────────────────────────────────────────────

export const FISCAL_CONDITION_TO_ARCA: Record<FiscalCondition, number> = {
  [FiscalCondition.ResponsableInscripto]: 1,
  [FiscalCondition.Exento]: 4,
  [FiscalCondition.ConsumidorFinal]: 5,
  [FiscalCondition.Monotributista]: 6,
  [FiscalCondition.NoResponsable]: 7,
};

const IVA_RATE_TO_ID: Record<number, number> = {
  0: 3,
  2.5: 9,
  5: 8,
  10.5: 4,
  21: 5,
  27: 6,
};

/**
 * Desglose de IVA que se informa a ARCA. Una factura C no lleva; una A o B usa
 * el que manda quien emite y, sin él, deduce la alícuota única que explica el
 * IVA (o una de 0 % si no hay IVA). Si el IVA no corresponde a una sola
 * alícuota, exige el desglose.
 */
export function resolveIvaBreakdown(
  letra: ComprobanteLetra,
  impNeto: Decimal,
  impIva: Decimal,
  given?: Array<{ Id: number; BaseImp: number; Importe: number }>,
): Array<{ Id: number; BaseImp: number; Importe: number }> | undefined {
  if (getIvaTreatment(letra) === 'none') return undefined;
  if (given && given.length > 0) return given;
  if (impIva.isZero()) {
    return impNeto.isZero() ? undefined : [{ Id: IVA_RATE_TO_ID[0], BaseImp: impNeto.toNumber(), Importe: 0 }];
  }
  const rate = impNeto.isZero() ? NaN : impIva.div(impNeto).times(100).toDecimalPlaces(1).toNumber();
  const ivaId = IVA_RATE_TO_ID[rate];
  if (ivaId === undefined || !impNeto.times(rate).div(100).toDecimalPlaces(2).equals(impIva)) {
    throw new BadRequestException({
      error: 'IVA_BREAKDOWN_REQUIRED',
      message: 'impIVA does not match a single IVA rate: send the iva breakdown',
    });
  }
  return [{ Id: ivaId, BaseImp: impNeto.toNumber(), Importe: impIva.toNumber() }];
}

// ─── Date helper ──────────────────────────────────────────────────────────────

function toAfipDate(d: Date): number {
  return parseInt(
    d.toISOString().split('T')[0].replace(/-/g, ''),
    10,
  );
}

function todayAfipDate(): number {
  const d = new Date();
  // Use UTC-3 (Buenos Aires) offset
  const ar = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  return toAfipDate(ar);
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class ArcaService {
  private readonly logger = new Logger(ArcaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clientFactory: ArcaClientFactory,
    private readonly taManager: ArcaTaManager,
    private readonly paramCache: ArcaParamCacheService,
    private readonly requestLog: ArcaRequestLogService,
    private readonly padronA5: PadronA5Service,
  ) {}

  // ─── Resolve issuer ─────────────────────────────────────────────────────────

  private async resolveIssuer(tenantId: string, issuerId: string) {
    // También el dado de baja, para decir que lo está (ADR-0020).
    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: issuerId, tenantId, ...includeDeleted() },
    });

    if (!issuer) {
      throw new NotFoundException(`ArcaIssuer ${issuerId} not found for tenant ${tenantId}`);
    }

    if (!issuer.isActive || issuer.deletedAt) {
      throw new BadRequestException({
        error: 'ISSUER_INACTIVE',
        message: `ArcaIssuer ${issuerId} is inactive`,
      });
    }

    if (issuer.delegationStatus === 'Revoked') {
      throw new BadRequestException({
        error: 'DELEGATION_REVOKED', params: { cuit: issuer.cuit },
        message: `Delegation for issuer ${issuerId} (CUIT ${issuer.cuit}) has been revoked`,
      });
    }

    if (issuer.delegationStatus === 'Pending') {
      this.logger.warn('Issuer delegation is Pending — proceeding but may fail', {
        tenantId,
        issuerId,
        cuit: maskCuit(issuer.cuit),
      });
    }

    return issuer;
  }

  /** Para consultar (no emitir): el emisor tiene que existir, aunque esté dado de baja o con la delegación revocada. */
  private async resolveIssuerForRead(tenantId: string, issuerId: string) {
    const issuer = await this.prisma.client.arcaIssuer.findFirst({ where: { id: issuerId, tenantId, ...includeDeleted() } });
    if (!issuer) throw new NotFoundException(`ArcaIssuer ${issuerId} not found for tenant ${tenantId}`);
    return issuer;
  }

  // ─── Build WSFE payload ─────────────────────────────────────────────────────

  private buildVoucherData(
    issuerCuit: string,
    puntoDeVenta: number,
    payload: ArcaEmitPayload,
    nextNumber: number,
  ): Record<string, unknown> {
    const amount = new Decimal(payload.amount);
    const ivaTreatment = getIvaTreatment(payload.letra);

    const today = todayAfipDate();
    const fchServDesde = payload.fchServDesde ? toAfipDate(payload.fchServDesde) : today;
    const fchServHasta = payload.fchServHasta ? toAfipDate(payload.fchServHasta) : today;
    const fchVtoPago = payload.fchVtoPago ? toAfipDate(payload.fchVtoPago) : today;

    const condicionIvaReceptor =
      payload.condicionIVAReceptorId ??
      (FISCAL_CONDITION_TO_ARCA[payload.receptorFiscalCondition] ?? 5);

    let impNeto: Decimal;
    let impIva: Decimal;
    let ivaArray: Array<{ Id: number; BaseImp: number; Importe: number }> | undefined;
    const explicit = payload.impNeto !== undefined;
    const impTotConc = new Decimal(payload.impTotConc ?? 0);
    const impOpEx = new Decimal(payload.impOpEx ?? 0);
    const impTrib = new Decimal(payload.impTrib ?? 0);

    if (explicit) {
      // Los importes llegan calculados (y validados contra el total): se informan tal cual.
      impNeto = new Decimal(payload.impNeto as string);
      impIva = new Decimal(payload.impIVA ?? 0);
      ivaArray = resolveIvaBreakdown(payload.letra, impNeto, impIva, payload.ivaArray);
    } else if (payload.ivaArray && payload.ivaArray.length > 0) {
      // Caller supplied full IVA breakdown
      ivaArray = payload.ivaArray;
      impIva = ivaArray.reduce((acc, i) => acc.plus(new Decimal(i.Importe)), new Decimal(0));
      impNeto = ivaArray.reduce((acc, i) => acc.plus(new Decimal(i.BaseImp)), new Decimal(0));
    } else if (ivaTreatment === 'none') {
      impNeto = amount;
      impIva = new Decimal(0);
    } else {
      const ivaRate = new Decimal(payload.ivaRate);
      impNeto = amount.div(ivaRate.div(100).plus(1)).toDecimalPlaces(2);
      impIva = amount.minus(impNeto).toDecimalPlaces(2);
      const ivaId = IVA_RATE_TO_ID[payload.ivaRate] ?? 5;
      ivaArray = [{ Id: ivaId, BaseImp: impNeto.toNumber(), Importe: impIva.toNumber() }];
    }

    const docNroNumeric =
      payload.docTipo === 99 ? 0 : parseInt(String(payload.docNro).replace(/-/g, ''), 10) || 0;

    const data: Record<string, unknown> = {
      CantReg: 1,
      PtoVta: puntoDeVenta,
      CbteTipo: payload.cbteTipo,
      Concepto: payload.concepto,
      DocTipo: payload.docTipo,
      DocNro: docNroNumeric,
      CbteDesde: nextNumber,
      CbteHasta: nextNumber,
      CbteFch: payload.cbteFch ? toAfipDate(payload.cbteFch) : today,
      ImpTotal: amount.toNumber(),
      ImpTotConc: impTotConc.toNumber(),
      ImpNeto: impNeto.toNumber(),
      ImpOpEx: impOpEx.toNumber(),
      ImpIVA: impIva.toNumber(),
      ImpTrib: impTrib.toNumber(),
      MonId: payload.monId ?? 'PES',
      MonCotiz: payload.monCotiz ?? 1,
      CondicionIVAReceptorId: condicionIvaReceptor,
    };
    if ((payload.monId ?? 'PES') !== 'PES') data.CanMisMonExt = payload.canMisMonExt ?? 'N';

    // Service dates (concepto 2 or 3)
    if (payload.concepto === 2 || payload.concepto === 3) {
      data.FchServDesde = fchServDesde;
      data.FchServHasta = fchServHasta;
      data.FchVtoPago = fchVtoPago;
    }

    if (ivaArray && ivaArray.length > 0) {
      data.Iva = ivaArray;
    }

    if (payload.tributos && payload.tributos.length > 0) {
      data.Tributos = payload.tributos;
    }

    if (payload.opcionales && payload.opcionales.length > 0) {
      data.Opcionales = payload.opcionales;
    }

    if (payload.periodoAsocDesde && payload.periodoAsocHasta) {
      data.PeriodoAsoc = {
        FchDesde: toAfipDate(payload.periodoAsocDesde),
        FchHasta: toAfipDate(payload.periodoAsocHasta),
      };
    }

    if (payload.cbtesAsoc && payload.cbtesAsoc.length > 0) {
      data.CbtesAsoc = payload.cbtesAsoc.map((c) => ({
        Tipo: c.tipo,
        PtoVta: c.ptoVta,
        Nro: c.nro,
        ...(c.cuit ? { Cuit: c.cuit.replace(/\D/g, '') } : {}),
        ...(c.fecha ? { CbteFch: toAfipDate(c.fecha) } : {}),
      }));
    }

    return data;
  }

  // ─── emit ───────────────────────────────────────────────────────────────────

  /**
   * Pide el CAE de un comprobante con el número que reservó quien llama. El número ya no se pregunta acá: la
   * comparación con el último autorizado la hace quien reserva, antes de tomar el número.
   */
  async emit(
    tenantId: string,
    issuerId: string,
    payload: ArcaEmitPayload,
    numero: number,
    expectedEnvironment?: ArcaEnvironmentName,
    /**
     * Se espera justo antes de mandar el pedido del CAE: si lanza, el CAE no se pide. Sirve para dejar escrito en el intento de
     * emisión que se pidió (una emisión que muere después siempre deja rastro para resolverla) y para no pedirlo vencido el plazo.
     */
    options: { beforeCae?: () => Promise<void> } = {},
  ): Promise<ArcaEmitResult> {
    // Todo lo que falla antes de mandar el pedido queda marcado: nada llegó a ARCA, el número no está en duda.
    let issuer: Awaited<ReturnType<ArcaService['resolveIssuer']>>;
    let afip: Awaited<ReturnType<ArcaClientFactory['getClient']>>['afip'];
    try {
      issuer = await this.resolveIssuer(tenantId, issuerId);
      await this.taManager.ensureTA(tenantId, issuerId, 'system:emit');
      // El cliente verifica que el ambiente que corresponde ahora sea el del pedido (y que la emisión real esté habilitada).
      ({ afip } = await this.clientFactory.getClient(tenantId, issuerId, 'system:emit', expectedEnvironment));
    } catch (err: any) {
      if (err && typeof err === 'object') err.preSend = true;
      throw err;
    }
    const voucherData = this.buildVoucherData(issuer.cuit, payload.puntoDeVenta, payload, numero);
    try {
      await options.beforeCae?.();
    } catch (err: any) {
      if (err && typeof err === 'object') err.preSend = true;
      throw err;
    }

    const result = await this.requestLog.wrap(
      {
        tenantId,
        issuerId,
        operation: 'emit',
        issuerCuit: issuer.cuit,
        requestPayload: voucherData as Record<string, unknown>,
      },
      () => afip.ElectronicBilling.createVoucher(voucherData),
    );

    const typed = result as { CAE: string; CAEFchVto: string };

    return {
      cae: typed.CAE,
      caeFchVto: typed.CAEFchVto,
      numero,
      raw: result as Record<string, unknown>,
    };
  }

  // ─── emitNotaCredito ─────────────────────────────────────────────────────────

  /**
   * Consulta en ARCA un comprobante por su serie y número (DEF-460): su CAE y vencimiento si existe,
   * `null` si ARCA confirma que no existe. Cualquier otro problema lanza el error.
   */
  async getVoucherInfo(
    tenantId: string,
    issuerId: string,
    puntoDeVenta: number,
    cbteTipo: number,
    numero: number,
  ): Promise<{ cae: string; caeFchVto: string } | null> {
    const issuer = await this.resolveIssuer(tenantId, issuerId);
    await this.taManager.ensureTA(tenantId, issuerId, 'system:emit');
    const { afip } = await this.clientFactory.getClient(tenantId, issuerId, 'system:emit');
    const eb: any = afip.ElectronicBilling;
    const info = await this.requestLog.wrap(
      { tenantId, issuerId, operation: 'getVoucherInfo', issuerCuit: issuer.cuit, requestPayload: { puntoDeVenta, cbteTipo, numero } },
      () => eb.getVoucherInfo(numero, puntoDeVenta, cbteTipo),
    );
    if (!info) return null;
    const row = info as { CodAutorizacion?: string; FchVto?: string };
    if (!row.CodAutorizacion) return null;
    const due = String(row.FchVto ?? '');
    return { cae: String(row.CodAutorizacion), caeFchVto: /^\d{8}$/.test(due) ? `${due.slice(0, 4)}-${due.slice(4, 6)}-${due.slice(6)}` : due };
  }

  async emitNotaCredito(
    tenantId: string,
    issuerId: string,
    payload: ArcaEmitPayload,
    numero: number,
    expectedEnvironment?: ArcaEnvironmentName,
  ): Promise<ArcaEmitResult> {
    // NC is structurally the same — cbtesAsoc must be populated by caller
    return this.emit(tenantId, issuerId, payload, numero, expectedEnvironment);
  }

  // ─── getVoucher (FECompConsultar) ────────────────────────────────────────────

  /** El comprobante que ARCA autorizó con ese número, o `null` si no lo tiene. */
  async getVoucher(
    tenantId: string,
    issuerId: string,
    ptoVta: number,
    cbteTipo: number,
    numero: number,
    expectedEnvironment?: ArcaEnvironmentName,
  ): Promise<WsfevAuthorizedVoucher | null> {
    // Consultar no emite: sirve aunque el emisor se haya dado de baja o su delegación se haya revocado.
    const issuer = await this.resolveIssuerForRead(tenantId, issuerId);
    await this.taManager.ensureTA(tenantId, issuerId, 'system:getVoucher');
    const { afip } = await this.clientFactory.getClient(tenantId, issuerId, 'system:getVoucher', expectedEnvironment);
    const found = await this.requestLog.wrap(
      {
        tenantId,
        issuerId,
        operation: 'getVoucher',
        issuerCuit: issuer.cuit,
        requestPayload: { ptoVta, cbteTipo, numero },
      },
      () => afip.ElectronicBilling.getVoucher(ptoVta, cbteTipo, numero),
    );
    return found ?? null;
  }

  // ─── getLastVoucher ──────────────────────────────────────────────────────────

  async getLastVoucher(
    tenantId: string,
    issuerId: string,
    ptoVta: number,
    cbteTipo: number,
    expectedEnvironment?: ArcaEnvironmentName,
  ): Promise<number> {
    const issuer = await this.resolveIssuerForRead(tenantId, issuerId);

    await this.taManager.ensureTA(tenantId, issuerId, 'system:getLastVoucher');

    const { afip } = await this.clientFactory.getClient(tenantId, issuerId, 'system:getLastVoucher', expectedEnvironment);

    return this.requestLog.wrap(
      {
        tenantId,
        issuerId,
        operation: 'getLastVoucher',
        issuerCuit: issuer.cuit,
        requestPayload: { ptoVta, cbteTipo },
      },
      () => afip.ElectronicBilling.getLastVoucher(ptoVta, cbteTipo),
    );
  }

  // ─── syncPuntosDeVenta ───────────────────────────────────────────────────────

  async syncPuntosDeVenta(tenantId: string, issuerId: string): Promise<any[]> {
    const issuer = await this.resolveIssuer(tenantId, issuerId);

    await this.taManager.ensureTA(tenantId, issuerId, 'system:syncPdV');

    const salesPoints = await this.requestLog.wrap(
      {
        tenantId,
        issuerId,
        operation: 'syncPdV',
        issuerCuit: issuer.cuit,
      },
      () =>
        this.paramCache.get(
          'salesPoints',
          tenantId,
          issuerId,
          issuer.cuit,
          true, // force refresh
        ),
    );

    const points = Array.isArray(salesPoints) ? salesPoints : [salesPoints].filter(Boolean);

    // Upsert ArcaPuntoDeVenta rows. Un punto eliminado a mano no vuelve con la sincronización (ADR-0020): se vuelve a
    // cargar a mano, que es una decisión explícita.
    const deletedNumbers = new Set(
      (
        await this.prisma.client.arcaPuntoDeVenta.findMany({
          where: { issuerId, ...onlyDeleted() },
          select: { number: true },
        })
      ).map((p: { number: number }) => p.number),
    );
    const upserted: any[] = [];
    for (const sp of points) {
      const number = sp.Nro ?? sp.nro ?? sp.number;
      if (number === undefined || deletedNumbers.has(Number(number))) continue;

      const row = await this.prisma.client.arcaPuntoDeVenta.upsert({
        where: { issuerId_number: { issuerId, number } },
        create: {
          tenantId,
          issuerId,
          number,
          nombre: sp.EmisionTipo ?? sp.nombre ?? null,
          tipo: sp.EmisionTipo ?? sp.tipo ?? null,
          bloqueado: sp.Bloqueado === 'S' || sp.bloqueado === true,
          lastSyncAt: new Date(),
        },
        // Los eliminados a mano se saltean arriba: acá solo hay vivos (la extensión exige nombrar `deletedAt`).
        update: {
          nombre: sp.EmisionTipo ?? sp.nombre ?? null,
          tipo: sp.EmisionTipo ?? sp.tipo ?? null,
          bloqueado: sp.Bloqueado === 'S' || sp.bloqueado === true,
          lastSyncAt: new Date(),
          deletedAt: null,
          deletedById: null,
        },
      });
      upserted.push(row);
    }

    this.logger.log('PuntosDeVenta synced', { tenantId, issuerId, count: upserted.length });
    return upserted;
  }

  // ─── verifyDelegation ────────────────────────────────────────────────────────

  async verifyDelegation(
    tenantId: string,
    issuerId: string,
  ): Promise<{ ok: boolean; error?: string }> {
    // Don't call resolveIssuer here — it would block Revoked issuers from being re-verified
    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: issuerId, tenantId },
    });

    if (!issuer) {
      throw new NotFoundException(`ArcaIssuer ${issuerId} not found`);
    }

    let ok = false;
    let errorMsg: string | undefined;

    try {
      await this.taManager.ensureTA(tenantId, issuerId, 'system:verifyDelegation');

      await this.requestLog.wrap(
        {
          tenantId,
          issuerId,
          operation: 'verifyDelegation',
          issuerCuit: issuer.cuit,
        },
        () =>
          this.paramCache.get(
            'salesPoints',
            tenantId,
            issuerId,
            issuer.cuit,
            true,
          ),
      );
      ok = true;
    } catch (err: any) {
      errorMsg = err?.message ?? String(err);
      const isAuthError =
        errorMsg != null && /auth|unauthorized|delegat|permission|coe\./i.test(errorMsg);

      await this.prisma.client.arcaIssuer.update({
        where: { id: issuerId },
        data: {
          delegationStatus: isAuthError ? 'Revoked' : issuer.delegationStatus,
          delegationLastError: errorMsg,
        },
      });

      return { ok: false, error: errorMsg };
    }

    await this.prisma.client.arcaIssuer.update({
      where: { id: issuerId },
      data: {
        delegationStatus: 'Active',
        delegationVerifiedAt: new Date(),
        delegationLastError: null,
      },
    });

    return { ok: true };
  }

  // ─── padronLookup ────────────────────────────────────────────────────────────

  /**
   * Padrón A5 lookup — queries AFIP's ws_sr_padron_a5 service via our own
   * WSAA + SOAP client. Returns businessName, fiscalCondition, and optional address.
   */
  async padronLookup(
    tenantId: string,
    issuerId: string,
    cuit: string,
  ): Promise<{ businessName: string; fiscalCondition: string; address?: string } | null> {
    return this.padronA5.lookup(tenantId, issuerId, cuit);
  }

  // ─── healthcheck ─────────────────────────────────────────────────────────────

  async healthcheck(
    tenantId: string,
  ): Promise<{ afipUp: boolean; taValid: boolean }> {
    // Find any active issuer for this tenant
    const issuer = await this.prisma.client.arcaIssuer.findFirst({
      where: { tenantId, isActive: true },
    });

    if (!issuer) {
      return { afipUp: false, taValid: false };
    }

    try {
      await this.taManager.ensureTA(tenantId, issuer.id, 'system:healthcheck');

      const { afip } = await this.clientFactory.getClient(
        tenantId,
        issuer.id,
        'system:healthcheck',
      );

      const status = await afip.ElectronicBilling.getServerStatus();
      const afipUp =
        status?.AppServer === 'OK' || status?.AuthServer === 'OK' || !!status;

      return { afipUp, taValid: true };
    } catch {
      return { afipUp: false, taValid: false };
    }
  }
}
