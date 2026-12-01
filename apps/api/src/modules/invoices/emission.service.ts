import { createHash, randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { ComprobanteStatus, ComprobanteType, voucherTypeInfo } from '@realfy/shared';
import type { EmitInvoiceDto, EmitNotaCreditoDto } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { INVOICING_CLAIM_TTL_MS, emissionMayBeAlive, lockPayment, notifyManagers, notifyUnresolvedClaimOnce } from './payment-invoice-guard';
import { ArcaService } from './arca/arca.service';
import type { ArcaEnvironmentName } from './arca/arca-environment';
import type { WsfevAuthorizedVoucher } from './arca/wsfev1-client';
import { assertWithinOriginal, creditedOfRequest, creditedOfVoucher } from './credit-note-cap';
import { isCreditable } from './payment-fiscal-status';
import type { IvaLine } from './credit-note-cap';

/**
 * Emisión con reserva. Antes de llamar a ARCA se guarda un intento "en curso" con el número previsto y el hash del
 * pedido ya validado; recién después se pide el CAE, SIN ninguna transacción abierta durante la llamada. Apenas ARCA
 * responde, el CAE y su vencimiento se guardan en el intento ("autorizado sin guardar") y de ahí se guarda el
 * comprobante, sin volver a consultar. Si algo se corta antes de tener el CAE, el intento queda en curso y se concilia
 * consultando a ARCA con `FECompConsultar`.
 *
 * Garantías (y límites): un comprobante autorizado no se pierde mientras su intento exista y se pueda guardar; un número
 * solo se libera tras dos respuestas "no existe" (602) separadas por un margen; lo que no se puede resolver solo queda
 * a la vista de un administrador, que puede reintentarlo o sincronizar la numeración. Ver la ADR-0022.
 */

/** Cuánto se espera la respuesta de ARCA antes de dar un intento por abandonado: sobre el peor caso real de la llamada. */
export const ATTEMPT_INFLIGHT_MS = 10 * 60 * 1000;
/** Margen desde el último envío antes de consultar un intento indeterminado, y entre las dos respuestas 602. */
export function reconcileMarginMs(): number {
  const raw = process.env['ARCA_RECONCILE_MARGIN_MS'];
  const value = raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : 5 * 60 * 1000;
  // Fuera de las pruebas el margen no baja de un minuto: con 0 se liberaría un número con dos 602 seguidos.
  return process.env['NODE_ENV'] === 'test' ? value : Math.max(value, MIN_MARGIN_MS);
}
const MIN_MARGIN_MS = 60 * 1000;
/** Cuánto dura el arrendamiento con el que una instancia se reserva un intento para conciliarlo. */
const CLAIM_MS = 5 * 60 * 1000;

const PERSIST_ATTEMPTS = 3;
const PERSIST_RETRY_DELAY_MS = 150;
const TX_OPTIONS = { timeout: 20_000, maxWait: 20_000 };
/** Plazos locales de la base en las transacciones de la emisión: ninguna espera un candado ni corre una consulta para siempre. */
export const DB_LOCK_TIMEOUT_MS = 5_000;
export const DB_STATEMENT_TIMEOUT_MS = 15_000;
const LOCAL_TIMEOUTS = Prisma.sql`SELECT set_config('lock_timeout', ${String(DB_LOCK_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(DB_STATEMENT_TIMEOUT_MS)}, true)`;

/** ¿El error es de un plazo de la base (candado o consulta)? */
export function isDbTimeout(err: unknown): boolean {
  const text = `${(err as { code?: string })?.code ?? ''} ${(err as Error)?.message ?? ''}`;
  return /lock timeout|statement timeout|55P03|57014/i.test(text);
}

/** Cuántos comprobantes recorre como máximo una sincronización de la numeración. */
export const SYNC_LIMIT = 50;
const UNRESOLVED = ['EnCurso', 'SinGuardar'] as const;
/**
 * Lo que bloquea una serie: solo un intento en curso. Un intento «autorizado sin guardar» ya tiene su número tomado (se
 * respeta en la numeración) y su CAE guardado: no frena la emisión de los demás.
 */
const BLOCKING = ['EnCurso'] as const;
/** Los intentos que vienen de una marca de emisión retirada: bloquean su cobro, no la serie. */
export const LEGACY_HASH = 'marca-heredada';
const notLegacy = { NOT: { requestHash: LEGACY_HASH } };
/** Cuánto tiempo, como máximo, recorre un pedido de sincronización de la numeración. */
export const SYNC_BUDGET_MS = 20_000;
/** Un aviso por intento sin guardar y, después, como mucho un resumen por día. */
const ALERT_EVERY_MS = 24 * 60 * 60 * 1000;

export type DtoAny = EmitInvoiceDto | EmitNotaCreditoDto;

/** Datos del emisor copiados al comprobante: el PDF no cambia si después se edita el emisor. */
export interface IssuerSnapshot {
  cuit: string;
  businessName: string;
  fiscalCondition: string;
  businessAddress: string | null;
  ingresosBrutos: string | null;
}

/** Todo lo necesario para guardar el comprobante si ARCA lo autorizó y el guardado no llegó a hacerse. */
export interface AttemptPayload {
  dto: DtoAny;
  ivaArray: IvaLine[] | null;
  issuer: IssuerSnapshot;
  originalId: string | null;
  feeInstallmentId: string | null;
  ownerStatementId: string | null;
}

export interface Authorization {
  cae: string;
  caeFchVto: string; // yyyy-mm-dd
}

export type ReserveResult =
  | { kind: 'replay'; comprobanteId: string }
  | { kind: 'busy'; reason: 'key' | 'series' }
  | { kind: 'moved' }
  | { kind: 'reserved'; attempt: AttemptRow };

export type AttemptStatus = 'EnCurso' | 'SinGuardar' | 'Autorizado' | 'Liberado';

export interface AttemptRow {
  id: string;
  tenantId: string;
  issuerId: string;
  clientRequestId: string;
  puntoDeVenta: number;
  cbteTipo: number;
  environment: ArcaEnvironmentName;
  numero: number | null;
  requestHash: string;
  status: AttemptStatus;
  payload: AttemptPayload;
  originalComprobanteId: string | null;
  paymentId: string | null;
  impTotal: unknown;
  cae: string | null;
  caeFchVto: string | null;
  comprobanteId: string | null;
  lastError: string | null;
  sentAt: Date | null;
  inFlightUntil: Date | null;
  firstNotFoundAt: Date | null;
  claimedUntil: Date | null;
  reservedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesRef {
  tenantId: string;
  issuerId: string;
  puntoDeVenta: number;
  cbteTipo: number;
  environment: ArcaEnvironmentName;
}

export type ResolveOutcome =
  | { kind: 'authorized'; comprobante: any }
  | { kind: 'released' }
  | { kind: 'pending'; reason: string }
  | { kind: 'failed'; reason: string };

const CURRENCY_BY_MON_ID: Record<string, 'ARS' | 'USD'> = { PES: 'ARS', DOL: 'USD' };

const TYPE_BY_CBTE_TIPO: Record<number, ComprobanteType> = {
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

/** JSON con las claves ordenadas: dos pedidos iguales dan el mismo texto sea cual sea el orden de los campos. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashRequest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function seriesKey(series: SeriesRef): string {
  return `emit:${series.tenantId}:${series.issuerId}:${series.puntoDeVenta}:${series.cbteTipo}:${series.environment}`;
}

/** El mensaje que queda en el intento: corto y sin datos sensibles. */
function describe(err: unknown): string {
  return String((err as Error)?.message ?? err).slice(0, 400);
}

const digitsNoZeros = (value: string) => value.replace(/\D/g, '').replace(/^0+/, '') || '0';

/**
 * ¿El comprobante que devuelve ARCA es el del intento? Punto de venta, tipo, número, documento del receptor, total y
 * fecha tienen que coincidir; si no, el número lo usó otro comprobante (externo) y no se toma como propio.
 */
export function voucherMatchesAttempt(attempt: AttemptRow, found: WsfevAuthorizedVoucher): boolean {
  const dto = attempt.payload?.dto;
  if (!dto) return false; // un intento heredado no tiene pedido: no hay con qué comparar
  const expectedDoc = dto.receptor.docTipo === 99 ? '0' : digitsNoZeros(dto.receptor.docNro);
  return (
    found.PtoVta === attempt.puntoDeVenta &&
    found.CbteTipo === attempt.cbteTipo &&
    found.CbteDesde === attempt.numero &&
    digitsNoZeros(found.DocNro) === expectedDoc &&
    new Decimal(found.ImpTotal).equals(dto.impTotal) &&
    found.CbteFch === dto.cbteFch
  );
}

@Injectable()
export class EmissionService {
  private readonly logger = new Logger(EmissionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arca: ArcaService,
    private readonly audit: AuditService,
  ) {}

  private get attempts() {
    return this.prisma.client.emissionAttempt;
  }

  // ─── Lectura previa: un reintento ya resuelto no necesita nada más ──────────

  /**
   * El comprobante que dejó un pedido anterior con la misma clave. Solo si la huella del pedido coincide (la huella no
   * incluye las fechas, que cambian con el día): con cualquier otro contenido es un 409 `IDEMPOTENCY_KEY_REUSED`.
   */
  async findReplay(
    tenantId: string,
    environment: ArcaEnvironmentName,
    key: string,
    hash: string,
    legacy?: { issuerId: string; puntoDeVenta: number; cbteTipo: number; docNro: string; impTotal: string },
  ) {
    const attempt = (await this.attempts.findFirst({
      where: { tenantId, environment, clientRequestId: key },
    })) as unknown as AttemptRow | null;
    if (!attempt) {
      // Un comprobante de antes de los intentos: se compara por lo que tiene.
      const old = legacy ? await this.loadComprobante(tenantId, environment, key) : null;
      if (!old || !legacy) return null;
      const same =
        old.issuerId === legacy.issuerId &&
        old.puntoDeVenta === legacy.puntoDeVenta &&
        old.cbteTipo === legacy.cbteTipo &&
        old.docNro === legacy.docNro &&
        new Decimal(old.impTotal.toString()).equals(legacy.impTotal);
      if (!same) this.keyReused();
      return old;
    }
    // Con otro pedido (otro importe, moneda, receptor, emisor o serie) la misma clave es un conflicto, también si el
    // intento ya está autorizado: el comprobante de antes no es la respuesta a este pedido.
    if (attempt.status === 'Autorizado') {
      if (attempt.requestHash !== hash) this.keyReused();
      return this.loadComprobante(tenantId, environment, key);
    }
    if (attempt.status === 'SinGuardar') {
      // El CAE ya se conoce: se guarda sin consultar a ARCA ni comparar numeraciones.
      if (attempt.requestHash !== hash) this.keyReused();
      const saved = await this.persistFromAttempt(attempt.id, true);
      return saved;
    }
    if (attempt.status === 'EnCurso' && attempt.requestHash !== hash) this.keyReused();
    return null;
  }

  private keyReused(): never {
    throw new ConflictException({
      error: 'IDEMPOTENCY_KEY_REUSED',
      message: 'clientRequestId was already used for a different voucher',
    });
  }

  private loadComprobante(tenantId: string, environment: ArcaEnvironmentName, clientRequestId: string) {
    return this.prisma.client.comprobante.findFirst({
      where: { tenantId, environment, clientRequestId },
      include: { payment: true, originalComprobante: true, creditNotes: true },
    });
  }

  // ─── Transiciones de estado: siempre condicionales, con control de filas ────

  /** Cambia el intento solo si sigue en alguno de los estados esperados; devuelve si lo cambió. */
  private async transition(id: string, from: readonly AttemptStatus[], data: Record<string, unknown>): Promise<boolean> {
    const result = await this.attempts.updateMany({ where: { id, status: { in: [...from] } }, data });
    return result.count === 1;
  }

  /** ARCA rechazó el pedido (o se comprobó que no existe): el número vuelve a estar libre. Solo desde "en curso". */
  async release(attemptId: string, message: string): Promise<boolean> {
    return this.transition(attemptId, ['EnCurso'], {
      status: 'Liberado',
      numero: null,
      lastError: message.slice(0, 400),
      claimedUntil: null,
    });
  }

  /** Se va a llamar a ARCA: desde acá el intento tiene un plazo propio para darse por abandonado. */
  async markSent(attemptId: string): Promise<boolean> {
    const now = new Date();
    return this.transition(attemptId, ['EnCurso'], {
      sentAt: now,
      inFlightUntil: new Date(now.getTime() + ATTEMPT_INFLIGHT_MS),
      lastError: null,
    });
  }

  /** Se perdió la respuesta: el intento sigue en curso, marcado para conciliarlo pasado el margen. */
  async markIndeterminate(attemptId: string, message: string): Promise<void> {
    try {
      await this.transition(attemptId, ['EnCurso'], { lastError: message.slice(0, 400) });
    } catch (err) {
      this.logger.error(`Could not mark attempt ${attemptId} as unresolved: ${describe(err)}`);
    }
  }

  /** El CAE y su vencimiento quedan en el intento apenas ARCA responde: de ahí en más no hace falta consultar. */
  private async storeAuthorization(attempt: AttemptRow, auth: Authorization): Promise<void> {
    const data = { status: 'SinGuardar' as const, cae: auth.cae, caeFchVto: auth.caeFchVto, lastError: null, claimedUntil: null };
    // Escribir el CAE reintenta (como el guardado del comprobante): si la base falla un instante, el CAE no se pierde. Si sigue
    // fallando queda en el registro con todo lo que hace falta para ubicarlo, y el intento sigue «en curso» para la conciliación.
    let stored: { count: number } | null = null;
    for (let tryNumber = 1; tryNumber <= PERSIST_ATTEMPTS && !stored; tryNumber++) {
      try {
        stored = await this.attempts.updateMany({ where: { id: attempt.id, status: 'EnCurso', numero: attempt.numero }, data });
      } catch (err) {
        this.logger.warn(`The authorization of attempt ${attempt.id} could not be written (try ${tryNumber}/${PERSIST_ATTEMPTS}): ${describe(err)}`);
        if (tryNumber === PERSIST_ATTEMPTS) {
          this.logger.error(
            `ARCA authorised attempt ${attempt.id} (series ${attempt.puntoDeVenta}-${attempt.numero}, CAE ${auth.cae}, due ${auth.caeFchVto}) but the CAE could not be written: the reconciliation will recover it`,
          );
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, PERSIST_RETRY_DELAY_MS * tryNumber));
      }
    }
    if (stored && stored.count === 1) return;
    // Alguien lo liberó mientras ARCA autorizaba (no debería pasar con el plazo por intento): se lo vuelve a levantar.
    // Si otro intento tomó ese número mientras tanto, la unicidad lo impide: queda dicho y a la vista, con el CAE en el registro.
    try {
      const restored = await this.attempts.updateMany({
        where: { id: attempt.id, status: 'Liberado' },
        data: { ...data, numero: attempt.numero },
      });
      if (restored.count !== 1) {
        this.logger.error(`Attempt ${attempt.id} changed state while ARCA was authorizing CAE ${auth.cae}`);
      }
    } catch (err) {
      this.logger.error(`Attempt ${attempt.id} could not be restored for CAE ${auth.cae}: ${describe(err)}`);
    }
  }

  // ─── Conciliación ───────────────────────────────────────────────────────────

  /** ¿Se puede conciliar ya? Con el CAE guardado sí; si no, pasado el margen desde el último envío y vencido su plazo. */
  private due(attempt: AttemptRow, now = Date.now()): boolean {
    if (attempt.status === 'SinGuardar' || this.resolvesLocally(attempt)) return true;
    const sent = (attempt.sentAt ?? attempt.reservedAt).getTime();
    const waited = now >= sent + reconcileMarginMs();
    const abandoned = attempt.lastError != null || (attempt.inFlightUntil != null && attempt.inFlightUntil.getTime() <= now);
    return waited && abandoned;
  }

  /**
   * Resuelve los intentos sin resolver de una serie que ya no tienen quien los espere. Un fallo de un intento no frena a
   * los otros ni a la emisión: queda en el intento y se ve en la lista de pendientes.
   */
  async settleSeries(series: SeriesRef): Promise<void> {
    const pending = (await this.attempts.findMany({
      where: {
        tenantId: series.tenantId,
        issuerId: series.issuerId,
        puntoDeVenta: series.puntoDeVenta,
        cbteTipo: series.cbteTipo,
        environment: series.environment,
        status: { in: [...UNRESOLVED] },
      },
      orderBy: { numero: 'asc' },
    })) as unknown as AttemptRow[];
    for (const attempt of pending) {
      if (!this.due(attempt)) continue;
      await this.resolveAttempt(attempt);
    }
  }

  /** Toma el arrendamiento con una escritura condicional atómica; devuelve la marca que lo identifica, o `null` si lo tiene otra instancia. */
  private async claim(id: string): Promise<Date | null> {
    const now = new Date();
    const until = new Date(now.getTime() + CLAIM_MS + randomInt(1000));
    const result = await this.attempts.updateMany({
      where: {
        id,
        status: { in: [...UNRESOLVED] },
        OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }],
      },
      data: { claimedUntil: until },
    });
    return result.count === 1 ? until : null;
  }

  /**
   * Concilia un intento. Nunca lanza: devuelve qué pasó. `force` salta el margen de espera (la acción de un
   * administrador o un rechazo por número usado), pero no el de las dos respuestas 602 para liberar.
   */
  async resolveAttempt(attempt: AttemptRow, options: { force?: boolean } = {}): Promise<ResolveOutcome> {
    const token = await this.claim(attempt.id);
    if (!token) return { kind: 'pending', reason: 'another instance is working on it' };
    try {
      const fresh = (await this.attempts.findFirst({ where: { id: attempt.id } })) as unknown as AttemptRow | null;
      if (!fresh) return { kind: 'failed', reason: 'the attempt does not exist' };
      // Un intento que viene de una marca de emisión vieja no tiene los datos del comprobante: no hay nada que consultar ni
      // guardar; un Admin lo resuelve a mano después de verificar en ARCA.
      if (!fresh.payload?.dto) return await this.resolveLegacy(fresh, options.force === true);
      if (fresh.status === 'Autorizado') {
        return { kind: 'authorized', comprobante: await this.loadComprobante(fresh.tenantId, fresh.environment, fresh.clientRequestId) };
      }
      if (fresh.status === 'Liberado') return { kind: 'released' };
      if (fresh.status === 'SinGuardar') {
        return { kind: 'authorized', comprobante: await this.persistFromAttempt(fresh.id, false) };
      }
      if (!options.force && !this.due(fresh)) return { kind: 'pending', reason: 'waiting the margin after the last request' };
      return await this.consult(fresh);
    } catch (err) {
      const reason = describe(err);
      this.logger.error(`Attempt ${attempt.id} could not be resolved: ${reason}`);
      await this.attempts.updateMany({ where: { id: attempt.id, status: { in: [...UNRESOLVED] } }, data: { lastError: reason } });
      return { kind: 'failed', reason };
    } finally {
      // Solo se libera el arrendamiento propio: si venció y otra instancia tomó uno nuevo, no se le toca.
      await this.attempts.updateMany({ where: { id: attempt.id, claimedUntil: token }, data: { claimedUntil: null } });
    }
  }

  /**
   * Un intento que viene de una marca de emisión retirada no tiene el pedido, pero conoce serie y número. Se consulta en ARCA:
   * si el comprobante existe (y, si la marca ya tenía CAE, es el mismo) se registra por el camino protegido con lo que devuelve
   * la consulta; si ARCA confirma DOS veces, separadas por el margen, que no existe, se cierra. Uno con CAE conocido nunca se
   * libera solo. Lo simulado no tiene contra qué consultarse: se cierra, con constancia en la auditoría.
   */
  private async resolveLegacy(attempt: AttemptRow, force: boolean): Promise<ResolveOutcome> {
    const legacy = (attempt.payload as { legacy?: { numero?: number } } | null)?.legacy;
    const numero = attempt.numero ?? legacy?.numero ?? null;
    if (numero == null) return { kind: 'failed', reason: 'legacy attempt without a series number: verify in ARCA and release it from the fiscal settings' };
    if (!force && !this.due(attempt)) return { kind: 'pending', reason: 'waiting the margin after the last request' };
    if (attempt.environment === 'simulado') {
      const closed = await this.release(attempt.id, 'legacy simulated mark closed: the simulator has nothing to query');
      if (closed) {
        await this.audit.record(this.prisma.client, {
          action: 'UPDATE',
          entity: attempt.paymentId ? 'Payment' : 'EmissionAttempt',
          entityId: attempt.paymentId ?? attempt.id,
          tenantId: attempt.tenantId,
          metadata: { operation: 'emission-attempt-legacy-simulated-closed', attemptId: attempt.id, numero, cae: attempt.cae },
        });
      }
      return closed ? { kind: 'released' } : { kind: 'pending', reason: 'the attempt changed state' };
    }
    let found: WsfevAuthorizedVoucher | null;
    try {
      found = await this.arca.getVoucher(attempt.tenantId, attempt.issuerId, attempt.puntoDeVenta, attempt.cbteTipo, numero, attempt.environment);
    } catch (err) {
      const reason = describe(err);
      await this.attempts.updateMany({ where: { id: attempt.id, status: { in: [...UNRESOLVED] } }, data: { lastError: reason } });
      return { kind: 'pending', reason };
    }
    if (found) {
      if (attempt.cae && attempt.cae !== found.CAE) {
        return { kind: 'failed', reason: `ARCA has the voucher ${numero} with another CAE (${found.CAE}) than the mark (${attempt.cae}): verify it in ARCA` };
      }
      // Sin CAE conocido, el comprobante que ARCA tiene en ese número puede ser de OTRA emisión: solo se toma como propio si
      // coincide con lo que se sabe de este cobro y ningún otro intento tiene el número; si no, queda para un Admin, con aviso.
      const doubt = await this.legacyDoubt(attempt, found);
      if (doubt) {
        await this.attempts.updateMany({ where: { id: attempt.id, status: { in: [...UNRESOLVED] } }, data: { lastError: doubt.slice(0, 400) } });
        await notifyUnresolvedClaimOnce(this.prisma.client, attempt.tenantId, attempt.id).catch((e: Error) =>
          this.logger.error(`Could not notify the unresolved legacy attempt ${attempt.id}: ${e.message}`),
        );
        return { kind: 'failed', reason: doubt };
      }
      return { kind: 'authorized', comprobante: await this.registerLegacy(attempt, found, 'reconciliation') };
    }
    if (attempt.cae) {
      return { kind: 'failed', reason: 'the mark had a CAE but ARCA has no voucher with that number: verify it in ARCA before releasing it' };
    }
    const now = new Date();
    if (!attempt.firstNotFoundAt) {
      await this.attempts.updateMany({ where: { id: attempt.id, status: 'EnCurso' }, data: { firstNotFoundAt: now } });
      return { kind: 'pending', reason: 'first "not found" answer from ARCA: one more is needed before closing the legacy mark' };
    }
    if (now.getTime() - attempt.firstNotFoundAt.getTime() < reconcileMarginMs()) {
      return { kind: 'pending', reason: 'waiting the margin between the two "not found" answers' };
    }
    const released = await this.release(attempt.id, 'ARCA has no voucher with the number of the legacy mark (two answers)');
    return released ? { kind: 'released' } : { kind: 'pending', reason: 'the attempt changed state' };
  }

  /**
   * Registra por el camino protegido el comprobante de un intento heredado con lo que devuelve ARCA (nada inventado): el
   * candado de la serie, el cobro bloqueado y releído (si se anuló queda «requiere nota de crédito», con aviso), y la
   * auditoría dice que viene de una marca heredada.
   */
  async registerLegacy(attempt: AttemptRow, found: WsfevAuthorizedVoucher, source: 'reconciliation' | 'numbering-sync') {
    // Registra lo que ARCA ya autorizó: también si el emisor se dio de baja después (ADR-0020).
    const issuerRow = await this.prisma.client.arcaIssuer.findFirst({
      where: { id: attempt.issuerId, tenantId: attempt.tenantId, ...includeDeleted() },
    });
    if (!issuerRow) throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: 'Issuer not found' });
    const issuer: IssuerSnapshot = {
      cuit: issuerRow.cuit,
      businessName: issuerRow.businessName,
      fiscalCondition: issuerRow.fiscalCondition,
      businessAddress: issuerRow.businessAddress ?? null,
      ingresosBrutos: issuerRow.ingresosBrutos ?? null,
    };
    const series: SeriesRef = {
      tenantId: attempt.tenantId,
      issuerId: attempt.issuerId,
      puntoDeVenta: attempt.puntoDeVenta,
      cbteTipo: attempt.cbteTipo,
      environment: attempt.environment,
    };
    return this.prisma.client.$transaction(async (tx: any) => {
      await tx.$queryRaw(LOCAL_TIMEOUTS);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${seriesKey(series)}))::text AS locked`);
      const fresh = (await tx.emissionAttempt.findFirst({ where: { id: attempt.id } })) as AttemptRow | null;
      if (!fresh || !(UNRESOLVED as readonly string[]).includes(fresh.status)) {
        throw new ConflictException({ error: 'ATTEMPT_ALREADY_RESOLVED', message: 'The attempt was already resolved' });
      }
      const include = { payment: true, originalComprobante: true, creditNotes: true };
      const existing = await tx.comprobante.findFirst({ where: { ...series, numero: found.CbteDesde }, include });
      if (existing) throw new ConflictException({ error: 'NUMBER_TAKEN', message: 'The number already belongs to another voucher' });
      const lockedVoidedAt = attempt.paymentId ? (await lockPayment(tx, attempt.tenantId, attempt.paymentId))?.voidedAt ?? null : null;
      // Solo una factura o una nota de débito requiere su nota de crédito (la regla única de `payment-fiscal-status`).
      const voidedAt = lockedVoidedAt && isCreditable(attempt.cbteTipo) ? lockedVoidedAt : null;
      const reason = 'ARCA lo autorizó sobre un cobro que se anuló mientras se emitía: hay que emitir su nota de crédito.';
      const comprobante = await tx.comprobante.create({
        data: {
          ...this.externalVoucherData(series, issuer, found),
          origin: 'plataforma',
          paymentId: attempt.paymentId ?? null,
          clientRequestId: attempt.clientRequestId,
          ...(voidedAt ? { requiresCreditNote: true, requiresCreditNoteReason: reason } : {}),
        },
        include,
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'Comprobante',
        entityId: comprobante.id,
        tenantId: attempt.tenantId,
        metadata: {
          operation: 'comprobante.registered-from-legacy-claim',
          source,
          attemptId: attempt.id,
          legacyClaim: (attempt.payload as { legacyClaim?: string } | null)?.legacyClaim ?? null,
          paymentId: attempt.paymentId,
          cae: found.CAE,
          cbteTipo: attempt.cbteTipo,
          puntoDeVenta: attempt.puntoDeVenta,
          numero: found.CbteDesde,
          requiresCreditNote: Boolean(voidedAt),
        },
      });
      if (voidedAt) {
        await notifyManagers(tx, attempt.tenantId, {
          title: 'Comprobante sobre un cobro anulado',
          message: `ARCA autorizó el comprobante ${attempt.puntoDeVenta}-${found.CbteDesde} (CAE ${found.CAE}) sobre un cobro que se anuló mientras se emitía. Quedó registrado y marcado «requiere nota de crédito»: emití su nota de crédito.`,
          entityType: 'Comprobante',
          entityId: comprobante.id,
        });
      }
      const closed = await tx.emissionAttempt.updateMany({
        where: { id: attempt.id, status: { in: [...UNRESOLVED] } },
        data: { status: 'Autorizado', comprobanteId: comprobante.id, numero: found.CbteDesde, cae: found.CAE, caeFchVto: found.CAEFchVto, lastError: null, claimedUntil: null },
      });
      if (closed.count !== 1) throw new Error('the attempt changed state while the voucher was being registered');
      return comprobante;
    }, TX_OPTIONS);
  }

  /** Pregunta a ARCA por el número reservado. "No existe" exige dos 602 separados por el margen para liberar. */
  private async consult(attempt: AttemptRow): Promise<ResolveOutcome> {
    if (attempt.numero == null) {
      await this.release(attempt.id, 'attempt without a reserved number');
      return { kind: 'released' };
    }
    if (this.resolvesLocally(attempt)) return this.resolveSimulated(attempt);
    let found: WsfevAuthorizedVoucher | null;
    try {
      found = await this.arca.getVoucher(
        attempt.tenantId,
        attempt.issuerId,
        attempt.puntoDeVenta,
        attempt.cbteTipo,
        attempt.numero,
        attempt.environment,
      );
    } catch (err) {
      const reason = describe(err);
      await this.attempts.updateMany({ where: { id: attempt.id, status: 'EnCurso' }, data: { lastError: reason } });
      return { kind: 'pending', reason };
    }
    if (found) {
      if (!voucherMatchesAttempt(attempt, found)) {
        // El número lo usó otro comprobante (emitido por fuera): el pedido nuestro no se autorizó con ese número.
        await this.release(attempt.id, `number ${attempt.numero} belongs to another voucher in ARCA`);
        return { kind: 'released' };
      }
      await this.storeAuthorization(attempt, { cae: found.CAE, caeFchVto: found.CAEFchVto });
      const comprobante = await this.persistFromAttempt(attempt.id, false);
      this.logger.warn(`Attempt ${attempt.id} had been authorized by ARCA (CAE ${found.CAE}): voucher recovered`);
      return { kind: 'authorized', comprobante };
    }
    // 602 explícito.
    const now = new Date();
    if (!attempt.firstNotFoundAt) {
      await this.attempts.updateMany({ where: { id: attempt.id, status: 'EnCurso' }, data: { firstNotFoundAt: now } });
      return { kind: 'pending', reason: 'first "not found" answer from ARCA: one more is needed before freeing the number' };
    }
    if (now.getTime() - attempt.firstNotFoundAt.getTime() < reconcileMarginMs()) {
      return { kind: 'pending', reason: 'waiting the margin between the two "not found" answers' };
    }
    const released = await this.release(attempt.id, 'ARCA has no voucher with the reserved number (two answers)');
    return released ? { kind: 'released' } : { kind: 'pending', reason: 'the attempt changed state' };
  }

  /**
   * Un intento simulado se resuelve contra la base cuando el simulador YA NO está encendido (se apagó `ARCA_MOCK`): no hay
   * cliente con el que consultarlo y no puede trabar el paso a homologación o a producción. Con el simulador encendido se
   * consulta como cualquier otro, porque es él quien recuerda lo que autorizó.
   */
  private resolvesLocally(attempt: AttemptRow): boolean {
    return attempt.environment === 'simulado' && process.env['ARCA_MOCK'] !== '1';
  }

  /**
   * Un intento simulado se resuelve contra la base: el simulador numera desde ella, así que ese número lo tomó este
   * pedido (hay un comprobante con su clave), otro (se libera) o nadie (se libera). Nunca queda esperando a ARCA, ni
   * traba el paso a homologación o a producción.
   */
  private async resolveSimulated(attempt: AttemptRow): Promise<ResolveOutcome> {
    const series: SeriesRef = {
      tenantId: attempt.tenantId,
      issuerId: attempt.issuerId,
      puntoDeVenta: attempt.puntoDeVenta,
      cbteTipo: attempt.cbteTipo,
      environment: attempt.environment,
    };
    const existing = await this.prisma.client.comprobante.findFirst({ where: { ...series, numero: attempt.numero as number } });
    if (existing && existing.clientRequestId === attempt.clientRequestId) {
      await this.transition(attempt.id, ['EnCurso', 'SinGuardar'], {
        status: 'Autorizado',
        comprobanteId: existing.id,
        lastError: null,
        claimedUntil: null,
      });
      return { kind: 'authorized', comprobante: existing };
    }
    const released = await this.release(attempt.id, existing ? 'the simulated number belongs to another voucher' : 'the simulator did not authorize the voucher');
    return released ? { kind: 'released' } : { kind: 'pending', reason: 'the attempt changed state' };
  }

  // ─── Sincronía con ARCA ─────────────────────────────────────────────────────

  private seriesWhere(series: SeriesRef) {
    return {
      tenantId: series.tenantId,
      issuerId: series.issuerId,
      puntoDeVenta: series.puntoDeVenta,
      cbteTipo: series.cbteTipo,
      environment: series.environment,
    };
  }

  /** Último número que tiene el sistema para la serie y el ambiente (comprobantes e intentos sin resolver). */
  async localLast(series: SeriesRef, db: any = this.prisma.client): Promise<number> {
    const where = this.seriesWhere(series);
    const [comprobante, attempt] = await Promise.all([
      db.comprobante.aggregate({ where, _max: { numero: true } }),
      // También los intentos ya autorizados: entre leer los comprobantes y leer los intentos, uno puede pasar de «sin guardar»
      // a «autorizado» con su comprobante, y los dos se leen en consultas separadas.
      db.emissionAttempt.aggregate({ where: { ...where, status: { in: [...UNRESOLVED, 'Autorizado'] } }, _max: { numero: true } }),
    ]);
    return Math.max(comprobante._max.numero ?? 0, attempt._max.numero ?? 0);
  }

  /**
   * Compara el último número autorizado por ARCA con el del sistema. Si ARCA está adelantado el punto de venta se usó
   * por fuera del sistema: no se emite sobre una numeración que no se conoce y se explica la acción de sincronizar.
   * Devuelve el número que corresponde emitir.
   */
  async expectedNumber(series: SeriesRef): Promise<number> {
    // Un intento sin resolver (de otro pedido, o que no se pudo conciliar) cuenta en la numeración del sistema pero
    // ARCA aún no lo autorizó (o no se sabe): no es un desfase, hay que esperar a que se resuelva.
    const unresolved = await this.attempts.count({ where: { ...this.seriesWhere(series), status: { in: [...BLOCKING] }, ...notLegacy } });
    if (unresolved > 0) {
      throw new ConflictException({
        error: 'EMISSION_IN_PROGRESS', params: { reason: 'series' },
        message:
          'Another voucher of this series is being emitted or is waiting for ARCA: retry in a moment. ' +
          'If it does not clear, an administrator can see the unresolved attempts in the fiscal settings',
      });
    }
    const local = await this.localLast(series);
    const remote = await this.arca.getLastVoucher(
      series.tenantId,
      series.issuerId,
      series.puntoDeVenta,
      series.cbteTipo,
      series.environment,
    );
    if (remote !== local) {
      throw new ConflictException({
        error: 'ARCA_DESYNC', params: { remote, local },
        message:
          remote > local
            ? `ARCA already authorized up to number ${remote} on this point of sale but the system only has up to ${local}: ` +
              'the point of sale was used outside the system. An administrator can run "Sync numbering" in the fiscal ' +
              'settings to recover the vouchers the system lost and register the rest as external ones'
            : `ARCA reports number ${remote} as the last authorized but the system has stored up to ${local}`,
        arcaLast: remote,
        systemLast: local,
      });
    }
    return local + 1;
  }

  // ─── Reserva ────────────────────────────────────────────────────────────────

  /**
   * Reserva el número: una transacción corta, con el candado de la serie, que valida TODO lo que puede hacer fallar el
   * guardado (el cobro, el estado de cuenta y la cuota de honorario existen y son de la inmobiliaria, con bloqueo de
   * fila), revisa la clave, el número y (en una nota de crédito) el tope del original, e inserta el intento.
   */
  async reserve(args: {
    series: SeriesRef;
    key: string;
    hash: string;
    payload: AttemptPayload;
    impTotal: string;
    expectedNumero: number;
  }): Promise<ReserveResult> {
    const { series } = args;
    return this.prisma.client.$transaction(async (tx: any): Promise<ReserveResult> => {
      await tx.$queryRaw(LOCAL_TIMEOUTS);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${seriesKey(series)}))::text AS locked`);

      const byKey = (await tx.emissionAttempt.findFirst({
        where: { tenantId: series.tenantId, environment: series.environment, clientRequestId: args.key },
      })) as AttemptRow | null;
      if (byKey) {
        if (byKey.status === 'Autorizado') {
          if (byKey.requestHash !== args.hash) this.keyReused();
          const done = await tx.comprobante.findFirst({
            where: { tenantId: series.tenantId, environment: series.environment, clientRequestId: args.key },
            select: { id: true },
          });
          if (done) return { kind: 'replay', comprobanteId: done.id };
        } else if (byKey.status === 'EnCurso' || byKey.status === 'SinGuardar') {
          if (byKey.requestHash !== args.hash) this.keyReused();
          return { kind: 'busy', reason: 'key' };
        }
      } else {
        // Comprobantes de antes de los intentos: se comparan por lo que tienen.
        const legacy = await tx.comprobante.findFirst({
          where: { tenantId: series.tenantId, environment: series.environment, clientRequestId: args.key },
        });
        if (legacy) {
          const sameVoucher =
            legacy.issuerId === series.issuerId &&
            legacy.puntoDeVenta === series.puntoDeVenta &&
            legacy.cbteTipo === series.cbteTipo &&
            legacy.docNro === args.payload.dto.receptor.docNro &&
            new Decimal(legacy.impTotal.toString()).equals(args.impTotal);
          if (!sameVoucher) this.keyReused();
          return { kind: 'replay', comprobanteId: legacy.id };
        }
      }

      const inFlight = await tx.emissionAttempt.count({
        where: {
          ...this.seriesWhere(series),
          status: { in: [...BLOCKING] },
          NOT: [{ requestHash: LEGACY_HASH }, ...(byKey ? [{ id: byKey.id }] : [])],
        },
      });
      if (inFlight > 0) return { kind: 'busy', reason: 'series' };

      // ARCA rechaza (10016) un comprobante con fecha anterior a la del último autorizado de la serie: se avisa antes de
      // reservar, no después de pasar por un rechazo que deja la serie esperando.
      await this.assertDateNotBeforeLast(tx, series, args.payload.dto.cbteFch);

      const numero = (await this.localLast(series, tx)) + 1;
      if (numero !== args.expectedNumero) return { kind: 'moved' };

      // Todo lo que puede hacer fallar el alta del comprobante se comprueba ACÁ, con la fila bloqueada, y no después
      // de que ARCA autorizó.
      await this.assertReferences(tx, series.tenantId, args.payload, byKey?.id ?? null);

      if (args.payload.originalId && voucherTypeInfo(args.payload.dto.cbteTipo)?.kind === 'credito') {
        await this.assertCreditWithinOriginal(tx, series.tenantId, series.environment, args.payload, args.key, args.impTotal);
      }

      const data = {
        puntoDeVenta: series.puntoDeVenta,
        cbteTipo: series.cbteTipo,
        environment: series.environment,
        numero,
        requestHash: args.hash,
        status: 'EnCurso' as const,
        payload: JSON.parse(JSON.stringify(args.payload)),
        originalComprobanteId: args.payload.originalId,
        paymentId: args.payload.dto.paymentId ?? null,
        impTotal: args.impTotal,
        cae: null,
        caeFchVto: null,
        comprobanteId: null,
        lastError: null,
        sentAt: null,
        inFlightUntil: new Date(Date.now() + ATTEMPT_INFLIGHT_MS),
        firstNotFoundAt: null,
        claimedUntil: null,
        // Una fila liberada que se reutiliza empieza su ventana de nuevo.
        reservedAt: new Date(),
      };
      const attempt = byKey
        ? await tx.emissionAttempt.update({ where: { id: byKey.id }, data })
        : await tx.emissionAttempt.create({
            data: { tenantId: series.tenantId, issuerId: series.issuerId, clientRequestId: args.key, ...data },
          });
      return { kind: 'reserved', attempt: attempt as AttemptRow };
    }, TX_OPTIONS);
  }

  private async assertDateNotBeforeLast(tx: any, series: SeriesRef, cbteFch: string | undefined): Promise<void> {
    if (!cbteFch) return;
    const last = await tx.comprobante.findFirst({
      where: this.seriesWhere(series),
      orderBy: { cbteFch: 'desc' },
      select: { cbteFch: true, numero: true },
    });
    let lastDay: string | null = last?.cbteFch ? new Date(last.cbteFch).toISOString().slice(0, 10) : null;
    // Un comprobante autorizado sin guardar ya tiene su fecha en ARCA aunque todavía no esté en la tabla de comprobantes.
    const unsaved = (await tx.emissionAttempt.findMany({
      where: { ...this.seriesWhere(series), status: 'SinGuardar' },
      select: { payload: true },
    })) as Array<{ payload: AttemptPayload }>;
    for (const attempt of unsaved) {
      const day = attempt.payload?.dto?.cbteFch;
      if (day && (!lastDay || day > lastDay)) lastDay = day;
    }
    if (lastDay && cbteFch < lastDay) {
      throw new BadRequestException({
        error: 'CBTE_DATE_BEFORE_LAST', params: { voucherDate: cbteFch, lastDate: lastDay },
        message: `The voucher date ${cbteFch} is earlier than the date of the last voucher of this series (${lastDay}): ARCA does not accept it. Use a date on or after ${lastDay}`,
        lastDate: lastDay,
      });
    }
  }

  /**
   * El cobro, el estado de cuenta del locador y la cuota de honorario tienen que existir y ser de la inmobiliaria. El
   * cobro se bloquea (`FOR UPDATE`): así la comprobación de "hay una emisión en curso sobre este cobro" (los intentos sin
   * resolver con su `paymentId`) y una anulación del cobro se serializan. Al integrar la anulación de cobros se agrega
   * acá la comprobación de que el cobro no esté anulado.
   */
  private async assertReferences(tx: any, tenantId: string, payload: AttemptPayload, ownAttemptId: string | null): Promise<void> {
    // Una nota de crédito no toma el cobro (su `paymentId` es solo una referencia): acreditar el comprobante de un cobro anulado
    // tiene que poder hacerse, y no frena ni la frena otra emisión sobre el cobro.
    const paymentId = isCreditable(payload.dto.cbteTipo) ? payload.dto.paymentId : undefined;
    if (paymentId) {
      // Se bloquea la fila del cobro (la misma que bloquea la anulación) y se vuelve a leer: ningún comprobante sobre un cobro
      // anulado, y una sola emisión viva por cobro.
      const payment = await lockPayment(tx, tenantId, paymentId);
      if (!payment) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
      if (payment.voidedAt) throw new ConflictException({ error: 'PAYMENT_VOIDED', message: 'The payment was voided' });
      await this.assertNoOtherLiveEmission(tx, paymentId, ownAttemptId);
    }
    if (payload.ownerStatementId) {
      const statement = await tx.ownerStatement.findFirst({ where: { id: payload.ownerStatementId, tenantId }, select: { id: true } });
      if (!statement) throw new NotFoundException({ error: 'STATEMENT_NOT_FOUND', message: 'Owner statement not found' });
    }
    if (payload.feeInstallmentId) {
      const installment = await tx.feeInstallment.findFirst({ where: { id: payload.feeInstallmentId, tenantId }, select: { id: true } });
      if (!installment) throw new NotFoundException({ error: 'FEE_INSTALLMENT_NOT_FOUND', message: 'Fee installment not found' });
    }
  }

  /** Otra emisión viva sobre el mismo cobro (un intento sin resolver que todavía cuenta): 409. */
  private async assertNoOtherLiveEmission(db: any, paymentId: string, ownAttemptId: string | null): Promise<void> {
    const others = (await db.emissionAttempt.findMany({
      where: { paymentId, status: { in: [...UNRESOLVED] }, ...(ownAttemptId ? { NOT: { id: ownAttemptId } } : {}) },
      select: { id: true, status: true, reservedAt: true, sentAt: true },
    })) as Array<{ id: string; status: string; reservedAt: Date; sentAt: Date | null }>;
    const now = Date.now();
    const live = others.some(
      (a) => a.status === 'SinGuardar' || a.sentAt != null || a.reservedAt.getTime() > now - INVOICING_CLAIM_TTL_MS,
    );
    if (live) {
      throw new ConflictException({
        error: 'PAYMENT_INVOICE_IN_PROGRESS',
        message: 'Ya hay una emisión de comprobante sobre este cobro que no terminó: esperá a que termine.',
      });
    }
  }

  /**
   * Antes de ponerse en la cola de la serie: el cobro existe, no está anulado y no hay otra emisión viva. Es una lectura sin
   * bloqueo (responde enseguida aunque haya otra emisión esperando a ARCA); la reserva lo vuelve a comprobar con el cobro
   * bloqueado.
   */
  async assertPaymentAvailable(tenantId: string, paymentId: string, ownKey: string): Promise<void> {
    const payment = await this.prisma.client.payment.findFirst({ where: { id: paymentId, tenantId }, select: { voidedAt: true } });
    if (!payment) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
    if (payment.voidedAt) throw new ConflictException({ error: 'PAYMENT_VOIDED', message: 'The payment was voided' });
    const own = (await this.attempts.findFirst({ where: { tenantId, clientRequestId: ownKey, paymentId }, select: { id: true } })) as { id: string } | null;
    await this.assertNoOtherLiveEmission(this.prisma.client, paymentId, own?.id ?? null);
  }

  /** ¿Hay una emisión sin resolver sobre este cobro? Sirve para impedir su anulación mientras tanto. */
  async hasUnresolvedForPayment(tenantId: string, paymentId: string): Promise<boolean> {
    const count = await this.attempts.count({ where: { tenantId, paymentId, status: { in: [...UNRESOLVED] } } });
    return count > 0;
  }

  /**
   * Con el original bloqueado (`FOR UPDATE`), suma lo ya acreditado por notas emitidas y por notas sin resolver y
   * comprueba que la nueva no pase del total ni de ninguna alícuota.
   */
  private async assertCreditWithinOriginal(
    tx: any,
    tenantId: string,
    environment: ArcaEnvironmentName,
    payload: AttemptPayload,
    ownKey: string,
    impTotal: string,
  ): Promise<void> {
    const originalId = payload.originalId as string;
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "comprobantes" WHERE "id" = ${originalId} FOR UPDATE`);
    const { original, credited } = await this.creditState(tx, tenantId, environment, originalId, ownKey);
    assertWithinOriginal(original, credited, creditedOfRequest(impTotal, payload.dto, payload.ivaArray));
  }

  /**
   * El original de una nota de crédito y lo que ya acreditan las notas emitidas y las que están en curso (sin contar la del
   * pedido `ownKey`), en el formato del tope. La reserva lo lee con el original bloqueado; la vista previa y «Anular», sin
   * bloquear (la reserva lo vuelve a comprobar).
   */
  async creditState(db: any, tenantId: string, environment: ArcaEnvironmentName, originalId: string, ownKey: string | null) {
    const row = await db.comprobante.findFirst({ where: { id: originalId, tenantId } });
    if (!row) {
      throw new ConflictException({
        error: 'ORIGINAL_NOT_FOUND',
        message: 'The associated voucher was not emitted by this system',
      });
    }
    const notes = await db.comprobante.findMany({
      where: { tenantId, originalComprobanteId: originalId },
      select: { impTotal: true, impNeto: true, impIva: true, impTotConc: true, impOpEx: true, impTrib: true, ivaArray: true, tributos: true },
    });
    const inProgress = await db.emissionAttempt.findMany({
      where: {
        tenantId,
        environment,
        originalComprobanteId: originalId,
        status: { in: [...UNRESOLVED] },
        ...(ownKey ? { NOT: { clientRequestId: ownKey } } : {}),
      },
      select: { impTotal: true, payload: true },
    });
    return {
      row,
      original: creditedOfVoucher(row),
      credited: [
        ...notes.map(creditedOfVoucher),
        ...inProgress.map((a: any) => creditedOfRequest(a.impTotal.toString(), (a.payload as AttemptPayload).dto, (a.payload as AttemptPayload).ivaArray)),
      ],
      // El detalle de tributos de cada nota, en el mismo orden que `credited` (lo usa «Anular» para repartir lo pendiente).
      tributos: [...notes.map((n: any) => n.tributos ?? null), ...inProgress.map((a: any) => (a.payload as AttemptPayload).dto.tributos ?? null)] as unknown[],
    };
  }

  // ─── Cierre ─────────────────────────────────────────────────────────────────

  /** El comprobante a guardar a partir del intento y de lo que autorizó ARCA. */
  buildComprobanteData(attempt: AttemptRow, auth: Authorization) {
    const { dto, ivaArray, issuer, originalId, feeInstallmentId, ownerStatementId } = attempt.payload;
    const day = (value?: string) => (value ? new Date(`${value}T00:00:00Z`) : null);
    const currency = CURRENCY_BY_MON_ID[dto.monId ?? 'PES'] ?? 'ARS';
    return {
      tenantId: attempt.tenantId,
      issuerId: attempt.issuerId,
      paymentId: dto.paymentId ?? null,
      feeInstallmentId,
      ownerStatementId,
      clientRequestId: attempt.clientRequestId,
      type: TYPE_BY_CBTE_TIPO[dto.cbteTipo] ?? ComprobanteType.FacturaB,
      status: ComprobanteStatus.Emitido,
      cbteTipo: dto.cbteTipo,
      puntoDeVenta: attempt.puntoDeVenta,
      numero: attempt.numero as number,
      environment: attempt.environment,
      cbteFch: day(dto.cbteFch) as Date,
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
      impTotConc: dto.impTotConc,
      impOpEx: dto.impOpEx,
      impTrib: dto.impTrib,
      monId: dto.monId,
      monCotiz: dto.monCotiz,
      currency,
      cae: auth.cae,
      caeFchVto: new Date(`${auth.caeFchVto}T00:00:00Z`),
      emittedAt: new Date(),
      fchServDesde: day(dto.fchServDesde),
      fchServHasta: day(dto.fchServHasta),
      fchVtoPago: day(dto.fchVtoPago),
      periodoAsocDesde: day(dto.periodoAsocDesde),
      periodoAsocHasta: day(dto.periodoAsocHasta),
      ivaArray: ivaArray ?? Prisma.JsonNull,
      tributos: dto.tributos ?? Prisma.JsonNull,
      opcionales: dto.opcionales ?? Prisma.JsonNull,
      cbtesAsoc: dto.cbtesAsoc ?? Prisma.JsonNull,
      items: dto.renglones ?? Prisma.JsonNull,
      issuerCuit: issuer.cuit,
      issuerName: issuer.businessName,
      issuerFiscalCondition: issuer.fiscalCondition,
      issuerAddress: issuer.businessAddress,
      issuerIibb: issuer.ingresosBrutos,
      // La nota de crédito queda vinculada al original: de ahí sale lo que ya se acreditó.
      ...(originalId && voucherTypeInfo(dto.cbteTipo)?.kind === 'credito' ? { originalComprobanteId: originalId } : {}),
    };
  }

  /**
   * ARCA respondió con un CAE: se guarda en el intento (estado "autorizado sin guardar") y de ahí se guarda el comprobante.
   * Si guardar falla se reintenta y, si sigue fallando, el intento queda "autorizado sin guardar" con el CAE a la vista
   * de la conciliación y de los administradores, y se avisa al llamador.
   */
  async closeAuthorized(attempt: AttemptRow, auth: Authorization) {
    await this.storeAuthorization(attempt, auth);
    let lastError: unknown;
    for (let tryNumber = 1; tryNumber <= PERSIST_ATTEMPTS; tryNumber++) {
      try {
        return await this.persistFromAttempt(attempt.id, false);
      } catch (err) {
        lastError = err;
        this.logger.warn(`Comprobante insert failed (attempt ${tryNumber}/${PERSIST_ATTEMPTS}): ${describe(err)}`);
        if (tryNumber < PERSIST_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, PERSIST_RETRY_DELAY_MS * tryNumber));
        }
      }
    }
    const authorised = {
      cae: auth.cae,
      caeFchVto: auth.caeFchVto,
      numero: attempt.numero,
      issuerId: attempt.issuerId,
      puntoDeVenta: attempt.puntoDeVenta,
      cbteTipo: attempt.cbteTipo,
      clientRequestId: attempt.clientRequestId,
    };
    this.logger.error(
      `ARCA authorised voucher ${attempt.puntoDeVenta}-${attempt.numero} (CAE ${auth.cae}) but it could not be stored`,
    );
    await this.attempts.updateMany({
      where: { id: attempt.id, status: 'SinGuardar' },
      data: { lastError: `authorized with CAE ${auth.cae} but not stored: ${describe(lastError)}`.slice(0, 400) },
    });
    try {
      await this.prisma.client.arcaRequestLog.create({
        data: {
          tenantId: attempt.tenantId,
          issuerId: attempt.issuerId,
          operation: 'persistComprobante',
          requestPayload: JSON.parse(JSON.stringify(this.buildComprobanteData(attempt, auth))),
          responsePayload: authorised,
          latencyMs: 0,
          success: false,
          errorCode: 'COMPROBANTE_PERSIST_FAILED',
          errorMessage: describe(lastError),
        },
      });
    } catch (logErr) {
      this.logger.error(`Could not record the authorised voucher either: ${describe(logErr)}`);
    }
    throw new InternalServerErrorException({
      error: 'COMPROBANTE_PERSIST_FAILED',
      errorCode: 'COMPROBANTE_PERSIST_FAILED',
      message:
        'ARCA authorized the voucher but it could not be stored; retry with the same clientRequestId to recover it',
      ...authorised,
    });
  }

  /**
   * Guarda el comprobante de un intento "autorizado sin guardar" (con el CAE que ya está en el intento), sin consultar a
   * ARCA, y cierra el intento, en una transacción corta. `reportOnly`: si falla, el error sube tal cual.
   */
  async persistFromAttempt(attemptId: string, _fromReplay: boolean) {
    void _fromReplay;
    const attempt = (await this.attempts.findFirst({ where: { id: attemptId } })) as unknown as AttemptRow | null;
    if (!attempt) throw new NotFoundException({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found' });
    if (!attempt.cae || !attempt.caeFchVto) throw new Error('the attempt has no authorization stored');
    if (!attempt.payload?.dto) {
      throw new ConflictException({
        error: 'LEGACY_ATTEMPT',
        message: 'This attempt comes from an old payment invoicing mark and has no voucher data: verify in ARCA and release it',
      });
    }
    const data = this.buildComprobanteData(attempt, { cae: attempt.cae, caeFchVto: attempt.caeFchVto });
    const series: SeriesRef = {
      tenantId: attempt.tenantId,
      issuerId: attempt.issuerId,
      puntoDeVenta: attempt.puntoDeVenta,
      cbteTipo: attempt.cbteTipo,
      environment: attempt.environment,
    };
    return this.prisma.client.$transaction(async (tx: any) => {
      await tx.$queryRaw(LOCAL_TIMEOUTS);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${seriesKey(series)}))::text AS locked`);
      const include = { payment: true, originalComprobante: true, creditNotes: true };
      const existing = await tx.comprobante.findFirst({ where: { ...series, numero: attempt.numero as number }, include });
      if (existing && existing.clientRequestId !== attempt.clientRequestId) {
        throw new ConflictException({ error: 'NUMBER_TAKEN', message: 'The number already belongs to another voucher' });
      }
      // El guardado de un comprobante de un cobro bloquea la fila del cobro y relee `voidedAt`: si se anuló mientras tanto, el
      // comprobante existe igual (ARCA ya lo autorizó y el CAE no puede perderse) pero queda marcado «requiere nota de crédito»,
      // con auditoría y aviso a la gerencia; quien emitió recibe el 409 de la anulación durante la emisión.
      // Solo una factura o una nota de débito requiere su nota de crédito (la regla única de `payment-fiscal-status`); una nota de
      // crédito no toma el cobro.
      const lockedVoidedAt =
        attempt.paymentId && isCreditable(data.cbteTipo) ? (await lockPayment(tx, attempt.tenantId, attempt.paymentId))?.voidedAt ?? null : null;
      const voidedAt = lockedVoidedAt;
      const reason = 'ARCA lo autorizó sobre un cobro que se anuló mientras se emitía: hay que emitir su nota de crédito.';
      const comprobante =
        existing ??
        (await tx.comprobante.create({ data: { ...data, ...(voidedAt ? { requiresCreditNote: true, requiresCreditNoteReason: reason } : {}) }, include }));
      // El alta del comprobante se audita acá, donde se crea y en su transacción, una sola vez: lo guarde la emisión, un
      // reintento con la misma clave, el conciliador o la sincronización. Un reintento sobre un comprobante ya guardado no
      // escribe nada (y el interceptor de la respuesta tampoco).
      if (!existing) {
        await this.audit.record(tx, {
          action: 'CREATE',
          entity: 'Comprobante',
          entityId: comprobante.id,
          tenantId: attempt.tenantId,
          metadata: {
            operation: voidedAt ? 'comprobante.requires-credit-note' : 'comprobante.emitted',
            attemptId: attempt.id,
            clientRequestId: attempt.clientRequestId,
            paymentId: attempt.paymentId,
            cae: attempt.cae,
            cbteTipo: attempt.cbteTipo,
            puntoDeVenta: attempt.puntoDeVenta,
            numero: attempt.numero,
            environment: attempt.environment,
            impTotal: String(attempt.impTotal),
            ...(voidedAt ? { reason } : {}),
          },
        });
      }
      if (voidedAt && !existing) {
        await notifyManagers(tx, attempt.tenantId, {
          title: 'Comprobante sobre un cobro anulado',
          message: `ARCA autorizó el comprobante ${attempt.puntoDeVenta}-${attempt.numero} (CAE ${attempt.cae}) sobre un cobro que se anuló mientras se emitía. Quedó guardado y marcado «requiere nota de crédito»: emití su nota de crédito.`,
          entityType: 'Comprobante',
          entityId: comprobante.id,
        });
        this.logger.error(`Voucher ${comprobante.id} was saved after its payment ${attempt.paymentId} had been voided: it needs a credit note`);
      }
      const closed = await tx.emissionAttempt.updateMany({
        where: { id: attempt.id, status: { in: ['EnCurso', 'SinGuardar'] } },
        data: { status: 'Autorizado', comprobanteId: comprobante.id, lastError: null, claimedUntil: null },
      });
      if (closed.count !== 1 && !existing) throw new Error('the attempt changed state while the voucher was being saved');
      return comprobante;
    }, TX_OPTIONS);
  }

  // ─── Proceso periódico y acciones de un administrador ───────────────────────

  /**
   * Concilia los intentos sin resolver de la inmobiliaria del contexto, de TODOS los ambientes (cada uno con el cliente
   * que le corresponde: el de otro ambiente que el actual no se puede consultar y queda a la vista). Un fallo en un
   * intento no frena a los demás.
   */
  async reconcileStale(tenantId: string): Promise<{ authorized: number; released: number; unknown: number; failed: number; alerts: number }> {
    const pending = (await this.attempts.findMany({
      where: { tenantId, status: { in: [...UNRESOLVED] } },
      orderBy: [{ cbteTipo: 'asc' }, { numero: 'asc' }],
      take: 200,
    })) as unknown as AttemptRow[];
    const counts = { authorized: 0, released: 0, unknown: 0, failed: 0, alerts: 0 };
    for (const attempt of pending) {
      if (!this.due(attempt)) {
        counts.unknown++;
        continue;
      }
      const outcome = await this.resolveAttempt(attempt);
      if (outcome.kind === 'authorized') counts.authorized++;
      else if (outcome.kind === 'released') counts.released++;
      else if (outcome.kind === 'failed') {
        counts.failed++;
        if (await this.markAlerted(attempt.id)) counts.alerts++;
      } else counts.unknown++;
    }
    return counts;
  }

  /** Un aviso por intento y, después, como mucho uno por día: la escritura condicional decide quién avisa. */
  private async markAlerted(attemptId: string): Promise<boolean> {
    const now = new Date();
    const result = await this.attempts.updateMany({
      where: {
        id: attemptId,
        status: { in: [...UNRESOLVED] },
        OR: [{ alertedAt: null }, { alertedAt: { lt: new Date(now.getTime() - ALERT_EVERY_MS) } }],
      },
      data: { alertedAt: now },
    });
    return result.count === 1;
  }

  /** Los intentos sin resolver de la inmobiliaria, para la pantalla del administrador. */
  async listUnresolved(tenantId: string) {
    const rows = (await this.attempts.findMany({
      where: { tenantId, status: { in: [...UNRESOLVED] } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    })) as unknown as AttemptRow[];
    return rows.map((a) => ({
      id: a.id,
      issuerId: a.issuerId,
      puntoDeVenta: a.puntoDeVenta,
      cbteTipo: a.cbteTipo,
      environment: a.environment,
      numero: a.numero,
      status: a.status,
      cae: a.cae,
      impTotal: String(a.impTotal),
      paymentId: a.paymentId,
      lastError: a.lastError,
      sentAt: a.sentAt,
      reservedAt: a.reservedAt,
      createdAt: a.createdAt,
    }));
  }

  /** ¿Hay intentos sin resolver? (cambiar el ambiente o quitar el certificado se rechaza con ellos). */
  async countUnresolved(tenantId: string): Promise<number> {
    return this.attempts.count({ where: { tenantId, status: { in: [...UNRESOLVED] } } });
  }

  /** La acción "reintentar la conciliación" de un administrador: consulta ya, sin esperar el margen. */
  async retry(tenantId: string, attemptId: string): Promise<ResolveOutcome> {
    const attempt = (await this.attempts.findFirst({ where: { id: attemptId, tenantId } })) as unknown as AttemptRow | null;
    if (!attempt) throw new NotFoundException({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found' });
    // Reintentar lo ya recuperado no guarda otro comprobante ni da un error de clave repetida: dice con claridad que ya está.
    if (attempt.status === 'Autorizado') {
      throw new ConflictException({
        error: 'ALREADY_RECOVERED',
        message: 'The voucher of this attempt was already recovered',
        comprobanteId: attempt.comprobanteId,
      });
    }
    return this.resolveAttempt(attempt, { force: true });
  }

  /**
   * Un Admin da por resuelto un intento que ya no puede estar vivo (con motivo y auditoría), después de verificar en ARCA que el
   * comprobante no existe o que ya tiene su nota de crédito. Un intento que pidió el CAE hace menos que la vida máxima de una
   * emisión NO se libera (puede estar guardando su comprobante): se espera. Lo que ARCA haya autorizado y quede sin registro se
   * recupera después con la sincronización de la numeración.
   */
  async releaseUnresolved(tenantId: string, attemptId: string, reason: string, userId: string | null) {
    const attempt = (await this.attempts.findFirst({ where: { id: attemptId, tenantId } })) as unknown as AttemptRow | null;
    if (!attempt) throw new NotFoundException({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found' });
    if (!(UNRESOLVED as readonly string[]).includes(attempt.status)) {
      throw new ConflictException({ error: 'ATTEMPT_ALREADY_RESOLVED', message: 'The attempt was already resolved' });
    }
    // Un intento autorizado y sin guardar tiene un CAE real: no se libera (se perdería), se reintenta o se guarda sin la referencia.
    if (attempt.status === 'SinGuardar') {
      throw new ConflictException({
        error: 'ATTEMPT_AUTHORIZED_NOT_SAVED',
        message: 'ARCA already authorized this voucher: it cannot be released. Retry it, or save it without the lost reference',
      });
    }
    if (emissionMayBeAlive(attempt)) {
      throw new ConflictException({
        error: 'PAYMENT_INVOICE_IN_PROGRESS',
        message: 'La emisión de comprobante sobre este cobro todavía no terminó: esperá a que termine.',
      });
    }
    const released = await this.transition(attempt.id, [...UNRESOLVED], {
      status: 'Liberado',
      numero: null,
      lastError: `released by an administrator: ${reason}`.slice(0, 400),
      claimedUntil: null,
    });
    if (!released) throw new ConflictException({ error: 'ATTEMPT_ALREADY_RESOLVED', message: 'The attempt was already resolved' });
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: attempt.paymentId ? 'Payment' : 'EmissionAttempt',
      entityId: attempt.paymentId ?? attempt.id,
      tenantId,
      userId,
      metadata: {
        operation: 'emission-attempt-release',
        reason,
        attemptId: attempt.id,
        // El CAE y el número de la emisión liberada: si el comprobante aparece después, se ubica.
        emission: { cae: attempt.cae, cbteTipo: attempt.cbteTipo, puntoDeVenta: attempt.puntoDeVenta, numero: attempt.numero },
      },
    });
    return { released: 1, attemptId: attempt.id };
  }

  /**
   * Cierra un intento SIMULADO sin resolver (solo Admin, con motivo y auditoría): lo simulado nunca traba el paso a
   * homologación o a producción. Un intento de un ambiente real no se cierra a mano: se concilia con ARCA.
   */
  async closeSimulated(tenantId: string, attemptId: string, reason: string, userId: string | null): Promise<void> {
    const attempt = (await this.attempts.findFirst({ where: { id: attemptId, tenantId } })) as unknown as AttemptRow | null;
    if (!attempt) throw new NotFoundException({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found' });
    if (attempt.environment !== 'simulado') {
      throw new ConflictException({ error: 'ATTEMPT_NOT_SIMULATED', message: 'Only a simulated attempt can be closed by hand: the others are reconciled with ARCA' });
    }
    const closed = await this.transition(attempt.id, [...UNRESOLVED], {
      status: 'Liberado',
      numero: null,
      lastError: `closed by an administrator: ${reason}`.slice(0, 400),
      claimedUntil: null,
    });
    if (!closed) throw new ConflictException({ error: 'ATTEMPT_ALREADY_RESOLVED', message: 'The attempt was already resolved' });
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'EmissionAttempt',
      entityId: attempt.id,
      tenantId,
      userId,
      metadata: { operation: 'emission-attempt-close-simulated', reason, numero: attempt.numero },
    });
  }

  /**
   * Guarda un comprobante «autorizado sin guardar» sin la referencia que no se puede guardar (solo Admin, con motivo y
   * auditoría): el CAE ya existe en ARCA y el comprobante no puede quedar sin registro. Las referencias que ya no existen
   * (un cobro, una liquidación o una cuota de honorario borrados) se sacan del comprobante y quedan dichas en la auditoría.
   */
  async saveWithoutReference(tenantId: string, attemptId: string, reason: string, userId: string | null) {
    const attempt = (await this.attempts.findFirst({ where: { id: attemptId, tenantId } })) as unknown as AttemptRow | null;
    if (!attempt) throw new NotFoundException({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found' });
    if (attempt.status !== 'SinGuardar') {
      throw new ConflictException({ error: 'ATTEMPT_NOT_UNSAVED', message: 'Only an attempt authorized by ARCA and not saved can be saved without its reference' });
    }
    const lost: Record<string, string> = {};
    const payload = JSON.parse(JSON.stringify(attempt.payload)) as AttemptPayload;
    const db = this.prisma.client;
    if (payload.dto.paymentId && !(await db.payment.findFirst({ where: { id: payload.dto.paymentId, tenantId }, select: { id: true } }))) {
      lost['paymentId'] = payload.dto.paymentId;
      delete (payload.dto as { paymentId?: string }).paymentId;
    }
    if (payload.ownerStatementId && !(await db.ownerStatement.findFirst({ where: { id: payload.ownerStatementId, tenantId }, select: { id: true } }))) {
      lost['ownerStatementId'] = payload.ownerStatementId;
      payload.ownerStatementId = null;
    }
    if (payload.feeInstallmentId && !(await db.feeInstallment.findFirst({ where: { id: payload.feeInstallmentId, tenantId }, select: { id: true } }))) {
      lost['feeInstallmentId'] = payload.feeInstallmentId;
      payload.feeInstallmentId = null;
    }
    await this.attempts.updateMany({
      where: { id: attempt.id, status: 'SinGuardar' },
      data: { payload: JSON.parse(JSON.stringify(payload)), paymentId: payload.dto.paymentId ?? null },
    });
    const comprobante = await this.persistFromAttempt(attempt.id, false);
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'Comprobante',
      entityId: comprobante.id,
      tenantId,
      userId,
      metadata: { operation: 'emission-attempt-save-without-reference', attemptId: attempt.id, reason, lostReferences: lost },
    });
    return { comprobante, lostReferences: lost };
  }

  /**
   * Sincroniza la numeración de una serie con ARCA (solo Admin): recorre desde el último número local + 1 hasta el último de
   * ARCA, con un tope por llamada. Lo que coincide con un intento propio se recupera; el resto se registra como
   * comprobante de origen "externo", solo con lo que devuelve ARCA, sin cobros ni cuenta corriente.
   */
  async syncNumbering(series: SeriesRef, issuer: IssuerSnapshot): Promise<{ recovered: number; external: number; remaining: number; arcaLast: number }> {
    if ((await this.attempts.count({ where: { ...this.seriesWhere(series), status: { in: [...BLOCKING] }, ...notLegacy } })) > 0) {
      throw new ConflictException({
        error: 'UNRESOLVED_ATTEMPTS',
        message: 'Resolve the pending attempts of this series before syncing its numbering',
      });
    }
    const local = await this.localLast(series);
    const remote = await this.arca.getLastVoucher(series.tenantId, series.issuerId, series.puntoDeVenta, series.cbteTipo, series.environment);
    if (remote < local) {
      throw new ConflictException({ error: 'ARCA_DESYNC', params: { remote, local }, message: `ARCA reports number ${remote} but the system has up to ${local}`, arcaLast: remote, systemLast: local });
    }
    let recovered = 0;
    let external = 0;
    let done = local;
    const startedAt = Date.now();
    const last = Math.min(remote, local + SYNC_LIMIT);
    for (let numero = local + 1; numero <= last; numero++) {
      // Por tandas: un pedido no se alarga más de un tiempo razonable; lo que queda se hace en la pasada siguiente.
      if (Date.now() - startedAt > SYNC_BUDGET_MS) break;
      const found = await this.arca.getVoucher(series.tenantId, series.issuerId, series.puntoDeVenta, series.cbteTipo, numero, series.environment);
      if (!found) throw new ConflictException({ error: 'ARCA_NUMBER_MISSING', params: { number: numero }, message: `ARCA has no voucher number ${numero} below its last one: it cannot be synced automatically` });
      let legacyOwn = await this.findLegacyAttemptFor(series, found);
      if (legacyOwn && (await this.legacyDoubt(legacyOwn, found))) legacyOwn = null;
      if (legacyOwn) {
        await this.registerLegacy(legacyOwn, found, 'numbering-sync');
        recovered++;
        done = numero;
        continue;
      }
      const own = await this.findOwnAttemptFor(series, found);
      if (own) {
        // La recuperación de un intento propio se guarda con su propio candado de la serie (persistFromAttempt).
        await this.attempts.updateMany({
          where: { id: own.id, status: { in: ['Liberado', 'EnCurso'] } },
          data: { status: 'SinGuardar', numero, cae: found.CAE, caeFchVto: found.CAEFchVto, lastError: null },
        });
        await this.persistFromAttempt(own.id, false);
        recovered++;
      } else if (await this.createExternal(series, issuer, found)) {
        external++;
      } else {
        // La serie se movió mientras tanto (otra sincronización o una emisión): se corta acá y se informa lo que falta.
        break;
      }
      done = numero;
    }
    return { recovered, external, remaining: Math.max(0, remote - done), arcaLast: remote };
  }

  /**
   * ¿Se puede dar por propio el comprobante que ARCA tiene en el número de un intento heredado? Con el mismo CAE, sí. Sin CAE
   * conocido, solo si coincide con lo que la marca sabía del cobro (documento del receptor, total y una fecha cercana al pedido,
   * como `voucherMatchesAttempt`) y ningún otro intento ni comprobante de la serie tiene ese número. Devuelve el motivo de la duda,
   * o `null` si se puede registrar.
   */
  private async legacyDoubt(attempt: AttemptRow, found: WsfevAuthorizedVoucher): Promise<string | null> {
    if (attempt.cae && attempt.cae === found.CAE) return null;
    const draft = (attempt.payload as { draft?: { docTipo?: number; docNro?: string; impTotal?: string | number } } | null)?.draft;
    if (!draft || draft.docNro == null || draft.impTotal == null) {
      return `ARCA has the voucher ${found.CbteDesde}, but the mark does not say enough to know it is its own: verify it in ARCA and resolve it by hand`;
    }
    const expectedDoc = draft.docTipo === 99 ? '0' : digitsNoZeros(String(draft.docNro));
    const near = Math.abs(new Date(`${found.CbteFch}T00:00:00Z`).getTime() - attempt.reservedAt.getTime()) <= 11 * 24 * 60 * 60_000;
    if (digitsNoZeros(found.DocNro) !== expectedDoc || !new Decimal(found.ImpTotal).equals(new Decimal(String(draft.impTotal))) || !near) {
      return `ARCA has the voucher ${found.CbteDesde} but it does not match the receptor, total and date of the mark: it can belong to another emission. Verify it in ARCA and resolve it by hand`;
    }
    const series = { tenantId: attempt.tenantId, issuerId: attempt.issuerId, puntoDeVenta: attempt.puntoDeVenta, cbteTipo: attempt.cbteTipo, environment: attempt.environment };
    const [otherAttempts, taken] = await Promise.all([
      this.attempts.count({ where: { ...this.seriesWhere(series), numero: found.CbteDesde, id: { not: attempt.id }, status: { in: ['EnCurso', 'SinGuardar', 'Autorizado'] } } }),
      this.prisma.client.comprobante.count({ where: { ...this.seriesWhere(series), numero: found.CbteDesde } }),
    ]);
    if (otherAttempts > 0 || taken > 0) {
      return `The number ${found.CbteDesde} already belongs to another emission of the series: the mark cannot take it. Verify it in ARCA and resolve it by hand`;
    }
    return null;
  }

  /** Un intento heredado sin resolver de la serie que conoce este número (y, si ya tenía CAE, el mismo). */
  private async findLegacyAttemptFor(series: SeriesRef, found: WsfevAuthorizedVoucher): Promise<AttemptRow | null> {
    const candidates = (await this.attempts.findMany({
      where: { ...this.seriesWhere(series), status: { in: [...UNRESOLVED] }, requestHash: LEGACY_HASH },
      orderBy: { createdAt: 'asc' },
    })) as unknown as AttemptRow[];
    return (
      candidates.find((a) => {
        const known = a.numero ?? (a.payload as { legacy?: { numero?: number } } | null)?.legacy?.numero;
        return known === found.CbteDesde && (!a.cae || a.cae === found.CAE);
      }) ?? null
    );
  }

  /**
   * Un intento propio liberado o sin resolver de la serie que coincide con el comprobante de ARCA: por serie, total,
   * documento y fecha, sin ventana (no depende de cuántos rechazos tuvo la serie).
   */
  private async findOwnAttemptFor(series: SeriesRef, found: WsfevAuthorizedVoucher): Promise<AttemptRow | null> {
    const candidates = (await this.attempts.findMany({
      where: { ...this.seriesWhere(series), status: { in: ['Liberado', 'EnCurso'] }, impTotal: new Decimal(found.ImpTotal).toFixed(2) },
      orderBy: { createdAt: 'asc' },
    })) as unknown as AttemptRow[];
    return candidates.find((a) => voucherMatchesAttempt({ ...a, numero: found.CbteDesde }, found)) ?? null;
  }


  /** Los datos de un comprobante que ARCA autorizó, solo con lo que devuelve la consulta (nada inventado). */
  private externalVoucherData(series: SeriesRef, issuer: IssuerSnapshot, found: WsfevAuthorizedVoucher) {
    return {
      tenantId: series.tenantId,
      issuerId: series.issuerId,
      type: TYPE_BY_CBTE_TIPO[series.cbteTipo] ?? ComprobanteType.FacturaB,
      status: ComprobanteStatus.Emitido,
      origin: 'externo',
      cbteTipo: series.cbteTipo,
      puntoDeVenta: series.puntoDeVenta,
      numero: found.CbteDesde,
      environment: series.environment,
      cbteFch: new Date(`${found.CbteFch}T00:00:00Z`),
      concepto: found.Concepto,
      docTipo: found.DocTipo,
      docNro: found.DocNro,
      // ARCA no devuelve el nombre ni la condición del receptor: quedan sin dato, nunca inventados.
      receptorName: null,
      receptorFiscalCondition: null,
      impTotal: found.ImpTotal,
      impNeto: found.ImpNeto,
      impIva: found.ImpIVA,
      impExento: '0.00',
      impTotConc: found.ImpTotConc,
      impOpEx: found.ImpOpEx,
      impTrib: found.ImpTrib,
      monId: found.MonId,
      monCotiz: found.MonCotiz,
      currency: CURRENCY_BY_MON_ID[found.MonId] ?? 'ARS',
      ivaArray: found.Iva ? found.Iva.map((l) => ({ Id: l.Id, BaseImp: Number(l.BaseImp), Importe: Number(l.Importe) })) : Prisma.JsonNull,
      cae: found.CAE,
      caeFchVto: new Date(`${found.CAEFchVto}T00:00:00Z`),
      emittedAt: new Date(),
      issuerCuit: issuer.cuit,
      issuerName: issuer.businessName,
      issuerFiscalCondition: issuer.fiscalCondition as any,
      issuerAddress: issuer.businessAddress,
      issuerIibb: issuer.ingresosBrutos,
    };
  }

  /**
   * Registra lo que ARCA autorizó por fuera del sistema, con el candado de la serie: si la serie ya se movió (otra
   * sincronización o una emisión tomó el número) no escribe y devuelve `false`. Las alícuotas son las que devuelve la
   * consulta; si no vinieron, el comprobante queda sin alícuotas y el Libro IVA lo muestra «sin dato» (fuera de los
   * totales por alícuota).
   */
  private async createExternal(series: SeriesRef, issuer: IssuerSnapshot, found: WsfevAuthorizedVoucher): Promise<boolean> {
    return this.prisma.client.$transaction(async (tx: any) => {
      await tx.$queryRaw(LOCAL_TIMEOUTS);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${seriesKey(series)}))::text AS locked`);
      if ((await this.localLast(series, tx)) !== found.CbteDesde - 1) return false;
      if ((await tx.emissionAttempt.count({ where: { ...this.seriesWhere(series), status: { in: [...BLOCKING] }, ...notLegacy } })) > 0) return false;
      const created = await tx.comprobante.create({ data: this.externalVoucherData(series, issuer, found) });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'Comprobante',
        entityId: created.id,
        tenantId: series.tenantId,
        metadata: { operation: 'comprobante.registered-external', cae: found.CAE, cbteTipo: series.cbteTipo, puntoDeVenta: series.puntoDeVenta, numero: found.CbteDesde },
      });
      return true;
    }, TX_OPTIONS);
  }

  async getComprobante(tenantId: string, id: string) {
    const row = await this.prisma.client.comprobante.findFirst({
      where: { id, tenantId },
      include: { payment: true, originalComprobante: true, creditNotes: true },
    });
    if (!row) throw new NotFoundException({ error: 'COMPROBANTE_NOT_FOUND', message: 'Comprobante not found' });
    return row;
  }
}
