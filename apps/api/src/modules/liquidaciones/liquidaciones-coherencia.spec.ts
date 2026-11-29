import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';

/**
 * DEF-253 (CP-1811): "Generar mes" informa cada contrato que no se pudo liquidar, con su propiedad
 * y el motivo. DEF-268 (CP-1812): el filtro de mes sin año toma el mes más cercano a hoy (en enero,
 * "diciembre" es el que pasó). DEF-252 (CP-1813): aprobar en lote pasa un borrador por revisión.
 */
function build(client: any, extra: { adjustments?: any; defaults?: any } = {}) {
  const tenantContext = { getTenantId: jest.fn().mockReturnValue('tenant-1'), getUserId: jest.fn().mockReturnValue('user-1') };
  const none = {} as any;
  return new LiquidacionesService(
    { client } as unknown as PrismaService,
    tenantContext as unknown as TenantContextService,
    none,
    none,
    extra.defaults ?? { get: jest.fn().mockResolvedValue({ leadDays: 10 }) },
    { record: jest.fn() } as any,
    extra.adjustments ?? { applyDueAdjustments: jest.fn().mockResolvedValue({ applied: [], skipped: [] }) },
    none,
    none,
    none,
    none,
  );
}

describe('Generar mes: contratos que no se liquidaron (DEF-253, CP-1811)', () => {
  it('CP-1811 — la respuesta lista cada contrato que falló con su propiedad y el motivo', async () => {
    const client: any = {
      contract: {
        findMany: jest.fn().mockResolvedValue([{ id: 'c-1', property: { title: 'Unidad A' } }, { id: 'c-2', property: null }]),
      },
      liquidacion: {
        findFirst: jest.fn().mockRejectedValueOnce(new Error('falta el alquiler del mes')).mockRejectedValueOnce(new Error('otra falla')),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const summary = await build(client).generateForPeriod(2026, 12);
    expect(summary.failed).toBe(2);
    expect(summary.failures).toEqual([
      { contractId: 'c-1', property: 'Unidad A', reason: 'falta el alquiler del mes' },
      { contractId: 'c-2', property: null, reason: 'otra falla' },
    ]);
  });
});

describe('Libro: mes sin año (DEF-268, CP-1812)', () => {
  afterEach(() => jest.useRealTimers());

  async function periodFor(month: number, now: string) {
    jest.useFakeTimers({ now: new Date(now) });
    const findMany = jest.fn().mockResolvedValue([]);
    const client: any = { liquidacion: { findMany, count: jest.fn().mockResolvedValue(0) } };
    await build(client).findAll({ month });
    return (findMany.mock.calls[0][0].where.period as Date).toISOString().slice(0, 10);
  }

  it('CP-1812 — en enero, diciembre es el del año pasado; el mes siguiente es de este año', async () => {
    expect(await periodFor(12, '2027-01-15T15:00:00.000Z')).toBe('2026-12-01');
    expect(await periodFor(2, '2027-01-15T15:00:00.000Z')).toBe('2027-02-01');
    expect(await periodFor(1, '2027-01-15T15:00:00.000Z')).toBe('2027-01-01');
    expect(await periodFor(12, '2026-11-20T15:00:00.000Z')).toBe('2026-12-01');
  });
});

describe('Aprobar en lote (DEF-252, CP-1813)', () => {
  it('CP-1813 — un borrador pasa por revisión y queda aprobado; otro estado vuelve con su motivo', async () => {
    const statuses: Record<string, string> = { 'l-1': 'Borrador', 'l-2': 'Enviada' };
    const client: any = {
      liquidacion: {
        findFirst: jest.fn(async ({ where }: any) => ({ id: where.id, status: statuses[where.id], contractId: 'c', period: new Date() })),
      },
    };
    const service = build(client);
    const transition = jest.spyOn(service, 'transition').mockImplementation(async (id: string, data: any) => {
      statuses[id] = data.status;
      return {} as any;
    });
    jest.spyOn(service, 'warningsFor').mockResolvedValue([[]]);

    const result = await service.bulkApprove(['l-1', 'l-2', 'l-1']);
    expect(transition.mock.calls.map(([id, data]) => [id, (data as any).status])).toEqual([
      ['l-1', 'Revision'],
      ['l-1', 'Aprobada'],
    ]);
    expect(result).toEqual({
      processed: 1,
      failed: 1,
      total: 2,
      failures: [{ id: 'l-2', error: 'BULK_INVALID_STATUS', message: expect.any(String) }],
    });
  });

  it('un borrador con un ajuste pendiente no se mueve: falla con ADJUSTMENT_PENDING', async () => {
    const client: any = {
      liquidacion: { findFirst: jest.fn().mockResolvedValue({ id: 'l-1', status: 'Borrador', contractId: 'c', period: new Date() }) },
    };
    const service = build(client);
    const transition = jest.spyOn(service, 'transition');
    jest.spyOn(service, 'warningsFor').mockResolvedValue([[{ code: 'ADJUSTMENT_PENDING', adjustmentDate: '2026-12-01', scheduleId: 's' } as any]]);
    const result = await service.bulkApprove(['l-1']);
    expect(transition).not.toHaveBeenCalled();
    expect(result.failures).toEqual([{ id: 'l-1', error: 'ADJUSTMENT_PENDING', message: expect.stringContaining('2026-12-01') }]);
  });
});
