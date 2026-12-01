import { ConflictException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { ContractStatus, todayInAR } from '@realfy/shared';

/**
 * El fin real de un contrato que se cierra: lo comparten la entrega de la propiedad y la rescisión, que fijan el fin
 * con las mismas reglas.
 *
 * - El fin no puede ser anterior al comienzo del último período emitido (la liquidación de ese período se anula
 *   primero): `*_TOO_EARLY`, con el mínimo y la liquidación que lo fija.
 * - Con borradores o revisiones de meses posteriores al del fin no se cierra: `CONTRACT_HAS_DRAFT_SETTLEMENTS`, con
 *   la lista (se anulan primero). Así nunca queda aprobable una liquidación posterior al fin real.
 * - El borrador o la revisión del mes del fin se recalcula prorrateado en la misma transacción (lo hace quien llama,
 *   con `recalculateDraftRent`); uno con el alquiler cargado a mano no se pisa y se informa.
 * - Una liquidación del mes del fin ya emitida no se toca y se informa.
 */

export const dayIso = (d: Date) => d.toISOString().slice(0, 10);
export const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const endOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

/** Estados de una liquidación que todavía se edita (el prorrateo se recalcula) frente a las ya emitidas. */
export const EDITABLE_SETTLEMENT = ['Borrador', 'Revision'];
const NOT_ISSUED = [...EDITABLE_SETTLEMENT, 'Anulada'];
/** Origen de un renglón cargado por una persona (el mismo valor que guarda la liquidación). */
const MANUAL_SOURCE = 'Manual';

/** Qué le pasa a cada liquidación desde el mes del fin. */
export type SettlementOutcome =
  /** Borrador o revisión del mes del fin: se recalcula prorrateado hasta la fecha. */
  | 'prorated'
  /** Borrador o revisión del mes del fin con el alquiler cargado a mano: no se pisa. */
  | 'manual'
  /** Emitida del mes del fin: no se toca. */
  | 'issued'
  /** Del mes del fin, cuando la fecha es el último día: queda igual. */
  | 'unchanged'
  /** Borrador o revisión de un mes posterior: impide cerrar hasta anularla. */
  | 'blocking'
  /** Emitida de un mes posterior: la fecha es anterior al mínimo. */
  | 'beforeMinimum';

interface SettlementRef {
  id: string;
  period: Date;
  status: string;
}

export interface EndAssessment {
  /** Primer día del mes del fin. */
  month: Date;
  /** La fecha es anterior al comienzo del último período emitido. */
  tooEarly: { minimum: string; settlement: SettlementRef } | null;
  /** Borradores o revisiones de meses posteriores al del fin. */
  later: SettlementRef[];
  /** La liquidación del mes del fin ya emitida por el mes completo (no se toca). */
  issuedThatMonth: SettlementRef | null;
  /** Cada liquidación desde el mes del fin, con lo que le pasa. */
  settlements: Array<{ id: string; period: string; status: string; total: string; outcome: SettlementOutcome }>;
}

/**
 * Lo que pasaría con las liquidaciones si el contrato terminara en `date`. Solo lee: dentro de la transacción de
 * quien cierra (con el contrato ya bloqueado) decide; fuera de ella es la vista previa.
 */
export async function assessContractEnd(db: any, contractId: string, date: Date): Promise<EndAssessment> {
  const month = monthStart(date);
  const lastDay = date.getTime() >= endOfMonth(date).getTime();
  const lastIssued: SettlementRef | null = await db.liquidacion.findFirst({
    where: { contractId, status: { notIn: NOT_ISSUED } },
    orderBy: { period: 'desc' },
    select: { id: true, period: true, status: true },
  });
  const tooEarly =
    lastIssued && date.getTime() < new Date(lastIssued.period).getTime()
      ? { minimum: dayIso(new Date(lastIssued.period)), settlement: lastIssued }
      : null;
  const rows: Array<SettlementRef & { total: unknown; lineItems: unknown[] }> = await db.liquidacion.findMany({
    where: { contractId, status: { not: 'Anulada' }, period: { gte: month } },
    select: {
      id: true,
      period: true,
      status: true,
      total: true,
      lineItems: { where: { type: 'Alquiler', sourceType: MANUAL_SOURCE }, select: { id: true }, take: 1 },
    },
    orderBy: { period: 'asc' },
  });
  const settlements = rows.map((row) => {
    const sameMonth = new Date(row.period).getTime() === month.getTime();
    const editable = EDITABLE_SETTLEMENT.includes(row.status);
    let outcome: SettlementOutcome;
    if (!sameMonth) outcome = editable ? 'blocking' : 'beforeMinimum';
    else if (lastDay) outcome = 'unchanged';
    else if (!editable) outcome = 'issued';
    else outcome = row.lineItems.length > 0 ? 'manual' : 'prorated';
    return { id: row.id, period: dayIso(new Date(row.period)), status: row.status, total: String(row.total), outcome };
  });
  const later = rows
    .filter((r) => new Date(r.period).getTime() > month.getTime() && EDITABLE_SETTLEMENT.includes(r.status))
    .map(({ id, period, status }) => ({ id, period, status }));
  const issuedThatMonth =
    lastIssued && new Date(lastIssued.period).getTime() === month.getTime() && !lastDay ? lastIssued : null;
  return { month, tooEarly, later, issuedThatMonth, settlements };
}

/**
 * El primer motivo por el que el contrato no puede terminar en esa fecha, con el mismo cuerpo que la respuesta de
 * error (`tooEarlyCode` es el de la operación: `HANDOVER_TOO_EARLY` o `TERMINATION_TOO_EARLY`), o `null`.
 */
export function endProblem(assessment: EndAssessment, tooEarlyCode: string, what: string): Record<string, unknown> | null {
  if (assessment.tooEarly) {
    const { minimum, settlement } = assessment.tooEarly;
    return {
      error: tooEarlyCode,
      params: { minimumDate: minimum },
      message: `The ${what} cannot be before ${minimum}, the start of the last issued period (settlement ${settlement.id}): void it or pick a later date`,
      minimum,
      // La liquidación que fija el mínimo: es la que hay que anular si el contrato terminó antes.
      settlement: { id: settlement.id, period: settlement.period, status: settlement.status },
    };
  }
  if (assessment.later.length > 0) {
    return {
      error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS',
      message: `There are draft settlements after the ${what} month: void them first`,
      settlements: assessment.later.map((l) => ({ id: l.id, period: l.period })),
    };
  }
  return null;
}

/** Lanza el 409 de {@link endProblem} si lo hay. */
export function assertEndAllowed(assessment: EndAssessment, tooEarlyCode: string, what: string): void {
  const problem = endProblem(assessment, tooEarlyCode, what);
  if (problem) throw new ConflictException(problem);
}

/**
 * Último día que se factura de un contrato (su fin real), con la regla de los rescindidos de antes: la rescisión
 * anterior no guardaba la fecha ni tocaba el fin real, así que un contrato prorrogado de palabra y rescindido con ella
 * conserva un `actualEndDate` futuro. Para un Rescindido sin `terminationDate` el fin es el menor entre su fin real y
 * el día de su cierre en Buenos Aires (o ese día, si no tiene fin real). Es la única función que lo decide: la usan la
 * generación, el recálculo de borradores y el control de las transiciones de una liquidación.
 */
export function billingEndDate(contract: {
  status: string;
  closedAt?: Date | null;
  actualEndDate?: Date | null;
  terminationDate?: Date | null;
}): Date | null {
  const actual = contract.actualEndDate ? new Date(contract.actualEndDate) : null;
  if (contract.status !== ContractStatus.Rescindido || contract.terminationDate || !contract.closedAt) return actual;
  const closedDay = todayInAR(new Date(contract.closedAt));
  return actual && actual.getTime() < closedDay.getTime() ? actual : closedDay;
}

/**
 * Último día que se factura de un contrato cerrado (inactivo y con fecha de cierre), según {@link billingEndDate}.
 * `null` si sigue abierto o si no tiene fin conocido (un archivado sin fin real).
 */
export function closedBillingEnd(contract: {
  status: string;
  isActive?: boolean | null;
  closedAt?: Date | null;
  actualEndDate?: Date | null;
  terminationDate?: Date | null;
}): Date | null {
  if (contract.isActive !== false || !contract.closedAt) return null;
  return billingEndDate(contract);
}

/**
 * Un contrato rescindido con la rescisión nueva cuyas llaves todavía no volvieron: sigue ocupando la propiedad (no se
 * activa otro sobre ella) y cuenta como abierto para la baja de sus personas y de la propiedad, hasta «Registrar
 * entrega». Un rescindido de antes sin fecha de rescisión ni entrega (la rescisión anterior liberaba la propiedad) no.
 */
export const PENDING_HANDOVER = {
  status: ContractStatus.Rescindido,
  deliveredAt: null,
  terminationDate: { not: null },
};

const DAY_MS = 86_400_000;

/**
 * Los días que el inquilino ocupó la propiedad después del fin que se factura (la entrega de las llaves posterior a
 * la rescisión) y el importe sugerido: el alquiler vigente prorrateado por días reales de cada mes. No se cobra solo:
 * la pantalla lo ofrece como cargo editable.
 */
export function occupancyAfterEnd(
  end: Date,
  deliveredAt: Date,
  monthlyRent: unknown,
): { from: string; to: string; days: number; suggestedAmount: string } | null {
  if (deliveredAt.getTime() <= end.getTime()) return null;
  const rent = new Decimal(String(monthlyRent ?? 0));
  let amount = new Decimal(0);
  let days = 0;
  for (let t = end.getTime() + DAY_MS; t <= deliveredAt.getTime(); t += DAY_MS) {
    const day = new Date(t);
    amount = amount.plus(rent.div(endOfMonth(day).getUTCDate()));
    days += 1;
  }
  return { from: dayIso(new Date(end.getTime() + DAY_MS)), to: dayIso(deliveredAt), days, suggestedAmount: amount.toFixed(2) };
}

/**
 * Un vencido «sin decisión»: sigue activo y sin fecha de cierre, sin fin real ni entrega (así entran los vencidos de una
 * cartera importada). El inquilino puede seguir adentro: ocupa la propiedad sin fin, como un rescindido pendiente de
 * entrega, hasta que se registre su entrega (también en el mismo paso en que se carga el contrato siguiente) o se
 * prorrogue o renueve.
 */
export const UNDECIDED_EXPIRED = {
  status: ContractStatus.Vencido,
  isActive: true,
  closedAt: null,
  actualEndDate: null,
  deliveredAt: null,
};

/** Si la fila (ya leída) es un vencido sin decisión: la misma condición que {@link UNDECIDED_EXPIRED}. */
export function isUndecidedExpired(contract: {
  status?: string | null;
  isActive?: boolean | null;
  closedAt?: Date | null;
  actualEndDate?: Date | null;
  deliveredAt?: Date | null;
}): boolean {
  return contract.status === ContractStatus.Vencido && contract.isActive === true && !contract.closedAt && !contract.actualEndDate && !contract.deliveredAt;
}

/**
 * La entrega que se deduce o se sugiere para un vencido sin decisión cuando la propiedad tiene un contrato posterior: el
 * menor entre su fin pactado y el día anterior al inicio de ese contrato. La usan la migración de los vencidos, el
 * importador y la sugerencia del alta y la activación.
 */
export function deducedDelivery(endDate: Date, nextStart: Date): Date {
  const dayBefore = new Date(nextStart.getTime() - DAY_MS);
  return endDate.getTime() <= dayBefore.getTime() ? new Date(endDate) : dayBefore;
}

/** Fin abierto: un contrato que ocupa la propiedad sin fecha de fin (pendiente de entrega o con el plazo vencido). */
export const OPEN_END = new Date(Date.UTC(9999, 11, 31));

/** El día siguiente (las fechas de los contratos son días a medianoche UTC). */
export const nextDay = (d: Date) => new Date(d.getTime() + DAY_MS);

/**
 * Buenos Aires está tres horas detrás de UTC todo el año (sin horario de verano desde 2009): el día de Buenos Aires de
 * un instante `closedAt` es igual o posterior al día `d` si y solo si `closedAt` es igual o posterior a `d` a las 03:00
 * UTC. Es lo que usa {@link billingEndDate} (con `todayInAR`) para el día de cierre de un rescindido de antes.
 */
const AR_DAY_START_MS = 3 * 3_600_000;

/**
 * Hasta qué día ocupa la propiedad un alquiler (ADR-0023). La regla es una: **un contrato ocupa la propiedad todos los
 * días que el sistema le puede facturar** (los dos extremos incluidos, como la facturación), con la misma forma que
 * {@link occupyingRentalsWhere}. `null` es sin fin; `undefined`, que no la ocupa.
 *
 * - Activo: hasta su fin real si lo tiene (la prórroga de palabra o el fin que se fijó al cargar el contrato
 *   siguiente); sin fin real, sin fin, siempre: el generador lo sigue liquidando todos los meses hasta que alguien decide
 *   su final (fijar el fin real, registrar la entrega o rescindir), aunque su fin pactado no haya llegado.
 * - Rescindido con la rescisión nueva: sin fin mientras no hay entrega; entregado, hasta la posterior entre su fin
 *   real (la fecha de la rescisión) y la entrega.
 * - Rescindido de antes, sin fecha de rescisión: hasta el fin que se le factura ({@link billingEndDate}: el menor
 *   entre su fin real y el día de su cierre).
 * - Vencido: hasta la posterior entre su fin real y su entrega (la entrega de un vencido deja el fin real en ese día).
 *   Uno «sin decisión» (activo, sin cierre, sin fin real ni entrega) no se factura pero ocupa sin fin: el inquilino puede
 *   seguir adentro (es la única excepción de «ocupa lo que se factura», en el sentido de ocupar de más). Uno cerrado sin
 *   fin real ni entrega no la ocupa.
 * - Borrador, renovado o archivado: no la ocupan (no se facturan).
 */
export function occupiedUntil(
  contract: {
    status: string;
    endDate: Date;
    actualEndDate?: Date | null;
    deliveredAt?: Date | null;
    terminationDate?: Date | null;
    closedAt?: Date | null;
    isActive?: boolean | null;
  },
): Date | null | undefined {
  const delivered = contract.deliveredAt ? new Date(contract.deliveredAt) : null;
  const actual = contract.actualEndDate ? new Date(contract.actualEndDate) : null;
  const later = (a: Date | null, b: Date | null) => (a && b ? (a.getTime() >= b.getTime() ? a : b) : (a ?? b));
  switch (contract.status) {
    case ContractStatus.Activo:
      return actual ?? null;
    case ContractStatus.Rescindido:
      if (!contract.terminationDate) return billingEndDate(contract) ?? undefined;
      return delivered ? later(actual, delivered) : null;
    case ContractStatus.Vencido:
      if (!actual && !delivered && contract.isActive && !contract.closedAt) return null;
      return later(actual, delivered) ?? undefined;
    default:
      return undefined;
  }
}

/**
 * Hasta qué día ocuparía la propiedad un contrato que pasa a Activo con ese fin real (el candidato de crear, activar,
 * extender, prorrogar, renovar o reactivar), con la regla de {@link occupiedUntil}: sin fin real es sin fin
 * ({@link OPEN_END}).
 */
export function activeOccupancyEnd(actualEndDate?: Date | null): Date {
  return actualEndDate ? new Date(actualEndDate) : OPEN_END;
}

/**
 * El último día que un contrato activo tenía acordado antes de extenderlo, prorrogarlo o renovarlo: su fin real si lo
 * tiene y si no su fin pactado. Extender controla la superposición desde el día siguiente (los días que agrega); nunca
 * desde un fin abierto, que no cubre nada.
 */
export function lastAgreedDay(endDate: Date, actualEndDate?: Date | null): Date {
  return new Date(actualEndDate ?? endDate);
}

/**
 * Los estados de un contrato que estuvo vigente y por eso cuenta como «contrato posterior» para deducir la entrega de un
 * vencido sin decisión: nunca un borrador ni un archivado (la web descarta un borrador archivándolo).
 */
export const OCCUPYING_STATUSES = [ContractStatus.Activo, ContractStatus.Vencido, ContractStatus.Rescindido, ContractStatus.Renovado];

/** Un activo sin fin real: ocupa sin fin hasta que alguien decide su final. */
export function isOpenActive(contract: { status?: string | null; actualEndDate?: Date | null }): boolean {
  return contract.status === ContractStatus.Activo && !contract.actualEndDate;
}

/**
 * Los alquileres que ocupan la propiedad algún día del período del candidato, del inicio al fin, los dos incluidos
 * (ver {@link occupiedUntil}): otro alquiler puede empezar, como mínimo, el día siguiente al último día ocupado. Lo
 * comparten crear activo, activar, reactivar, extender por PATCH, prorrogar, renovar, deshacer una entrega, la entrega
 * tardía, el cargo por la ocupación posterior y el importador en lote.
 */
export function occupyingRentalsWhere(candidate: { id?: string | null; propertyId: string; contractType: string; startDate: Date; endDate: Date }) {
  const from = candidate.startDate;
  const reachesStart = [{ actualEndDate: { gte: from } }, { deliveredAt: { gte: from } }];
  return {
    propertyId: candidate.propertyId,
    contractType: candidate.contractType,
    ...(candidate.id ? { id: { not: candidate.id } } : {}),
    startDate: { lte: candidate.endDate },
    OR: [
      {
        status: ContractStatus.Activo,
        // Sin fin real ocupa sin fin: el generador lo sigue liquidando hasta que alguien decide su final.
        OR: [{ actualEndDate: { gte: from } }, { actualEndDate: null }],
      },
      PENDING_HANDOVER,
      { status: ContractStatus.Rescindido, terminationDate: { not: null }, deliveredAt: { not: null }, OR: reachesStart },
      // Rescindido de antes: hasta el menor entre su fin real y el día de su cierre en Buenos Aires.
      {
        status: ContractStatus.Rescindido,
        terminationDate: null,
        OR: [
          { closedAt: { gte: new Date(from.getTime() + AR_DAY_START_MS) }, OR: [{ actualEndDate: null }, { actualEndDate: { gte: from } }] },
          { closedAt: null, actualEndDate: { gte: from } },
        ],
      },
      { status: ContractStatus.Vencido, OR: reachesStart },
      // Vencido sin decisión: el inquilino puede seguir adentro, ocupa sin fin hasta que se registre su entrega.
      UNDECIDED_EXPIRED,
    ],
  };
}

/**
 * El primer alquiler, otro que `contract`, que ocupa la propiedad algún día posterior a `from` hasta `to` inclusive: lo
 * que pisaría una entrega en `to` de un contrato que ocupaba hasta `from`, o un cargo por esos días. `null` si `to` no
 * es posterior a `from` o si no hay ninguno.
 */
export async function rentalOccupyingBetween(
  db: any,
  contract: { id: string; propertyId: string; contractType: string },
  from: Date,
  to: Date,
): Promise<{ id: string; startDate: Date } | null> {
  if (to.getTime() <= from.getTime()) return null;
  return db.contract.findFirst({
    where: occupyingRentalsWhere({ id: contract.id, propertyId: contract.propertyId, contractType: contract.contractType, startDate: nextDay(from), endDate: to }),
    select: { id: true, startDate: true },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
}
