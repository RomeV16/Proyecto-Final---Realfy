import { ContractHandoverService } from './contract-handover.service';
import { occupyRentalOperation } from '../contracts/property-occupancy';

// La ocupación de la propiedad (también la del alquiler temporario) es de la rama de fichas: acá solo se comprueba cómo se la llama.
jest.mock('../contracts/property-occupancy', () => ({
  occupiesRentalOperation: () => true,
  occupyRentalOperation: jest.fn().mockResolvedValue({ outcome: 'moved' }),
}));

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

interface Over {
  contract?: any;
  lastIssued?: any;
  later?: any[];
  agreement?: any;
  beyond?: any[];
  schedule?: { id: string }[];
  deposit?: any;
  /** Última novedad auditada del fin del contrato (para deshacer la entrega) y la de la prórroga. */
  endEvent?: any;
  extensionEvent?: any;
  afterHandover?: any[];
  /** Otro alquiler que ocupa la propiedad en los días que agregaría la entrega. */
  occupant?: { id: string; startDate: Date } | null;
  /** Locadores vigentes con cuenta de cobro y, de esas cuentas, las que están quitadas. */
  lessors?: any[];
  removedAccounts?: any[];
}

function build(over: Over = {}) {
  const contract =
    over.contract === undefined
      ? {
          id: 'c1',
          status: 'Activo',
          isActive: true,
          closedAt: null,
          startDate: utc(2026, 1, 1),
          endDate: utc(2028, 1, 1),
          actualEndDate: null,
          propertyId: 'p1',
          contractType: 'Alquiler',
        }
      : over.contract;
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    // Locadores vigentes con cuenta de cobro: ninguno (la prueba de la cuenta quitada trae los suyos).
    contractLessor: { findMany: jest.fn().mockResolvedValue(over.lessors ?? []) },
    personBankAccount: { findMany: jest.fn().mockResolvedValue(over.removedAccounts ?? []) },
    contract: {
      // La lectura del contrato bloqueado, o la de otro alquiler que ocupa la propiedad (excluye al contrato: ninguno).
      findFirst: jest.fn().mockImplementation((args: any) => Promise.resolve(args?.where?.id?.not ? (over.occupant ?? null) : contract)),
      update: jest.fn(),
    },
    liquidacion: {
      findFirst: jest.fn().mockResolvedValue(over.lastIssued ?? null),
      findMany: jest.fn().mockImplementation((args: any) => {
        if (args.where.status?.in) return Promise.resolve(over.later ?? []);
        // La evaluación del fin (`contract-end.ts`) lee de una vez las liquidaciones desde el mes del fin.
        if (args.where.status?.not === 'Anulada' && args.where.period?.gte) {
          return Promise.resolve((over.later ?? []).map((l: any) => ({ status: 'Borrador', total: 0, lineItems: [], ...l })));
        }
        if (args.where.OR) return Promise.resolve(over.afterHandover ?? []);
        return Promise.resolve(over.beyond ?? []);
      }),
    },
    adjustmentSchedule: { findMany: jest.fn().mockResolvedValue(over.schedule ?? [{ id: 's1' }, { id: 's2' }]), updateMany: jest.fn() },
    contractAgreement: { findFirst: jest.fn().mockResolvedValue(over.agreement ?? null), delete: jest.fn() },
    property: { findMany: jest.fn().mockResolvedValue([]) },
    contractDeposit: { findFirst: jest.fn().mockResolvedValue(over.deposit ?? null) },
    auditLog: {
      findFirst: jest.fn().mockImplementation((args: any) => {
        const op = JSON.stringify(args.where);
        return Promise.resolve(op.includes('"agreementId"') ? (over.extensionEvent ?? null) : (over.endEvent ?? null));
      }),
    },
  };
  const prisma = { client: { $transaction: jest.fn((fn: any) => fn(tx)) } };
  const audit = { record: jest.fn() };
  const contracts = {
    registerPreviousCloser: jest.fn(),
    releaseProperty: jest.fn(),
    occupyProperty: jest.fn(),
    lockRentalProperty: jest.fn(),
    assertNoOverlap: jest.fn(),
    summarizeClosure: jest.fn(),
    findOne: jest.fn().mockResolvedValue({ id: 'c1' }),
    dropAdjustmentsBeyond: jest.fn(),
    rebuildPendingSchedule: jest.fn(),
    moveOpenFollowUps: jest.fn(),
  };
  const followUps = { closeOpenIds: jest.fn().mockResolvedValue(['f1']), reopen: jest.fn().mockResolvedValue(1) };
  const liquidaciones = { recalculateDraftRent: jest.fn().mockResolvedValue({ recalculated: ['2026-11-01'], kept: [] }) };
  const service = new ContractHandoverService(
    prisma as any,
    { getTenantId: () => 't1' } as any,
    audit as any,
    contracts as any,
    followUps as any,
    liquidaciones as any,
  );
  return { service, tx, audit, contracts, followUps, liquidaciones };
}

