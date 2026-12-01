import { Prisma } from '@prisma/client';
import { aggregateInflows, aggregateProfitability } from './report-aggregates';
import { aggregateCommissions } from './report-commission-aggregate';

const D = (value: string) => new Prisma.Decimal(value);

/** Cliente que anota la consulta y devuelve las filas dadas. */
function dbReturning(rows: unknown[]) {
  const $queryRaw = jest.fn().mockResolvedValue(rows);
  return { db: { $queryRaw } as any, sqlOf: () => $queryRaw.mock.calls[0][0] as Prisma.Sql };
}

describe('sumas de los reportes en la base (DEF-724)', () => {
  describe('aggregateProfitability', () => {
    it('CP-4089 — da una fila por propiedad y moneda con importes exactos', async () => {
      const { db } = dbReturning([
        { pid: 'p1', currency: 'ARS', title: 'Depto', street: null, number: null, floor: null, apartment: null, cobrado: D('100.10'), facturado: null, comisiones: D('5.01') },
      ]);

      const rows = await aggregateProfitability(db, { tenantId: 't1' });

      expect(rows).toHaveLength(1);
      expect(rows[0].propertyId).toBe('p1');
      expect(rows[0].cobrado.toFixed(2)).toBe('100.10');
      expect(rows[0].facturado.toFixed(2)).toBe('0.00');
      expect(rows[0].comisiones.toFixed(2)).toBe('5.01');
    });

    it('CP-4089 — lleva la inmobiliaria y solo los filtros pedidos', async () => {
      const bare = dbReturning([]);
      await aggregateProfitability(bare.db, { tenantId: 't1' });
      expect(bare.sqlOf().values).toEqual(expect.arrayContaining(['t1']));
      expect(bare.sqlOf().sql).not.toContain('"paidAt" >=');
      expect(bare.sqlOf().sql).not.toContain('l.status = ');

      const full = dbReturning([]);
      await aggregateProfitability(full.db, {
        tenantId: 't1',
        paidLiquidacionOnly: true,
        from: new Date('2026-01-01T00:00:00.000Z'),
        to: new Date('2026-01-31T23:59:59.999Z'),
        propertyId: 'p9',
        environment: 'simulado',
      });
      expect(full.sqlOf().sql).toContain("l.status = 'Pagada'");
      expect(full.sqlOf().values).toEqual(
        expect.arrayContaining(['t1', '2026-01-01T00:00:00.000Z', '2026-01-31T23:59:59.999Z', 'p9', 'simulado']),
      );
    });
  });

  describe('aggregateInflows', () => {
    it('CP-4089 — da ingresos y facturado por mes y moneda', async () => {
      const { db } = dbReturning([{ mk: '2026-03', currency: 'USD', ingresos: D('10.00'), facturado: D('-2.50') }]);

      const rows = await aggregateInflows(db, { tenantId: 't1' });

      expect(rows).toHaveLength(1);
      expect(rows[0].monthKey).toBe('2026-03');
      expect(rows[0].ingresos.toFixed(2)).toBe('10.00');
      expect(rows[0].facturado.toFixed(2)).toBe('-2.50');
    });
  });

  describe('aggregateCommissions', () => {
    const raw = {
      pk: '2026-10',
      first_period: new Date('2026-10-01T00:00:00Z'),
      contractId: 'c1',
      personId: 'per1',
      currency: 'ARS',
      firstName: 'Ana',
      lastName: 'Diaz',
      title: 'Belgrano 100',
      street: null,
      number: null,
      floor: null,
      apartment: null,
      has_property: true,
      commission_type: 'FixedPercent',
      comision: D('10.00'),
      honorarios: null,
    };

    it('CP-4089 — arma el grupo con la unidad, el locador y los importes', async () => {
      const { db } = dbReturning([raw, { ...raw, has_property: false, commission_type: null }]);

      const rows = await aggregateCommissions(db, { tenantId: 't1', periodFrom: '2026-01-01', periodTo: '2026-12-01', contractId: 'c1' });

      expect(rows[0]).toMatchObject({ periodKey: '2026-10', contractId: 'c1', person: { firstName: 'Ana', lastName: 'Diaz' } });
      expect(rows[0].property?.title).toBe('Belgrano 100');
      expect(rows[0].comision.toFixed(2)).toBe('10.00');
      expect(rows[0].honorarios.toFixed(2)).toBe('0.00');
      expect(rows[1].property).toBeNull();
      expect(rows[1].commissionType).toBeNull();
    });

    it('CP-4089 — lleva la inmobiliaria y los filtros de mes y contrato', async () => {
      const { db, sqlOf } = dbReturning([]);
      await aggregateCommissions(db, { tenantId: 't1', periodFrom: '2026-01-01', periodTo: '2026-12-01', contractId: 'c1' });
      expect(sqlOf().values).toEqual(expect.arrayContaining(['t1', '2026-01-01', '2026-12-01', 'c1']));

      const bare = dbReturning([]);
      await aggregateCommissions(bare.db, { tenantId: 't1' });
      expect(bare.sqlOf().sql).not.toContain('o.period >=');
    });
  });
});
