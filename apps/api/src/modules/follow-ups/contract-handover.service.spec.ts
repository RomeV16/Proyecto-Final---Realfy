import { ContractHandoverService } from './contract-handover.service';

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

function build(over: { contract?: any; lastBilled?: any; drafts?: any[]; agreement?: any; beyond?: any[] } = {}) {
  const contract =
    over.contract === undefined
      ? { id: 'c1', status: 'Activo', isActive: true, startDate: utc(2026, 1, 1), endDate: utc(2028, 1, 1), actualEndDate: null, propertyId: 'p1', contractType: 'Alquiler' }
      : over.contract;
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    contract: { findFirst: jest.fn().mockResolvedValue(contract), update: jest.fn() },
    liquidacion: {
      findFirst: jest.fn().mockResolvedValue(over.lastBilled ?? null),
      findMany: jest.fn().mockImplementation((args: any) => Promise.resolve(args.where.status === 'Borrador' ? over.drafts ?? [] : over.beyond ?? [])),
    },
    adjustmentSchedule: { updateMany: jest.fn() },
    contractAgreement: { findFirst: jest.fn().mockResolvedValue(over.agreement ?? null), delete: jest.fn() },
  };
  const prisma = { client: { $transaction: jest.fn((fn: any) => fn(tx)) } };
  const audit = { record: jest.fn() };
  const contracts = {
    releaseProperty: jest.fn(),
    summarizeClosure: jest.fn(),
    findOne: jest.fn().mockResolvedValue({ id: 'c1' }),
    dropAdjustmentsBeyond: jest.fn(),
    rebuildPendingSchedule: jest.fn(),
    moveOpenFollowUps: jest.fn(),
  };
  const followUps = { closeOpenForContract: jest.fn().mockResolvedValue(1) };
  const service = new ContractHandoverService(prisma as any, { getTenantId: () => 't1' } as any, audit as any, contracts as any, followUps as any);
  return { service, tx, audit, contracts, followUps };
}

describe('ContractHandoverService — registrar la entrega (CP-2570, CP-2571)', () => {
  it('graba la entrega como fin real, pasa a Vencido, cierra seguimientos, libera la propiedad y audita', async () => {
    const { service, tx, audit, contracts, followUps } = build();
    await service.register('c1', { deliveredAt: '2026-11-15', note: 'Se fue' });

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.contract.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { actualEndDate: utc(2026, 11, 15), status: 'Vencido', isActive: false, closedAt: expect.any(Date) },
    });
    expect(tx.adjustmentSchedule.updateMany).toHaveBeenCalledWith({ where: { contractId: 'c1', status: 'Pending' }, data: { status: 'Skipped' } });
    expect(followUps.closeOpenForContract).toHaveBeenCalledWith(tx, 'c1', 'Devuelto');
    expect(contracts.releaseProperty).toHaveBeenCalled();
    expect(contracts.summarizeClosure).toHaveBeenCalledWith('t1', 'c1');
    expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { operation: 'handover' } });
  });

  it('rechaza una fecha futura, anterior al inicio o al fin del último período liquidado, con borradores posteriores o sin contrato activo', async () => {
    await expect(build().service.register('c1', { deliveredAt: '2999-01-01' })).rejects.toMatchObject({ response: { error: 'HANDOVER_IN_FUTURE' } });
    await expect(build().service.register('c1', { deliveredAt: '2025-12-01' })).rejects.toMatchObject({ response: { error: 'HANDOVER_BEFORE_START' } });
    await expect(build({ lastBilled: { period: utc(2026, 11, 1) } }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'HANDOVER_TOO_EARLY', minimum: '2026-11-30' },
    });
    await expect(build({ drafts: [{ id: 'l1', period: utc(2026, 12, 1) }] }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS' },
    });
    await expect(build({ contract: { id: 'c1', status: 'Rescindido', startDate: utc(2026, 1, 1) } }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'CONTRACT_NOT_ACTIVE' },
    });
    await expect(build({ contract: null }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({ response: { error: 'CONTRACT_NOT_FOUND' } });
  });
});

describe('ContractHandoverService — deshacer la prórroga (CP-2572)', () => {
  const extended = { id: 'c1', status: 'Activo', startDate: utc(2026, 1, 1), endDate: utc(2028, 1, 1), actualEndDate: utc(2028, 6, 1) };
  const agreement = { id: 'a1', effectiveFrom: utc(2028, 1, 1), effectiveTo: utc(2028, 6, 1) };

  it('vuelve el fin real al anterior (el pactado si era la primera), anula el convenio y rehace el cronograma', async () => {
    const { service, tx, audit, contracts } = build({ contract: extended, agreement });
    await service.undoExtension('c1');

    expect(tx.contractAgreement.delete).toHaveBeenCalledWith({ where: { id: 'a1' } });
    expect(tx.contract.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { actualEndDate: null } });
    expect(contracts.rebuildPendingSchedule).toHaveBeenCalledWith('c1', tx);
    expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { operation: 'oral-extension-undo' } });
  });

  it('con una prórroga anterior el fin real queda en el fin de esa', async () => {
    const { service, tx } = build({ contract: extended, agreement: { ...agreement, effectiveFrom: utc(2028, 3, 1) } });
    await service.undoExtension('c1');
    expect(tx.contract.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { actualEndDate: utc(2028, 3, 1) } });
  });

  it('se rechaza sin prórroga, sin convenio, con liquidaciones más allá del fin anterior o con el contrato no activo', async () => {
    await expect(build({ contract: { ...extended, actualEndDate: null } }).service.undoExtension('c1')).rejects.toMatchObject({ response: { error: 'NO_EXTENSION' } });
    await expect(build({ contract: extended }).service.undoExtension('c1')).rejects.toMatchObject({ response: { error: 'NO_EXTENSION' } });
    await expect(build({ contract: extended, agreement, beyond: [{ id: 'l1', period: utc(2028, 3, 1), status: 'Enviada' }] }).service.undoExtension('c1')).rejects.toMatchObject({
      response: { error: 'EXTENSION_HAS_SETTLEMENTS' },
    });
    await expect(build({ contract: { ...extended, status: 'Vencido' }, agreement }).service.undoExtension('c1')).rejects.toMatchObject({ response: { error: 'CONTRACT_NOT_ACTIVE' } });
  });
});