describe('ContractHandoverService — registrar la entrega (CP-2570, CP-2571, CP-2662)', () => {
  it('graba la entrega como fin real, pasa a Vencido, cierra seguimientos, recalcula el borrador del mes, libera la propiedad y audita con lo que salteó', async () => {
    const { service, tx, audit, contracts, followUps, liquidaciones } = build({ deposit: { id: 'd1', amount: '100000', currency: 'ARS', status: 'Cobrado' } });
    const res = await service.register('c1', { deliveredAt: '2026-11-15', note: 'Se fue' });

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.contract.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { actualEndDate: utc(2026, 11, 15), deliveredAt: utc(2026, 11, 15), status: 'Vencido', isActive: false, closedAt: expect.any(Date) },
    });
    expect(tx.adjustmentSchedule.updateMany).toHaveBeenCalledWith({ where: { contractId: 'c1', status: 'Pending' }, data: { status: 'Skipped' } });
    expect(followUps.closeOpenIds).toHaveBeenCalledWith(tx, 'c1', 'Devuelto');
    expect(liquidaciones.recalculateDraftRent).toHaveBeenCalledWith(tx, 't1', 'c1', utc(2026, 11, 1), 'handover-prorate');
    expect(contracts.releaseProperty).toHaveBeenCalled();
    expect(contracts.summarizeClosure).toHaveBeenCalledWith('t1', 'c1');
    expect(audit.record.mock.calls[0][1].metadata).toMatchObject({
      operation: 'handover',
      skippedScheduleIds: ['s1', 's2'],
      followUpIds: ['f1'],
      recalculatedPeriods: ['2026-11-01'],
      previous: { status: 'Activo', isActive: true },
    });
    expect(res.handover).toMatchObject({
      recalculatedPeriods: ['2026-11-01'],
      settledMonth: null,
      deposit: { id: 'd1', amount: '100000', currency: 'ARS' },
    });
  });

  it('CP-3298 — una entrega posterior al fin efectivo no pisa a otro alquiler: bloquea la propiedad, busca en los días que agrega y responde 409 con ese contrato y la última fecha posible', async () => {
    const ended = { id: 'c1', status: 'Activo', isActive: true, closedAt: null, startDate: utc(2026, 1, 1), endDate: utc(2026, 10, 31), actualEndDate: null, propertyId: 'p1', contractType: 'Alquiler' };
    const taken = build({ contract: ended, occupant: { id: 'c2', startDate: utc(2026, 11, 10) } });
    await expect(taken.service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      // El otro ocupa desde su inicio, inclusive: la última fecha posible es el día anterior (CP-3315).
      response: { error: 'HANDOVER_OVERLAPS_CONTRACT', contract: { id: 'c2', startDate: '2026-11-10' }, latestHandover: '2026-11-09' },
    });
    expect(taken.contracts.lockRentalProperty).toHaveBeenCalledWith(taken.tx, 'p1', 'Alquiler');
    const where = taken.tx.contract.findFirst.mock.calls.find((c: any[]) => c[0]?.where?.id?.not)[0].where;
    expect(where).toMatchObject({ propertyId: 'p1', id: { not: 'c1' }, startDate: { lte: utc(2026, 11, 15) } });
    expect(taken.tx.contract.update).not.toHaveBeenCalled();

    // Un alquiler que ya pisaba antes del fin (dato viejo): la última fecha posible es el fin efectivo.
    const old = build({ contract: ended, occupant: { id: 'c0', startDate: utc(2026, 9, 1) } });
    await expect(old.service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({ response: { latestHandover: '2026-10-31' } });

    // Una entrega anterior al fin efectivo no agrega días: no busca.
    const early = build({ occupant: { id: 'c2', startDate: utc(2026, 11, 10) } });
    await early.service.register('c1', { deliveredAt: '2026-11-15' });
    expect(early.tx.contract.findFirst.mock.calls.some((c: any[]) => c[0]?.where?.id?.not)).toBe(false);
  });

  it('acepta la fecha real aunque el mes ya esté emitido: no lo toca, lo informa y queda en la auditoría', async () => {
    const { service, audit } = build({ lastIssued: { id: 'l9', period: utc(2026, 11, 1), status: 'Enviada' } });
    const res = await service.register('c1', { deliveredAt: '2026-11-10' });
    expect(res.handover.settledMonth).toEqual({ liquidacionId: 'l9', period: '2026-11-01', status: 'Enviada' });
    expect(audit.record.mock.calls[0][1].metadata.fullMonthSettlement).toMatchObject({ liquidacionId: 'l9' });
  });

  it('rechaza una fecha futura, anterior al inicio o al comienzo del último período emitido, con borradores de meses posteriores o sin contrato activo', async () => {
    await expect(build().service.register('c1', { deliveredAt: '2999-01-01' })).rejects.toMatchObject({ response: { error: 'HANDOVER_IN_FUTURE' } });
    await expect(build().service.register('c1', { deliveredAt: '2025-12-01' })).rejects.toMatchObject({ response: { error: 'HANDOVER_BEFORE_START' } });
    await expect(build({ lastIssued: { id: 'l', period: utc(2026, 11, 1), status: 'Enviada' } }).service.register('c1', { deliveredAt: '2026-10-31' })).rejects.toMatchObject({
      response: { error: 'HANDOVER_TOO_EARLY', minimum: '2026-11-01' },
    });
    await expect(build({ later: [{ id: 'l1', period: utc(2026, 12, 1) }] }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS' },
    });
    // Un rescindido que ya registró la entrega de las llaves no la registra otra vez.
    await expect(build({ contract: { id: 'c1', status: 'Rescindido', startDate: utc(2026, 1, 1), deliveredAt: utc(2026, 11, 10) } }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'CONTRACT_NOT_ACTIVE' },
    });
    await expect(build({ contract: null }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({ response: { error: 'CONTRACT_NOT_FOUND' } });
  });

  it('CP-2663 — un vencido sin decisión (activo y sin fecha de cierre) también se entrega; uno ya cerrado, no', async () => {
    const undecided = { id: 'c1', status: 'Vencido', isActive: true, closedAt: null, startDate: utc(2026, 1, 1), endDate: utc(2026, 6, 1), actualEndDate: null, propertyId: 'p1', contractType: 'Alquiler' };
    await expect(build({ contract: undecided }).service.register('c1', { deliveredAt: '2026-11-15' })).resolves.toBeDefined();
    await expect(build({ contract: { ...undecided, isActive: false, closedAt: utc(2026, 11, 1) } }).service.register('c1', { deliveredAt: '2026-11-15' })).rejects.toMatchObject({
      response: { error: 'CONTRACT_NOT_ACTIVE' },
    });
  });
});

