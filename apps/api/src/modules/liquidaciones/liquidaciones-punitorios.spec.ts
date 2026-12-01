import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';
import { makeFakePenaltyDb } from '../penalties/penalties.testing';

jest.mock('./pdf.service', () => ({ PdfService: jest.fn() }));

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const fixed = { mode: 'daily_fixed', value: '10', graceDays: 0, maxMultiplier: '5.0' };

/**
 * Cobro con punitorios: `registerPayment` con `settlePenalties` agrega el
 * renglón Multa a la misma liquidación y el pago tiene que cubrir el total.
 */
function buildPayment(opts: { total?: string; payments?: any[]; penalties?: any[]; status?: string; rule?: Record<string, unknown> } = {}) {
  const db = makeFakePenaltyDb({
    liquidaciones: [{ id: 'liq-1', total: opts.total ?? '1000', dueDate: d('2026-03-10'), payments: opts.payments ?? [] }],
    penalties: opts.penalties,
    tenantConfig: { ...fixed, ...opts.rule },
  });
  const lines: any[] = [{ id: 'li-1', type: 'Alquiler', amount: '1000.00', sortOrder: 0 }];
  const liquidacion: any = {
    id: 'liq-1',
    tenantId: 'tenant-1',
    contractId: 'contract-1',
    status: opts.status ?? 'Vencida',
    total: opts.total ?? '1000',
    currency: 'ARS',
    dueDate: d('2026-03-10'),
    payments: opts.payments ?? [],
  };
  const created: any[] = [];
  Object.assign(db.client, {
    liquidacion: {
      findFirst: jest.fn(async () => liquidacion),
      update: jest.fn(async ({ data }: any) => {
        Object.assign(liquidacion, data);
        return liquidacion;
      }),
    },
    liquidacionLineItem: {
      findFirst: jest.fn(async () => ({ sortOrder: lines.length - 1 })),
      create: jest.fn(async ({ data }: any) => {
        lines.push(data);
        return data;
      }),
      findMany: jest.fn(async () => lines),
    },
    payment: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: 'pay-1', ...data };
        created.push(row);
        return row;
      }),
    },
  });
  const service = new LiquidacionesService(
    { client: db.client } as unknown as PrismaService,
    { getTenantId: () => 'tenant-1', getUserId: () => 'user-1' } as unknown as TenantContextService,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    db.service,
    {} as any,
    { record: jest.fn(async (_tx: any, ctx: any) => ctx.payment) } as any,
  );
  jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'liq-1', lineItems: lines } as any);
  return { ...db, service, lines, created, liquidacion };
}

const pay = (amount: string, extra: Record<string, unknown> = {}) => ({
  amount,
  method: 'Transferencia',
  paidAt: '2026-03-20',
  ...extra,
});

