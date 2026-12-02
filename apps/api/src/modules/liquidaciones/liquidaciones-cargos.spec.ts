import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';

function build(status = 'Borrador') {
  const client: any = {
    liquidacion: {
      findFirst: jest.fn().mockResolvedValue({ id: 'liq-1', status }),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    liquidacionLineItem: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({}),
    },
    penalty: { count: jest.fn().mockResolvedValue(0) },
    payment: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
  };
  client.$queryRaw = jest.fn().mockResolvedValue([{ id: 'liq-1' }]);
  client.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(client));
  // La fila de la liquidación se bloquea antes de anular o de tocar un renglón.
  client.$queryRaw = jest.fn().mockResolvedValue([{ id: 'liq-1' }]);
  client.liquidacionLineItem.findMany.mockResolvedValue([
    { type: 'Cargo', amount: '1', sourceType: 'ContractAdjustment', sourceId: 'adj-1' },
    { type: 'Cargo', amount: '1', sourceType: 'ContractAdjustment', sourceId: null },
  ]);
  const charges = { releaseFromLiquidation: jest.fn().mockResolvedValue(1) };
  const serviceBills = { release: jest.fn().mockResolvedValue(2) };
  const adjustments = { releaseTrueUps: jest.fn().mockResolvedValue(1) };
  const penalties = { release: jest.fn().mockResolvedValue(3) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new LiquidacionesService(
    { client } as unknown as PrismaService,
    { getTenantId: jest.fn().mockReturnValue('tenant-1'), getUserId: jest.fn() } as unknown as TenantContextService,
    {} as any,
    {} as any,
    {} as any,
    audit as any,
    adjustments as any,
    serviceBills as any,
    penalties as any,
    charges as any,
    { record: jest.fn(async (_tx: any, ctx: any) => ctx.payment) } as any,
  );
  jest.spyOn(service as any, 'findOne').mockResolvedValue({ id: 'liq-1' });
  return { service, client, charges, serviceBills, adjustments, audit, penalties };
}

