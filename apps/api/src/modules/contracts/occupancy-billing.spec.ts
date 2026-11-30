import {
  FirstDueMode,
  FixedDiscountProration,
  MidMonthAdjustmentMode,
  ProrationMode,
  buildLiquidation,
} from '@realfy/shared';
import { generatedContracts } from '../liquidaciones/liquidaciones.service';
import { billingEndDate, occupiedUntil, occupyingRentalsWhere } from './contract-end';

/**
 * CP-3324: un contrato ocupa la propiedad todos los días que el sistema le puede facturar (en un solo sentido: puede
 * ocupar de más, como el vencido sin decisión, que no se factura y ocupa sin fin). Para cada combinación de
 * estado, fechas, prórroga, rescisión, entrega y día de hoy, se corre la facturación real (el filtro de la generación,
 * `generatedContracts`, y el armado, `buildLiquidation` con el fin de `billingEndDate`) mes por mes, y ningún día
 * facturado puede quedar sin ocupar según `occupiedUntil` ni según la consulta de superposición.
 */

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const DAY = 86_400_000;
const plus = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Evalúa en memoria la forma de `where` de Prisma que usan la generación y la superposición. */
function matches(where: Record<string, any>, row: Record<string, any>): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Record<string, any>[]).some((alt) => matches(alt, row));
    if (key === 'AND') return (cond as Record<string, any>[]).every((alt) => matches(alt, row));
    const value = row[key] ?? null;
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
      return cond instanceof Date ? value?.getTime() === cond.getTime() : value === cond;
    }
    return Object.entries(cond).every(([op, arg]: [string, any]) => {
      if (op === 'not') return arg === null ? value !== null : value !== arg;
      if (op === 'in') return (arg as unknown[]).includes(value);
      if (value === null) return false;
      const a = value.getTime();
      const b = arg.getTime();
      if (op === 'gt') return a > b;
      if (op === 'gte') return a >= b;
      if (op === 'lt') return a < b;
      if (op === 'lte') return a <= b;
      throw new Error(`operador sin evaluar: ${op}`);
    });
  });
}

const CONVENTIONS = {
  prorationMode: ProrationMode.DiasReales,
  midMonthAdjustmentMode: MidMonthAdjustmentMode.DesdePeriodoSiguiente,
  firstDueMode: FirstDueMode.DiaDeInicio,
  fixedDiscountProration: FixedDiscountProration.Proporcional,
};

interface Row {
  id: string;
  propertyId: string;
  contractType: string;
  status: string;
  isActive: boolean;
  closedAt: Date | null;
  startDate: Date;
  endDate: Date;
  actualEndDate: Date | null;
  terminationDate: Date | null;
  deliveredAt: Date | null;
}

/** El último día que la facturación le cobra al contrato en el mes `period`, o `null` si ese mes no factura. */
function lastBilledDay(row: Row, period: Date): Date | null {
  const monthEnd = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));
  if (!matches(generatedContracts(period, monthEnd), row)) return null;
  const end = billingEndDate(row);
  const built = buildLiquidation({
    period,
    currency: 'ARS',
    contract: { startDate: row.startDate, endDate: row.endDate, actualEndDate: end, status: row.status },
    rent: { monthlyAmount: '100000' },
    conventions: CONVENTIONS,
    firstMonth: null,
    terms: { dueDay: 10 },
  });
  if (built.skipped) return null;
  const last = end && end.getTime() <= monthEnd.getTime() ? end : monthEnd;
  // El armado prorratea exactamente esos días: el conteo de la prueba es el suyo.
  const first = row.startDate.getTime() > period.getTime() ? row.startDate : period;
  const covered = Math.round((last.getTime() - first.getTime()) / DAY) + 1;
  if (built.proration) expect(built.proration.coveredDays).toBe(covered);
  return last;
}

function combinations(): Row[] {
  const rows: Row[] = [];
  let n = 0;
  const base = { propertyId: 'p1', contractType: 'Alquiler', startDate: d('2026-03-10') };
  const add = (r: Omit<Row, 'id' | 'propertyId' | 'contractType' | 'startDate'>) => rows.push({ ...base, id: `c${++n}`, ...r });
  for (const endDate of [d('2026-08-31'), d('2027-03-31')]) {
    for (const actual of [null, d('2026-06-15'), d('2026-10-20'), d('2027-01-31')]) {
      const none = { terminationDate: null, deliveredAt: null };
      add({ status: 'Activo', isActive: true, closedAt: null, endDate, actualEndDate: actual, ...none });
      add({ status: 'Borrador', isActive: false, closedAt: null, endDate, actualEndDate: actual, ...none });
      add({ status: 'Vencido', isActive: true, closedAt: null, endDate, actualEndDate: actual, ...none });
      for (const status of ['Renovado', 'Archivado']) add({ status, isActive: false, closedAt: plus(endDate, 1), endDate, actualEndDate: actual, ...none });
      // Rescindido de antes, sin fecha de rescisión: cerrado de día y de noche (el 30/06 a las 22:30 en Buenos Aires).
      for (const closedAt of [new Date('2026-07-01T15:00:00Z'), new Date('2026-07-01T01:30:00Z')]) {
        add({ status: 'Rescindido', isActive: false, closedAt, endDate, actualEndDate: actual, ...none });
      }
      if (!actual) continue;
      // Vencido cerrado por la entrega: el fin real es el día de la entrega.
      add({ status: 'Vencido', isActive: false, closedAt: plus(actual, 1), endDate, actualEndDate: actual, terminationDate: null, deliveredAt: actual });
      // Rescindido con la rescisión nueva: sin llaves, entregado antes, el mismo día o después.
      for (const deliveredAt of [null, plus(actual, -5), actual, plus(actual, 10)]) {
        add({ status: 'Rescindido', isActive: false, closedAt: plus(actual, 0.5), endDate, actualEndDate: actual, terminationDate: actual, deliveredAt });
      }
    }
  }
  return rows;
}