describe('registerPayment: caja y recibo (ADR-0012)', () => {
  it.each([
    ['la transacción venció', { code: 'P2028' }],
    ['la base cortó la espera de un cerrojo', { code: 'P2010', meta: { code: '55P03' } }],
    ['abrazo mortal', { code: 'P2034' }],
  ])('CP-4096 — si %s, responde 503 PAYMENT_BUSY (reintentable) y no 500', async (_label, failure) => {
    const { service, client } = buildPayment() as any;
    client.payment.findFirst = jest.fn(async () => null);
    client.$transaction = jest.fn(async () => {
      throw Object.assign(new Error('busy'), failure);
    });
    const error: any = await service.registerPayment('liq-1', pay('400')).catch((e: unknown) => e);
    expect(error.getStatus()).toBe(503);
    expect(error.getResponse()).toMatchObject({ error: 'PAYMENT_BUSY', retryAfterSeconds: 2 });
  });

  it.each([
    ['la lectura de la liquidación', 'liquidacion'],
    ['la carga de punitorios', 'penalties'],
  ])('CP-4099 — sin conexión libre en el pool (P2024) en %s responde 503 PAYMENT_BUSY y no 500', async (_label, where) => {
    const { service, client } = buildPayment() as any;
    const poolTimeout = Object.assign(new Error('Timed out fetching a new connection from the connection pool'), { code: 'P2024' });
    if (where === 'liquidacion') client.liquidacion.findFirst = jest.fn(async () => Promise.reject(poolTimeout));
    else (service as any).penalties.loadContext = jest.fn(async () => Promise.reject(poolTimeout));
    client.$transaction = jest.fn();
    const error: any = await service.registerPayment('liq-1', pay('400', { settlePenalties: true })).catch((e: unknown) => e);
    expect(error.getStatus()).toBe(503);
    expect(error.getResponse()).toMatchObject({ error: 'PAYMENT_BUSY', retryAfterSeconds: 2 });
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('CP-4099 — un abrazo mortal sin código (texto de Postgres) también es 503 y P2024 dentro de la transacción también', async () => {
    const { service, client } = buildPayment() as any;
    client.payment.findFirst = jest.fn(async () => null);
    for (const failure of [new Error('deadlock detected'), Object.assign(new Error('pool'), { code: 'P2024' })]) {
      client.$transaction = jest.fn(async () => {
        throw failure;
      });
      const error: any = await service.registerPayment('liq-1', pay('400')).catch((e: unknown) => e);
      expect(error.getResponse()).toMatchObject({ error: 'PAYMENT_BUSY' });
    }
  });

  it('CP-4096 — un error que no es de espera sigue siendo el error original', async () => {
    const { service, client } = buildPayment() as any;
    client.payment.findFirst = jest.fn(async () => null);
    client.$transaction = jest.fn(async () => {
      throw new Error('otro');
    });
    await expect(service.registerPayment('liq-1', pay('400'))).rejects.toThrow('otro');
  });

  it('pasa a la caja el cobro, lo cobrado antes y quién lo recibió, en la misma transacción', async () => {
    const { service, client } = buildPayment({ payments: [{ amount: '300', paidAt: d('2026-03-05') }] }) as any;
    client.payment.findFirst = jest.fn(async () => null);
    const record = (service as any).paymentCash.record as jest.Mock;
    const res: any = await service.registerPayment(
      'liq-1',
      pay('400', { paidAt: '2026-03-09', receivedBy: 'Inmobiliaria', inCustody: true, externalRef: 'ANT-1' }),
    );
    const [, ctx] = record.mock.calls[0];
    expect(ctx).toMatchObject({
      tenantId: 'tenant-1',
      paidBefore: '300.00',
      payment: { id: 'pay-1', amount: '400', externalRef: 'ANT-1' },
      input: { receivedBy: 'Inmobiliaria', inCustody: true, accountId: null, receivedByUserId: null },
    });
    expect(res.registeredPayment).toMatchObject({ id: 'pay-1' });
  });

  it('una referencia externa repetida se rechaza antes de crear el cobro', async () => {
    const { service, client, created } = buildPayment() as any;
    client.payment.findFirst = jest.fn(async () => ({ id: 'otro' }));
    await expect(service.registerPayment('liq-1', pay('400', { externalRef: 'ANT-1' }))).rejects.toMatchObject({
      response: { error: 'PAYMENT_EXTERNAL_REF_EXISTS' },
    });
    expect(created).toHaveLength(0);
  });
});

describe('registerPayment: cobro con punitorios', () => {
  it('agrega el renglón Multa, marca las filas y salda la liquidación', async () => {
    const { service, lines, penalties, created, liquidacion } = buildPayment();

    const result: any = await service.registerPayment('liq-1', pay('1100', { settlePenalties: true }));

    // 10 días de mora a 10 por día
    expect(lines[1]).toMatchObject({
      type: 'Multa',
      amount: '100.00',
      commissionable: true,
      beneficiary: 'Locador',
      sourceType: 'Penalty',
      sourceId: 'liq-1',
      sortOrder: 1,
    });
    expect(lines[1].description).toContain('20/03/2026');
    expect(penalties).toHaveLength(1);
    expect(penalties[0]).toMatchObject({ amount: '100.00', settledLiquidacionId: 'liq-1', status: 'active' });
    expect(liquidacion).toMatchObject({ total: '1100.00', status: 'Pagada' });
    expect(created[0].amount).toBe('1100');
    expect(result.penaltySettled).toEqual({ amount: '100.00', days: 10 });
  });

  it('un pago que no cubre el total con punitorios se rechaza y no deja nada a medias', async () => {
    const { service } = buildPayment();
    await expect(service.registerPayment('liq-1', pay('1000', { settlePenalties: true }))).rejects.toMatchObject({
      response: { error: 'PAYOFF_REQUIRES_FULL_AMOUNT', expectedAmount: '1100.00' },
    });
  });

  it('usa las filas ya registradas y descuenta lo condonado', async () => {
    const { service, lines, penalties } = buildPayment({
      penalties: [
        { amount: '30.00', status: 'waived' },
        { amount: '40.00', appliedOn: d('2026-03-15') },
      ],
    });
    // devengado a la fecha: 100; registrado: 70 (30 condonados + 40); falta 30 -> activas: 40 + 30 = 70
    const result: any = await service.registerPayment('liq-1', pay('1070', { settlePenalties: true }));
    expect(lines[1].amount).toBe('70.00');
    expect(penalties.filter((p) => p.status === 'active').every((p) => p.settledLiquidacionId === 'liq-1')).toBe(true);
    expect(result.penaltySettled.amount).toBe('70.00');
  });

  it('con PunitorioPrimero un pago parcial cobra primero el punitorio y deja el resto a cuenta', async () => {
    const { service, lines, penalties, liquidacion, created } = buildPayment({ rule: { partialPaymentAllocation: 'PunitorioPrimero' } });
    const result: any = await service.registerPayment('liq-1', pay('500', { settlePenalties: true }));
    expect(lines[1]).toMatchObject({ type: 'Multa', amount: '100.00' });
    expect(penalties[0].settledLiquidacionId).toBe('liq-1');
    expect(created[0].amount).toBe('500');
    expect(liquidacion.status).toBe('Vencida');
    expect(result.penaltySettled).toEqual({ amount: '100.00', days: 10 });
  });

  it('con PunitorioPrimero igual rechaza un pago mayor al total', async () => {
    const { service } = buildPayment({ rule: { partialPaymentAllocation: 'PunitorioPrimero' } });
    await expect(service.registerPayment('liq-1', pay('1200', { settlePenalties: true }))).rejects.toMatchObject({
      response: { error: 'PAYMENT_EXCEEDS_BALANCE' },
    });
  });

  it('si no hay punitorio que cobrar, es un pago común', async () => {
    const { service, lines } = buildPayment();
    const result: any = await service.registerPayment('liq-1', pay('1000', { paidAt: '2026-03-09', settlePenalties: true }));
    expect(lines).toHaveLength(1);
    expect(result.penaltySettled).toBeUndefined();
  });

  it('sin la marca, un pago tardío que salda la liquidación fija el devengo hasta su fecha', async () => {
    const { service, penalties, lines } = buildPayment();
    await service.registerPayment('liq-1', pay('1000'));
    expect(lines).toHaveLength(1);
    expect(penalties).toHaveLength(1);
    expect(penalties[0]).toMatchObject({ amount: '100.00', settledLiquidacionId: null, appliedOn: d('2026-03-20') });
  });

  it('un pago en término o parcial no devenga nada', async () => {
    const onTime = buildPayment();
    await onTime.service.registerPayment('liq-1', pay('1000', { paidAt: '2026-03-10' }));
    expect(onTime.penalties).toHaveLength(0);

    const partial = buildPayment();
    await partial.service.registerPayment('liq-1', pay('400'));
    expect(partial.penalties).toHaveLength(0);
  });
});

describe('liberación de los punitorios cobrados', () => {
  function buildRelease(lineItem?: any, liq: any = { id: 'liq-1', status: 'Borrador' }) {
    const penalties = { release: jest.fn().mockResolvedValue(1) };
    const serviceBills = { release: jest.fn() };
    const tx: any = {
      // La fila de la liquidación se bloquea antes de anular o de tocar un renglón.
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'liq-1' }]),
      liquidacion: { delete: jest.fn(), update: jest.fn(), findFirst: jest.fn().mockResolvedValue(liq) },
      liquidacionLineItem: {
        delete: jest.fn(),
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(lineItem),
      },
      penalty: { count: jest.fn().mockResolvedValue(0) },
      payment: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    };
    const client: any = {
      liquidacion: { findFirst: jest.fn().mockResolvedValue(liq), update: jest.fn() },
      liquidacionLineItem: {
        findFirst: jest.fn().mockResolvedValue(lineItem),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn((fn: any) => fn(tx)),
    };
    tx.liquidacion.update = jest.fn().mockResolvedValue({});
    const service = new LiquidacionesService(
      { client } as unknown as PrismaService,
      { getTenantId: () => 'tenant-1', getUserId: () => 'user-1' } as unknown as TenantContextService,
      {} as any,
      {} as any,
      {} as any,
      { record: jest.fn() } as any,
      { releaseTrueUps: jest.fn().mockResolvedValue(0) } as any,
      serviceBills as any,
      penalties as any,
      { releaseFromLiquidation: jest.fn().mockResolvedValue(0) } as any,
      { record: jest.fn(async (_tx: any, ctx: any) => ctx.payment) } as any,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({} as any);
    return { service, penalties, tx, client };
  }

  it('borrar un borrador libera sus punitorios', async () => {
    const { service, penalties, tx } = buildRelease();
    await service.remove('liq-1');
    expect(penalties.release).toHaveBeenCalledWith(tx, 'liq-1');
    expect(tx.liquidacion.update).toHaveBeenCalledWith({ where: { id: 'liq-1' }, data: expect.objectContaining({ deletedAt: expect.any(Date), deletedById: 'user-1' }) });
  });

  it('anular una liquidación emitida libera sus punitorios', async () => {
    const { service, penalties, tx } = buildRelease(undefined, { id: 'liq-1', status: 'Enviada' });
    await service.remove('liq-1');
    expect(penalties.release).toHaveBeenCalledWith(tx, 'liq-1');
  });

  it('quitar un renglón Multa libera los punitorios de su liquidación de origen', async () => {
    const { service, penalties, tx } = buildRelease({
      id: 'li-9',
      liquidacionId: 'liq-1',
      type: 'Multa',
      sourceType: 'Penalty',
      sourceId: 'liq-0',
    });
    await service.removeLineItem('li-9');
    expect(penalties.release).toHaveBeenCalledWith(tx, 'liq-1', 'liq-0');
  });

  it('quitar otro renglón no toca los punitorios', async () => {
    const { service, penalties } = buildRelease({ id: 'li-9', liquidacionId: 'liq-1', type: 'Extra', sourceType: null, sourceId: null });
    await service.removeLineItem('li-9');
    expect(penalties.release).not.toHaveBeenCalled();
  });
});
