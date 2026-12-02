import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import type { RawQueryClient } from './report-aggregates';

/** Filtros de la comisión y los gastos administrativos de la cuenta corriente. */
export interface CommissionSlice {
  tenantId: string;
  /** Mes (`period`) desde el que se lee, como fecha `YYYY-MM-DD`. */
  periodFrom?: string;
  periodTo?: string;
  contractId?: string;
}

export interface CommissionAggregate {
  /** Mes del grupo (`YYYY-MM`). */
  periodKey: string;
  /** Período del primer renglón del grupo: con él se escribe el mes. */
  period: Date;
  contractId: string | null;
  personId: string;
  currency: string;
  person: { firstName: string | null; lastName: string | null };
  /** La unidad del contrato o, sin contrato, la del renglón. */
  property: { title: string | null; street: string | null; number: string | null; floor: string | null; apartment: string | null } | null;
  commissionType: string | null;
  /** Comisión y honorarios en positivo (en la cuenta corriente van en negativo). */
  comision: Decimal;
  honorarios: Decimal;
}

interface CommissionRaw {
  pk: string;
  first_period: Date;
  contractId: string | null;
  personId: string;
  currency: string;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  street: string | null;
  number: string | null;
  floor: string | null;
  apartment: string | null;
  has_property: boolean;
  commission_type: string | null;
  comision: Prisma.Decimal | null;
  honorarios: Prisma.Decimal | null;
}

const dec = (value: Prisma.Decimal | null | undefined) => new Decimal(value?.toString() ?? '0');

/**
 * Comisión y gastos administrativos de la cuenta corriente, sumados por mes, contrato, locador y moneda y en el orden
 * en que aparece cada grupo. Un cobro anulado no cuenta: su renglón y el contrarrenglón de la anulación se descartan
 * juntos solo si caen en el mismo mes (el cobro en un período emitido y la anulación en uno posterior se muestran los dos).
 * La inmobiliaria va explícita: la consulta no pasa por el filtro automático del cliente.
 */
export async function aggregateCommissions(db: RawQueryClient, slice: CommissionSlice): Promise<CommissionAggregate[]> {
  const rows = await db.$queryRaw<CommissionRaw[]>(Prisma.sql`
    -- incluye eliminados: el renglón de la cuenta corriente sigue nombrando a la persona y a la propiedad aunque se hayan eliminado.
    WITH e AS (
      SELECT o.id, o."sourceType", o."sourceId", o.type::text AS type, o.period, o."contractId", o."personId", o."propertyId",
             o.currency::text AS currency, o.amount,
             ROW_NUMBER() OVER (ORDER BY o.period, o.date, o."createdAt", o.id) AS rn
      FROM owner_ledger_entries o
      WHERE o."tenantId" = ${slice.tenantId} AND o.type IN ('Comision', 'Honorario')
        ${slice.periodFrom ? Prisma.sql`AND o.period >= ${slice.periodFrom}::date` : Prisma.empty}
        ${slice.periodTo ? Prisma.sql`AND o.period <= ${slice.periodTo}::date` : Prisma.empty}
        ${slice.contractId ? Prisma.sql`AND o."contractId" = ${slice.contractId}` : Prisma.empty}
    ), kept AS (
      SELECT e.* FROM e
      WHERE NOT (
        (e."sourceType" = 'PaymentVoid' AND EXISTS (
          SELECT 1 FROM owner_ledger_entries x
          WHERE x."tenantId" = ${slice.tenantId} AND x.id = e."sourceId" AND to_char(x.period, 'YYYY-MM') = to_char(e.period, 'YYYY-MM')))
        OR
        (e."sourceType" <> 'PaymentVoid' AND EXISTS (
          SELECT 1 FROM owner_ledger_entries x
          WHERE x."tenantId" = ${slice.tenantId} AND x."sourceType" = 'PaymentVoid' AND x."sourceId" = e.id
            AND to_char(x.period, 'YYYY-MM') = to_char(e.period, 'YYYY-MM')))
      )
    )
    SELECT to_char(k.period, 'YYYY-MM') AS pk, k."contractId", k."personId", k.currency,
           (ARRAY_AGG(k.period ORDER BY k.rn))[1] AS first_period,
           (ARRAY_AGG(pe."firstName" ORDER BY k.rn))[1] AS "firstName",
           (ARRAY_AGG(pe."lastName" ORDER BY k.rn))[1] AS "lastName",
           (ARRAY_AGG(COALESCE(pc.title, pk.title) ORDER BY k.rn))[1] AS title,
           (ARRAY_AGG(COALESCE(pc.street, pk.street) ORDER BY k.rn))[1] AS street,
           (ARRAY_AGG(COALESCE(pc.number, pk.number) ORDER BY k.rn))[1] AS number,
           (ARRAY_AGG(COALESCE(pc.floor, pk.floor) ORDER BY k.rn))[1] AS floor,
           (ARRAY_AGG(COALESCE(pc.apartment, pk.apartment) ORDER BY k.rn))[1] AS apartment,
           (ARRAY_AGG((pc.id IS NOT NULL OR pk.id IS NOT NULL) ORDER BY k.rn))[1] AS has_property,
           (ARRAY_AGG(cc.type::text ORDER BY k.rn))[1] AS commission_type,
           -COALESCE(SUM(k.amount) FILTER (WHERE k.type = 'Comision'), 0) AS comision,
           -COALESCE(SUM(k.amount) FILTER (WHERE k.type = 'Honorario'), 0) AS honorarios
    FROM kept k
    JOIN persons pe ON pe.id = k."personId"
    LEFT JOIN contracts c ON c.id = k."contractId"
    LEFT JOIN properties pc ON pc.id = c."propertyId"
    LEFT JOIN properties pk ON pk.id = k."propertyId" AND c.id IS NULL
    LEFT JOIN contract_commissions cc ON cc."contractId" = k."contractId"
    GROUP BY to_char(k.period, 'YYYY-MM'), k."contractId", k."personId", k.currency
    ORDER BY MIN(k.rn)
  `);
  return rows.map((r) => ({
    periodKey: r.pk,
    period: new Date(r.first_period),
    contractId: r.contractId,
    personId: r.personId,
    currency: r.currency,
    person: { firstName: r.firstName, lastName: r.lastName },
    property: r.has_property ? { title: r.title, street: r.street, number: r.number, floor: r.floor, apartment: r.apartment } : null,
    commissionType: r.commission_type,
    comision: dec(r.comision),
    honorarios: dec(r.honorarios),
  }));
}