describe('LiquidacionesService: los cargos del centro de carga vuelven a Pendiente', () => {
  it('al borrar una liquidación en borrador libera sus cargos en la misma transacción', async () => {
    const { service, client, charges } = build('Borrador');
    await service.remove('liq-1');
    expect(charges.releaseFromLiquidation).toHaveBeenCalledWith(client, { liquidacionId: 'liq-1' });
    expect(client.liquidacion.update).toHaveBeenCalledWith({
      where: { id: 'liq-1' },
      data: expect.objectContaining({ deletedAt: expect.any(Date) }),
    });
  });

  it('CP-1603 y CP-3893: eliminar un borrador lo marca con deletedAt y deletedById, y ni la fila ni sus renglones se borran', async () => {
    const { service, client } = build('Borrador');
    await service.remove('liq-1');
    expect(client.liquidacion.delete).not.toHaveBeenCalled();
    expect(client.liquidacionLineItem.deleteMany).not.toHaveBeenCalled();
    expect(client.liquidacionLineItem.delete).not.toHaveBeenCalled();
    expect(client.liquidacion.update).toHaveBeenCalledTimes(1);
    expect(client.liquidacion.update.mock.calls[0][0].data).toEqual({ deletedAt: expect.any(Date), deletedById: null });
  });

  it('CP-3894: lo libera bajo el bloqueo de la fila y deja en la auditoría el borrador con sus renglones', async () => {
    const { service, client, audit } = build('Borrador');
    await service.remove('liq-1');
    expect(client.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.liquidacion.update.mock.invocationCallOrder[0]);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'DELETE',
        entity: 'Liquidacion',
        entityId: 'liq-1',
        before: expect.objectContaining({ id: 'liq-1', lineItems: expect.any(Array) }),
        metadata: { operation: 'liquidacion.draft.remove', fromStatus: 'Borrador' },
      }),
    );
  });

  it('CP-3895: si bajo el bloqueo ya no es un borrador, no se elimina (409 LIQUIDACION_NOT_DRAFT)', async () => {
    const { service, client } = build('Borrador');
    client.liquidacion.findFirst
      .mockResolvedValueOnce({ id: 'liq-1', status: 'Borrador' })
      .mockResolvedValueOnce({ id: 'liq-1', status: 'Aprobada' });
    const err: any = await service.remove('liq-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'LIQUIDACION_NOT_DRAFT' });
    expect(client.liquidacion.update).not.toHaveBeenCalled();
  });

  it('CP-1606: un borrador con pagos no se borra: 409 LIQUIDACION_HAS_PAYMENTS y no se toca nada', async () => {
    const { service, client, charges } = build('Revision');
    client.payment.count.mockResolvedValue(1);
    const err: any = await service.remove('liq-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'LIQUIDACION_HAS_PAYMENTS' });
    expect(client.liquidacion.update).not.toHaveBeenCalled();
    expect(charges.releaseFromLiquidation).not.toHaveBeenCalled();
  });

  it('CP-1607: un borrador con punitorios generados no se borra: 409 LIQUIDACION_HAS_PENALTIES', async () => {
    const { service, client } = build('Borrador');
    client.penalty.count.mockResolvedValue(2);
    const err: any = await service.remove('liq-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'LIQUIDACION_HAS_PENALTIES' });
    expect(client.liquidacion.update).not.toHaveBeenCalled();
  });

  it('al borrar un borrador libera también las partes de boletas, y audita (sus diferencias de alquiler dejan de contar solas)', async () => {
    const { service, client, serviceBills, audit } = build('Borrador');
    await service.remove('liq-1');
    expect(serviceBills.release).toHaveBeenCalledWith(client, { liquidacionId: 'liq-1' });
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        entity: 'Liquidacion',
        entityId: 'liq-1',
        metadata: { operation: 'release-on-deleted', fromStatus: 'Borrador', released: { billParts: 2, charges: 1, penalties: 3 } },
      }),
    );
  });

  it('al anular una liquidación aprobada (remove) libera las tres cosas en la misma transacción y la deja Anulada', async () => {
    const { service, client, charges, serviceBills, audit, penalties } = build('Aprobada');
    await service.remove('liq-1');
    expect(penalties.release).toHaveBeenCalledWith(client, 'liq-1');
    // La liberación y el cambio de estado dejan cada uno su fila.
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'UPDATE', before: { status: 'Aprobada' }, after: { status: 'Anulada' }, metadata: { operation: 'liquidacion.annul' } }),
    );
    expect(client.liquidacion.update).toHaveBeenCalledWith({ where: { id: 'liq-1' }, data: { status: 'Anulada' } });
    expect(charges.releaseFromLiquidation).toHaveBeenCalledWith(client, { liquidacionId: 'liq-1' });
    expect(serviceBills.release).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ metadata: expect.objectContaining({ operation: 'release-on-annulled', fromStatus: 'Aprobada' }) }),
    );
    expect(client.liquidacion.delete).not.toHaveBeenCalled();
  });

  it('al anular con la transición a Anulada libera lo mismo; otra transición no libera nada', async () => {
    const annul = build('Aprobada');
    annul.client.liquidacion.findFirst.mockResolvedValue({ id: 'liq-1', status: 'Aprobada', receiptSeq: 1, payments: [] });
    await annul.service.transition('liq-1', { status: 'Anulada' });
    expect(annul.client.liquidacion.update).toHaveBeenCalledWith({ where: { id: 'liq-1' }, data: { status: 'Anulada' } });
    expect(annul.charges.releaseFromLiquidation).toHaveBeenCalledWith(annul.client, { liquidacionId: 'liq-1' });

    const other = build('Borrador');
    other.client.liquidacion.findFirst.mockResolvedValue({ id: 'liq-1', status: 'Borrador', receiptSeq: null, payments: [] });
    await other.service.transition('liq-1', { status: 'Revision' });
    expect(other.charges.releaseFromLiquidation).not.toHaveBeenCalled();
    expect(other.audit.record).not.toHaveBeenCalled();
  });

  it('al quitar el renglón de una corrección de ajuste solo lo borra: su mes vuelve a quedar pendiente solo', async () => {
    const { service, client } = build();
    client.liquidacionLineItem.findFirst.mockResolvedValue({
      id: 'li-3',
      liquidacionId: 'liq-1',
      sourceType: 'ContractAdjustment',
      sourceId: 'adj-9',
    });
    await service.removeLineItem('li-3');
    expect(client.liquidacionLineItem.deleteMany).toHaveBeenCalledWith({ where: { id: 'li-3', liquidacionId: 'liq-1' } });
  });

  it('al quitar el renglón de un cargo lo libera', async () => {
    const { service, client, charges } = build();
    client.liquidacionLineItem.findFirst.mockResolvedValue({
      id: 'li-1',
      liquidacionId: 'liq-1',
      sourceType: 'PendingCharge',
      sourceId: 'pc-1',
    });
    await service.removeLineItem('li-1');
    expect(charges.releaseFromLiquidation).toHaveBeenCalledWith(client, { ids: ['pc-1'] });
  });

  it('un renglón de otro origen no toca los cargos', async () => {
    const { service, client, charges } = build();
    client.liquidacionLineItem.findFirst.mockResolvedValue({
      id: 'li-2',
      liquidacionId: 'liq-1',
      sourceType: null,
      sourceId: null,
    });
    await service.removeLineItem('li-2');
    expect(charges.releaseFromLiquidation).not.toHaveBeenCalled();
  });
});