describe('CP-3324 — un contrato ocupa la propiedad todos los días que el sistema le puede facturar', () => {
  const months: Date[] = [];
  for (let y = 2026; y <= 2028; y += 1) for (let m = 0; m < 12; m += 1) months.push(new Date(Date.UTC(y, m, 1)));

  /** Cada día facturado (mes por mes, con la facturación real) cae dentro de lo que ocupa; sin excepciones. */
  function checkAll(rows: Row[], today: Date): number {
    let billedMonths = 0;
    for (const row of rows) {
      const until = occupiedUntil(row, today);
      for (const period of months) {
        const last = lastBilledDay(row, period);
        if (!last) continue;
        billedMonths += 1;
        const label = { id: row.id, status: row.status, endDate: iso(row.endDate), actual: row.actualEndDate && iso(row.actualEndDate), delivered: row.deliveredAt && iso(row.deliveredAt), today: iso(today), period: iso(period) };
        const occupied = until === null || (until !== undefined && last.getTime() <= until.getTime());
        expect({ ...label, occupied }).toEqual({ ...label, occupied: true });
        // La consulta de superposición dice lo mismo: otro contrato que empieza el último día facturado la pisa.
        const candidate = { id: 'otro', propertyId: 'p1', contractType: 'Alquiler', startDate: last, endDate: d('2031-01-01') };
        expect({ ...label, where: matches(occupyingRentalsWhere(candidate, today), row) }).toEqual({ ...label, where: true });
      }
    }
    return billedMonths;
  }

  it.each(['2026-05-01', '2026-11-30', '2027-06-01'])('con hoy %s, ningún día facturado queda sin ocupar', (todayIso) => {
    const rows = combinations();
    expect(rows).toHaveLength(86);
    expect(checkAll(rows, d(todayIso))).toBeGreaterThan(100);
  });

  it.each(['2026-05-01', '2026-11-30', '2027-06-01'])('con hoy %s, un activo con el fin pactado hoy, ayer, mañana o dentro de un mes, con y sin fin real', (todayIso) => {
    const today = d(todayIso);
    const rows: Row[] = [];
    let n = 0;
    for (const offset of [-1, 0, 1, 31]) {
      const endDate = plus(today, offset);
      for (const actual of [null, endDate, plus(endDate, 45)]) {
        rows.push({ id: `a${++n}`, propertyId: 'p1', contractType: 'Alquiler', status: 'Activo', isActive: true, closedAt: null, startDate: d('2026-01-10'), endDate, actualEndDate: actual, terminationDate: null, deliveredAt: null });
      }
    }
    expect(checkAll(rows, today)).toBeGreaterThan(0);
    // Un activo sin fin real ocupa sin fin, siempre; con el fin real fijado, hasta ese día y la facturación termina ahí.
    for (const row of rows) {
      expect(occupiedUntil(row, today)).toEqual(row.actualEndDate ?? null);
    }
  });
});

describe('CP-3324 — la excepción documentada: el vencido sin decisión ocupa sin facturarse', () => {
  it('no se le factura ningún mes y ocupa sin fin (el inquilino puede seguir adentro); la equivalencia vale en un solo sentido', () => {
    const undecided = combinations().filter((r) => r.status === 'Vencido' && r.isActive && !r.closedAt && !r.actualEndDate && !r.deliveredAt);
    expect(undecided.length).toBeGreaterThan(0);
    for (const row of undecided) {
      for (let y = 2026; y <= 2028; y += 1) for (let m = 0; m < 12; m += 1) expect(lastBilledDay(row, new Date(Date.UTC(y, m, 1)))).toBeNull();
      expect(occupiedUntil(row, d('2026-11-30'))).toBeNull();
    }
  });
});

describe('CP-3325 — «ya pasó» es contra el día de Buenos Aires', () => {
  afterEach(() => jest.useRealTimers());
  const active = { status: 'Activo', endDate: d('2026-10-31'), actualEndDate: null, deliveredAt: null, terminationDate: null };

  it('el 31/10 a las 22:30 en Buenos Aires (01:30 del 1/11 en UTC) el fin pactado del 31/10 todavía no pasó; a las 00:30 del 1/11, sí', () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-11-01T01:30:00Z'));
    expect(occupiedUntil(active)).toEqual(d('2026-10-31'));
    const candidate = { id: 'c2', propertyId: 'p1', contractType: 'Alquiler', startDate: d('2026-11-01'), endDate: d('2028-10-31') };
    const row = { ...active, id: 'c1', propertyId: 'p1', contractType: 'Alquiler', startDate: d('2026-01-01') };
    expect(matches(occupyingRentalsWhere(candidate), row)).toBe(false);
    jest.setSystemTime(new Date('2026-11-01T03:30:00Z'));
    expect(occupiedUntil(active)).toBeNull();
    expect(matches(occupyingRentalsWhere(candidate), row)).toBe(true);
  });
});