describe('ContractHandoverService — deshacer la entrega (CP-2664)', () => {
  const closed = {
    id: 'c1',
    status: 'Vencido',
    isActive: false,
    closedAt: utc(2026, 11, 16),
    startDate: utc(2026, 1, 1),
    endDate: utc(2028, 1, 1),
    actualEndDate: utc(2026, 11, 15),
    propertyId: 'p1',
    contractType: 'Alquiler',
  };
  const event = {
    id: 'a1',
    createdAt: new Date('2026-11-16T10:00:00Z'),
    changes: {
      operation: 'handover',
      skippedScheduleIds: ['s1', 's2'],
      followUpIds: ['f1'],
      previous: { status: 'Activo', isActive: true, actualEndDate: null, closedAt: null },
    },
  };

  it('devuelve el contrato a como estaba: estado, fin real, cierre, cronograma, seguimientos, ocupación y borrador del mes', async () => {
    const { service, tx, audit, contracts, followUps, liquidaciones } = build({ contract: closed, endEvent: event });
    await service.undoHandover('c1');
    expect(contracts.assertNoOverlap).toHaveBeenCalled();
    expect(tx.contract.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { status: 'Activo', isActive: true, actualEndDate: null, closedAt: null, deliveredAt: null },
    });
    expect(tx.adjustmentSchedule.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['s1', 's2'] }, status: 'Skipped' }, data: { status: 'Pending' } });
    expect(followUps.reopen).toHaveBeenCalledWith(tx, ['f1']);
    expect(contracts.lockRentalProperty).toHaveBeenCalledWith(tx, 'p1', 'Alquiler');
    expect(occupyRentalOperation).toHaveBeenCalledWith(tx, 't1', 'p1', 'Alquiler');
    expect(liquidaciones.recalculateDraftRent).toHaveBeenCalledWith(tx, 't1', 'c1', utc(2026, 11, 1), 'handover-undo');
    expect(audit.record.mock.calls[0][1].metadata).toMatchObject({ operation: 'handover-undo', scheduleRestored: 2, followUpsReopened: 1 });
  });

  it('CP-3827 — no se deshace la entrega si un locador vigente cobra en una cuenta quitada: 409 LESSOR_BANK_ACCOUNT_DELETED', async () => {
    const lessors = [{ id: 'l1', bankAccountId: 'acc-1', person: { firstName: 'Ana', lastName: 'Prueba' } }];
    const { service, tx } = build({ contract: closed, endEvent: event, lessors, removedAccounts: [{ id: 'acc-1' }] });
    await expect(service.undoHandover('c1')).rejects.toMatchObject({
      response: { error: 'LESSOR_BANK_ACCOUNT_DELETED', params: { count: 1 }, items: [{ entity: 'ContractLessor', id: 'l1', label: 'Ana Prueba' }] },
    });
    expect(tx.contract.update).not.toHaveBeenCalled();
    // Con la cuenta viva, sí.
    await expect(build({ contract: closed, endEvent: event, lessors }).service.undoHandover('c1')).resolves.not.toThrow();
  });

  it('se rechaza sin entrega que deshacer, si lo último no es la entrega o con liquidaciones generadas después', async () => {
    await expect(build({ contract: { ...closed, status: 'Activo', isActive: true } }).service.undoHandover('c1')).rejects.toMatchObject({ response: { error: 'NO_HANDOVER' } });
    await expect(build({ contract: closed, endEvent: null }).service.undoHandover('c1')).rejects.toMatchObject({ response: { error: 'NO_HANDOVER' } });
    await expect(build({ contract: closed, endEvent: { ...event, changes: { operation: 'oral-extension' } } }).service.undoHandover('c1')).rejects.toMatchObject({
      response: { error: 'NO_HANDOVER' },
    });
    await expect(
      build({ contract: closed, endEvent: event, afterHandover: [{ id: 'l2', period: utc(2026, 12, 1), status: 'Borrador' }] }).service.undoHandover('c1'),
    ).rejects.toMatchObject({ response: { error: 'HANDOVER_HAS_SETTLEMENTS' } });
  });
});

