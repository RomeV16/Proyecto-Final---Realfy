import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { VOUCHER_TYPES } from '@realfy/shared';

/**
 * Agregaciones en la base de los reportes de cobros (DEF-724). Reemplazan la lectura de todos los cobros del rango con
 * sus liquidaciones, contratos, propiedades, comisiones y comprobantes, que se sumaba en memoria. Dan los mismos
 * importes: las sumas son exactas (`numeric`) y la comisión por porcentaje se redondea cobro por cobro, como antes.
 *
 * Son consultas SQL con la inmobiliaria explícita: no pasan por el filtro automático del cliente de la aplicación.
 */

/** Tipos de comprobante que restan (notas de crédito). Un tipo desconocido se trata como factura. */
const CREDIT_NOTE_TYPES = VOUCHER_TYPES.filter((v) => v.kind === 'credito').map((v) => v.cbteTipo);

/** Cliente de Prisma que sabe ejecutar SQL (el de la aplicación o el de una transacción). */
export interface RawQueryClient {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

/** Filtros de los cobros que entran en un reporte. Los límites son instantes ya resueltos (el "hasta" incluye su día). */
export interface PaymentSlice {
  tenantId: string;
  from?: Date;
  to?: Date;
  propertyId?: string;
  /** Solo las liquidaciones pagadas (la rentabilidad); el flujo de caja cuenta todos los cobros vigentes. */
  paidLiquidacionOnly?: boolean;
  /** Ambiente de los comprobantes que cuentan; sin certificado no se filtra. */
  environment?: string;
}

/**
 * Los cobros vigentes del filtro, con el contrato y la comisión, numerados por alta (`rk`): es el orden en que antes
 * se recorrían y el que fija el de las filas de los reportes.
 */
function paymentsCte(slice: PaymentSlice): Prisma.Sql {
  return Prisma.sql`pay AS (
    SELECT p.id, ROW_NUMBER() OVER (ORDER BY p."createdAt", p.id) AS rk, p.amount, p."paidAt", p.currency::text AS cur,
           c."propertyId" AS pid, cc.percentage, cc."fixedAmount", cc.currency::text AS ccur
    FROM payments p
    JOIN liquidaciones l ON l.id = p."liquidacionId" AND l."deletedAt" IS NULL
    JOIN contracts c ON c.id = l."contractId"
    LEFT JOIN contract_commissions cc ON cc."contractId" = c.id
    WHERE p."tenantId" = ${slice.tenantId} AND c."tenantId" = ${slice.tenantId} AND p."voidedAt" IS NULL
      ${slice.paidLiquidacionOnly ? Prisma.sql`AND l.status = 'Pagada'` : Prisma.empty}
      ${slice.from ? Prisma.sql`AND p."paidAt" >= ${slice.from.toISOString()}::timestamp` : Prisma.empty}
      ${slice.to ? Prisma.sql`AND p."paidAt" <= ${slice.to.toISOString()}::timestamp` : Prisma.empty}
      ${slice.propertyId ? Prisma.sql`AND c."propertyId" = ${slice.propertyId}` : Prisma.empty}
  )`;
}

/**
 * Los comprobantes de cada cobro, sin repetir: los emitidos por la plataforma en el ambiente, y las notas de crédito
 * emitidas de cualquiera de ellos (aunque el comprobante original se haya anulado o la nota cuelgue de otro cobro).
 */
function vouchersCte(slice: PaymentSlice): Prisma.Sql {
  const scope = Prisma.sql`c."paymentId" IN (SELECT id FROM pay) AND c.origin = 'plataforma'
      ${slice.environment ? Prisma.sql`AND c.environment::text = ${slice.environment}` : Prisma.empty}`;
  return Prisma.sql`vch AS (
    SELECT x.id, x.payment_id, x.cur,
           CASE WHEN x."cbteTipo" = ANY(${CREDIT_NOTE_TYPES}::int[]) THEN -x."impTotal" ELSE x."impTotal" END AS signed
    FROM (
      SELECT c.id, c."paymentId" AS payment_id, c."cbteTipo", c."impTotal", c.currency::text AS cur
      FROM comprobantes c WHERE ${scope} AND c.status = 'Emitido'
      UNION
      SELECT n.id, c."paymentId", n."cbteTipo", n."impTotal", n.currency::text
      FROM comprobantes c JOIN comprobantes n ON n."originalComprobanteId" = c.id AND n.status = 'Emitido'
      WHERE ${scope}
    ) x
  )`;
}

export interface ProfitabilityAggregate {
  propertyId: string;
  currency: string;
  /** Campos con que se arma el nombre de la unidad. */
  property: { title: string | null; street: string | null; number: string | null; floor: string | null; apartment: string | null };
  cobrado: Decimal;
  facturado: Decimal;
  comisiones: Decimal;
}

interface ProfitabilityRaw {
  pid: string;
  currency: string;
  title: string | null;
  street: string | null;
  number: string | null;
  floor: string | null;
  apartment: string | null;
  cobrado: Prisma.Decimal | null;
  facturado: Prisma.Decimal | null;
  comisiones: Prisma.Decimal | null;
}

const dec = (value: Prisma.Decimal | null | undefined) => new Decimal(value?.toString() ?? '0');

/**
 * Cobrado, facturado neto y comisión por propiedad y moneda, en el orden en que aparece cada una en los cobros.
 * El cobrado y la comisión por porcentaje van a la moneda del cobro, la comisión fija a la de la comisión y lo
 * facturado a la de cada comprobante.
 */
export async function aggregateProfitability(db: RawQueryClient, slice: PaymentSlice): Promise<ProfitabilityAggregate[]> {
  const rows = await db.$queryRaw<ProfitabilityRaw[]>(Prisma.sql`
    WITH ${paymentsCte(slice)}, ${vouchersCte(slice)}, parts AS (
      SELECT pid, cur AS currency, MIN(rk) * 4 AS ord, SUM(amount) AS cobrado, 0::numeric AS facturado,
             SUM(CASE WHEN percentage IS NOT NULL THEN ROUND(amount * percentage / 100, 2) ELSE 0 END) AS comisiones
      FROM pay GROUP BY pid, cur
      UNION ALL
      SELECT pay.pid, vch.cur, MIN(pay.rk) * 4 + 1, 0, SUM(vch.signed), 0
      FROM vch JOIN pay ON pay.id = vch.payment_id GROUP BY pay.pid, vch.cur
      UNION ALL
      SELECT pid, ccur, MIN(rk) * 4 + 2, 0, 0, SUM("fixedAmount")
      FROM pay WHERE percentage IS NULL AND "fixedAmount" IS NOT NULL GROUP BY pid, ccur
    )
    SELECT parts.pid, parts.currency, pr.title, pr.street, pr.number, pr.floor, pr.apartment,
           SUM(parts.cobrado) AS cobrado, SUM(parts.facturado) AS facturado, SUM(parts.comisiones) AS comisiones
    FROM parts JOIN properties pr ON pr.id = parts.pid
    GROUP BY parts.pid, parts.currency, pr.title, pr.street, pr.number, pr.floor, pr.apartment
    ORDER BY MIN(parts.ord), parts.pid, parts.currency
  `);
  return rows.map((r) => ({
    propertyId: r.pid,
    currency: r.currency,
    property: { title: r.title, street: r.street, number: r.number, floor: r.floor, apartment: r.apartment },
    cobrado: dec(r.cobrado),
    facturado: dec(r.facturado),
    comisiones: dec(r.comisiones),
  }));
}

export interface CashFlowAggregate {
  /** `YYYY-MM` del cobro. */
  monthKey: string;
  currency: string;
  ingresos: Decimal;
  facturado: Decimal;
}

interface CashFlowRaw {
  mk: string;
  currency: string;
  ingresos: Prisma.Decimal | null;
  facturado: Prisma.Decimal | null;
}

/** Ingresos (cobros vigentes) y facturado neto por mes del cobro y moneda. */
export async function aggregateInflows(db: RawQueryClient, slice: PaymentSlice): Promise<CashFlowAggregate[]> {
  const rows = await db.$queryRaw<CashFlowRaw[]>(Prisma.sql`
    WITH ${paymentsCte(slice)}, ${vouchersCte(slice)}, parts AS (
      SELECT to_char("paidAt", 'YYYY-MM') AS mk, cur AS currency, SUM(amount) AS ingresos, 0::numeric AS facturado
      FROM pay GROUP BY 1, 2
      UNION ALL
      SELECT to_char(pay."paidAt", 'YYYY-MM'), vch.cur, 0, SUM(vch.signed)
      FROM vch JOIN pay ON pay.id = vch.payment_id GROUP BY 1, 2
    )
    SELECT mk, currency, SUM(ingresos) AS ingresos, SUM(facturado) AS facturado
    FROM parts GROUP BY mk, currency ORDER BY mk, currency
  `);
  return rows.map((r) => ({ monthKey: r.mk, currency: r.currency, ingresos: dec(r.ingresos), facturado: dec(r.facturado) }));
}
