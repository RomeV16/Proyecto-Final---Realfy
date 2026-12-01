import { withDetail, withParams } from '../../common/errors/error-params';
import { ConflictException } from '@nestjs/common';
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
    extra.adjustments ?? { applyDueAdjustments: jest.fn().mockResolvedValue({ applied: [], skipped: [] }), legacyLeftToReview: jest.fn().mockResolvedValue({ count: 0, contracts: [] }) },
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

describe('Aprobar en lote (DEF-252, CP-1813, CP-1883)', () => {
  /** Cliente con transacción: lo escrito dentro solo queda si la transacción termina bien. */
  function txClient(statuses: Record<string, string>) {
    const client: any = {
      $queryRaw: jest.fn(async () => [{ id: 'x' }]),
      liquidacion: {
        findFirst: jest.fn(async ({ where }: any) => ({ id: where.id, status: statuses[where.id], contractId: 'c', period: new Date(), lineItems: [] })),
      },
    };
    client.$transaction = jest.fn(async (fn: any) => {
      const snapshot = { ...statuses };
      try {
        return await fn(client);
      } catch (error) {
        Object.assign(statuses, snapshot);
        throw error;
      }
    });
    return client;
  }

  it('CP-1813 — un borrador pasa por revisión y queda aprobado en una transacción; otro estado vuelve con su motivo', async () => {
    const statuses: Record<string, string> = { 'l-1': 'Borrador', 'l-2': 'Enviada' };
    const client = txClient(statuses);
    const service = build(client);
    const steps: [string, string][] = [];
    jest.spyOn(service as any, 'transitionInTx').mockImplementation(async (_tx: any, _t: any, id: any, status: any) => {
      steps.push([id, status]);
      statuses[id] = status;
      return { fromStatus: 'x', updateData: {} };
    });

    const result = await service.bulkApprove(['l-1', 'l-2', 'l-1']);
    expect(steps).toEqual([
      ['l-1', 'Revision'],
      ['l-1', 'Aprobada'],
    ]);
    expect(client.$transaction).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      processed: 1,
      failed: 1,
      total: 2,
      failures: [{ id: 'l-2', error: 'BULK_INVALID_STATUS', message: expect.any(String) }],
    });
  });

  it('CP-1883 — si el borrador no llega a Aprobada (ajuste pendiente), la transacción se deshace y queda en Borrador', async () => {
    const statuses: Record<string, string> = { 'l-1': 'Borrador' };
    const client = txClient(statuses);
    const service = build(client);
    jest.spyOn(service as any, 'transitionInTx').mockImplementation(async (_tx: any, _t: any, id: any, status: any) => {
      if (status === 'Aprobada') {
        throw new ConflictException({ error: 'ADJUSTMENT_PENDING', message: 'El ajuste de alquiler del 2026-12-01 todavía no se aplicó' });
      }
      statuses[id] = status;
      return { fromStatus: 'Borrador', updateData: {} };
    });
    const result = await service.bulkApprove(['l-1']);
    expect(result.failures).toEqual([{ id: 'l-1', error: 'ADJUSTMENT_PENDING', message: expect.stringContaining('2026-12-01') }]);
    expect(statuses['l-1']).toBe('Borrador');
  });

  it('CP-1894 — con descuentos mayores que el subtotal no se aprueba en lote: falla con su motivo y no cambia nada', async () => {
    const statuses: Record<string, string> = { 'l-1': 'Borrador' };
    const client = txClient(statuses);
    client.liquidacion.findFirst.mockImplementation(async ({ where }: any) => ({
      id: where.id,
      status: statuses[where.id],
      lineItems: [
        { type: 'Alquiler', amount: '100000' },
        { type: 'Descuento', amount: '120000' },
      ],
    }));
    const service = build(client);
    const step = jest.spyOn(service as any, 'transitionInTx');
    const result = await service.bulkApprove(['l-1']);
    expect(result.failures).toEqual([
      {
        id: 'l-1',
        error: 'BULK_DISCOUNT_EXCESS',
        message: expect.stringContaining('20.000,00'),
        params: { excessMoney: '20000.00', currency: 'ARS' },
      },
    ]);
    expect(step).not.toHaveBeenCalled();
    expect(statuses['l-1']).toBe('Borrador');
  });

  it('CP-3500 — la falla de una fila lleva los datos (`params`) y el texto de un tercero (`detail`) del error original', async () => {
    const client = txClient({ 'l-1': 'Borrador' });
    const service = build(client);
    jest.spyOn(service as any, 'transitionInTx').mockImplementation(async () => {
      throw withDetail(
        withParams(new ConflictException({ error: 'SETTLEMENT_AFTER_CONTRACT_END', message: 'm' }), { endDate: '2026-10-31' }),
        'motivo de un tercero',
      );
    });
    const result = await service.bulkApprove(['l-1']);
    expect(result.failures).toEqual([
      { id: 'l-1', error: 'SETTLEMENT_AFTER_CONTRACT_END', message: 'm', params: { endDate: '2026-10-31' }, detail: 'motivo de un tercero' },
    ]);
  });
});