describe('ContractHandoverService — deshacer la prórroga (CP-2572, CP-2665)', () => {
  const extended = { id: 'c1', status: 'Activo', startDate: utc(2026, 1, 1), endDate: utc(2028, 1, 1), actualEndDate: utc(2028, 6, 1), propertyId: 'p1', contractType: 'Alquiler' };
  const agreement = { id: 'a1', effectiveFrom: utc(2028, 1, 1), effectiveTo: utc(2028, 6, 1) };

  it('vuelve el fin real al anterior (el pactado si era la primera), anula el convenio y rehace el cronograma', async () => {
    const { service, tx, audit, contracts } = build({ contract: extended, agreement });
    await service.undoExtension('c1');

    expect(tx.contractAgreement.delete).toHaveBeenCalledWith({ where: { id: 'a1' } });
    expect(tx.contract.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { actualEndDate: null } });
    expect(contracts.rebuildPendingSchedule).toHaveBeenCalledWith('c1', tx);
    expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { operation: 'oral-extension-undo', reactivated: false } });
  });

  it('con una prórroga anterior el fin real queda en el fin de esa', async () => {
    const { service, tx } = build({ contract: extended, agreement: { ...agreement, effectiveFrom: utc(2028, 3, 1) } });
    await service.undoExtension('c1');
    expect(tx.contract.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { actualEndDate: utc(2028, 3, 1) } });
  });

  it('CP-2665 — si la prórroga había reactivado un contrato vencido, lo devuelve a Vencido con su fecha de cierre, libera la propiedad y reabre el seguimiento', async () => {
    const closedAt = utc(2026, 11, 16);
    const { service, tx, contracts, followUps, audit } = build({
      contract: { ...extended, actualEndDate: utc(2027, 3, 31) },
      agreement: { id: 'a2', effectiveFrom: utc(2026, 11, 15), effectiveTo: utc(2027, 3, 31) },
      extensionEvent: { changes: { operation: 'oral-extension', reactivated: true, followUpIds: ['f1'], previous: { status: 'Vencido', isActive: false, closedAt } } },
    });
    await service.undoExtension('c1');
    expect(tx.contract.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { actualEndDate: utc(2026, 11, 15), status: 'Vencido', isActive: false, closedAt },
    });
    expect(contracts.releaseProperty).toHaveBeenCalled();
    expect(followUps.reopen).toHaveBeenCalledWith(tx, ['f1']);
    expect(tx.adjustmentSchedule.updateMany).toHaveBeenCalledWith({ where: { contractId: 'c1', status: 'Pending' }, data: { status: 'Skipped' } });
    expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { reactivated: true, followUpsReopened: 1 } });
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
