import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PipelinesService } from './pipelines.service';
import { INCLUDE_DELETED } from '../../common/prisma/soft-delete';

const PIPELINE = 'pipe-1';
const STAGE = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

function build(opts: { leads?: number; target?: boolean; stageIsDefault?: boolean } = {}) {
  const { leads = 0, target = true, stageIsDefault = false } = opts;
  const stageLookup = ({ where }: any) => {
    if (where.id === STAGE) return Promise.resolve({ id: STAGE, pipelineId: PIPELINE, isDefault: stageIsDefault });
    return Promise.resolve(target && where.id === TARGET ? { id: TARGET, pipelineId: PIPELINE } : null);
  };
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    lead: {
      count: jest.fn().mockResolvedValue(leads),
      findMany: jest.fn().mockResolvedValue([{ id: 'l1' }, { id: 'l2' }]),
      updateMany: jest.fn().mockResolvedValue({ count: leads }),
    },
    pipelineStage: {
      findFirst: jest.fn().mockImplementation(stageLookup),
      findMany: jest.fn().mockResolvedValue([
        { id: 'a', sortOrder: 1, isDefault: false },
        { id: 'b', sortOrder: 2, isDefault: false },
      ]),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'nueva', ...data })),
    },
    pipeline: {
      findFirst: jest.fn().mockResolvedValue({ id: PIPELINE, stages: [{ id: 'a' }, { id: 'b' }] }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const client: any = {
    pipeline: { findFirst: jest.fn().mockResolvedValue({ id: PIPELINE }), update: jest.fn().mockResolvedValue({ id: PIPELINE }) },
    pipelineStage: { findFirst: jest.fn().mockImplementation(stageLookup), update: jest.fn().mockResolvedValue({ id: STAGE }) },
    lead: {
      count: jest.fn().mockResolvedValue(leads),
      groupBy: jest.fn().mockResolvedValue([{ currentStageId: 'a', _count: { _all: 2 } }]),
    },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const tenantContext = { getTenantId: () => 't1', getUserId: () => 'user-1' };
  const service = new PipelinesService({ client } as any, tenantContext as any, audit as any);
  return { service, client, tx, audit };
}

/** La etapa o el embudo quedaron marcados (eliminación lógica), nunca borrados. */
const softDeleted = expect.objectContaining({ deletedAt: expect.any(Date), deletedById: 'user-1' });

describe('CP-1602: PipelinesService elimina sin perder interesados', () => {
  describe('removeStage', () => {
    it('responde 409 STAGE_HAS_LEADS con el conteo si hay interesados y no se indica destino', async () => {
      const { service, tx } = build({ leads: 4 });
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'STAGE_HAS_LEADS', count: 4 });
      expect(tx.pipelineStage.update).not.toHaveBeenCalled();
    });

    it('CP-3594: mueve, marca la etapa como eliminada, renumera y audita en una transacción', async () => {
      const { service, tx, audit } = build({ leads: 2 });
      await expect(service.removeStage(PIPELINE, STAGE, { moveLeadsTo: TARGET })).resolves.toEqual({
        deleted: true,
        movedLeads: 2,
      });
      // También los interesados eliminados: así ninguno queda en una etapa eliminada y se restaura en la nueva.
      expect(tx.lead.updateMany).toHaveBeenCalledWith({
        where: { currentStageId: STAGE, deletedAt: INCLUDE_DELETED },
        data: { currentStageId: TARGET },
      });
      expect(tx.pipelineStage.update).toHaveBeenCalledWith({ where: { id: STAGE }, data: softDeleted });
      expect(tx.pipelineStage.update).toHaveBeenCalledWith({ where: { id: 'a' }, data: { sortOrder: 0 } });
      expect(tx.pipelineStage.update).toHaveBeenCalledWith({ where: { id: 'b' }, data: { sortOrder: 1 } });
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          entity: 'PipelineStage',
          metadata: expect.objectContaining({ fromStageId: STAGE, toStageId: TARGET, movedLeads: 2, leadIds: ['l1', 'l2'] }),
        }),
      );
    });

    it('rechaza la misma etapa (400) y un destino que no es de este embudo (404)', async () => {
      await expect(build({ leads: 1 }).service.removeStage(PIPELINE, STAGE, { moveLeadsTo: STAGE })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        build({ leads: 1, target: false }).service.removeStage(PIPELINE, STAGE, { moveLeadsTo: TARGET }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rechaza un destino que no es un id', async () => {
      await expect(build().service.removeStage(PIPELINE, STAGE, { moveLeadsTo: 'x' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('404 si la etapa no existe en el embudo', async () => {
      await expect(build().service.removeStage(PIPELINE, 'otra')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('CP-3595: un interesado que entra entre el conteo y la eliminación se ve con el embudo tomado: 409 sin marcar nada', async () => {
      const { service, tx } = build({ leads: 0 });
      tx.lead.count.mockResolvedValue(1);
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'STAGE_HAS_LEADS', count: 1 });
      expect(tx.pipelineStage.update).not.toHaveBeenCalled();
    });

    it('CP-3595: si el destino se eliminó en paralelo responde 404 TARGET_STAGE_NOT_FOUND sin mover a nadie', async () => {
      const { service, tx } = build({ leads: 1 });
      tx.pipelineStage.findFirst.mockImplementation(({ where }: any) =>
        Promise.resolve(where.id === STAGE ? { id: STAGE, pipelineId: PIPELINE } : null),
      );
      const err: any = await service.removeStage(PIPELINE, STAGE, { moveLeadsTo: TARGET }).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.getResponse().error).toBe('TARGET_STAGE_NOT_FOUND');
      expect(tx.lead.updateMany).not.toHaveBeenCalled();
    });

    it('CP-3595: si la etapa se eliminó en paralelo responde 404 STAGE_NOT_FOUND', async () => {
      const { service, tx } = build();
      tx.pipelineStage.findFirst.mockResolvedValue(null);
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err.getResponse().error).toBe('STAGE_NOT_FOUND');
      expect(tx.pipelineStage.update).not.toHaveBeenCalled();
    });

    it('CP-1608: con un embudo de otra inmobiliaria responde 404 sin tocar la etapa (eliminar, editar y reordenar)', async () => {
      const { service, client, tx } = build();
      client.pipeline.findFirst.mockResolvedValue(null);
      tx.pipeline.findFirst.mockResolvedValue(null);
      for (const call of [
        () => service.removeStage(PIPELINE, STAGE),
        () => service.updateStage(PIPELINE, STAGE, { name: 'x' }),
        () => service.reorderStages(PIPELINE, { stageIds: [STAGE] }),
        () => service.addStage(PIPELINE, { name: 'x', sortOrder: 0 }),
      ]) {
        const err: any = await call().catch((e) => e);
        expect(err).toBeInstanceOf(NotFoundException);
        expect(err.getResponse().error).toBe('PIPELINE_NOT_FOUND');
      }
      expect(client.pipelineStage.findFirst).not.toHaveBeenCalled();
      expect(tx.pipelineStage.update).not.toHaveBeenCalled();
    });

    it('propaga cualquier otro error de la transacción', async () => {
      const { service, tx } = build();
      tx.pipelineStage.update.mockRejectedValue(new Error('boom'));
      await expect(service.removeStage(PIPELINE, STAGE)).rejects.toThrow('boom');
    });
  });

  describe('reorderStages', () => {
    it('bloquea el embudo, valida las etapas y las reordena en una transacción', async () => {
      const { service, tx } = build();
      await service.reorderStages(PIPELINE, { stageIds: ['11111111-1111-4111-8111-1111111111aa'] }).catch(() => undefined);
      expect(tx.$queryRaw).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('responde 409 PIPELINE_HAS_LEADS con el conteo de interesados vivos, contado con el embudo tomado', async () => {
      const { service, tx } = build({ leads: 3 });
      const err: any = await service.remove(PIPELINE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'PIPELINE_HAS_LEADS', count: 3 });
      expect(err.getResponse().message).toContain('Podés desactivarlo');
      // Cuenta solo los vivos (la extensión filtra) y después de bloquear el embudo.
      expect(tx.lead.count).toHaveBeenCalledWith({ where: { pipelineId: PIPELINE } });
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.lead.count.mock.invocationCallOrder[0]);
      expect(tx.pipeline.update).not.toHaveBeenCalled();
    });

    it('CP-3596: sin interesados vivos marca las etapas (deletedVia = el embudo) y después el embudo, y audita', async () => {
      const { service, tx, audit } = build();
      await expect(service.remove(PIPELINE)).resolves.toEqual({ deleted: true });
      expect(tx.pipelineStage.updateMany).toHaveBeenCalledWith({
        where: { pipelineId: PIPELINE },
        data: expect.objectContaining({ deletedAt: expect.any(Date), deletedById: 'user-1', deletedVia: PIPELINE }),
      });
      expect(tx.pipeline.update).toHaveBeenCalledWith({ where: { id: PIPELINE }, data: softDeleted });
      expect(tx.pipelineStage.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.pipeline.update.mock.invocationCallOrder[0],
      );
      expect(audit.record).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          action: 'DELETE',
          entity: 'Pipeline',
          entityId: PIPELINE,
          metadata: expect.objectContaining({ operation: 'pipeline.remove', stageIds: ['a', 'b'] }),
        }),
      );
    });

    it('404 si no existe', async () => {
      const missing = build();
      missing.tx.pipeline.findFirst.mockResolvedValue(null);
      const err: any = await missing.service.remove(PIPELINE).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(missing.tx.pipeline.update).not.toHaveBeenCalled();
    });

    it('propaga cualquier otro error', async () => {
      const { service, tx } = build();
      tx.pipeline.update.mockRejectedValue(new Error('boom'));
      await expect(service.remove(PIPELINE)).rejects.toThrow('boom');
    });
  });
});

describe('CP-3616: bloqueos y carreras del embudo (revisión de la eliminación lógica)', () => {
  const sqlOf = (call: any[]) => (call[0].strings ?? []).join('?');

  it('el bloqueo del embudo filtra la inmobiliaria: uno ajeno no se bloquea y responde 404', async () => {
    const { service, tx } = build();
    tx.pipeline.findFirst.mockResolvedValue(null);
    const err: any = await service.remove(PIPELINE).catch((e) => e);
    expect(err.getResponse().error).toBe('PIPELINE_NOT_FOUND');
    expect(sqlOf(tx.$queryRaw.mock.calls[0])).toContain('"tenantId" = ?');
    expect(tx.$queryRaw.mock.calls[0][0].values).toEqual([PIPELINE, 't1']);
  });

  it('agregar una etapa toma el embudo y relee vivo dentro de la transacción', async () => {
    const { service, tx } = build();
    await expect(service.addStage(PIPELINE, { name: 'Nueva', sortOrder: 1 })).resolves.toMatchObject({ id: 'nueva', sortOrder: 1 });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.pipeline.findFirst.mock.invocationCallOrder[0]);
    expect(tx.pipelineStage.create).toHaveBeenCalled();
    // Embudo eliminado mientras esperaba el bloqueo: 404 y nada escrito.
    const gone = build();
    gone.tx.pipeline.findFirst.mockResolvedValue(null);
    const err: any = await gone.service.addStage(PIPELINE, { name: 'Nueva', sortOrder: 0 }).catch((e) => e);
    expect(err.getResponse().error).toBe('PIPELINE_NOT_FOUND');
    expect(gone.tx.pipelineStage.create).not.toHaveBeenCalled();
  });

  it('editar una etapa o un embudo eliminados en el medio responde 404, no 500', async () => {
    const p2025 = Object.assign(new Error('gone'), { code: 'P2025' });
    const { service, client } = build();
    client.pipelineStage.update.mockRejectedValue(p2025);
    const stage: any = await service.updateStage(PIPELINE, STAGE, { name: 'x' }).catch((e) => e);
    expect(stage.getResponse().error).toBe('STAGE_NOT_FOUND');
    client.pipeline.update.mockRejectedValue(p2025);
    const pipeline: any = await service.update(PIPELINE, { name: 'x' }).catch((e) => e);
    expect(pipeline.getResponse().error).toBe('PIPELINE_NOT_FOUND');
    client.pipeline.update.mockRejectedValue(new Error('boom'));
    await expect(service.update(PIPELINE, { name: 'x' })).rejects.toThrow('boom');
  });
});

describe('CP-1760: conteo de interesados eliminados por etapa', () => {
  it('findAll y findOne suman deletedLeadCount con una sola consulta por lo eliminado', async () => {
    const { service, client } = build();
    client.pipeline.findMany = jest.fn().mockResolvedValue([
      { id: PIPELINE, stages: [{ id: 'a', _count: { leads: 0 } }, { id: 'b', _count: { leads: 1 } }] },
    ]);
    const [pipeline] = await service.findAll();
    expect(pipeline.stages.map((s: any) => [s.id, s._count.leads, s.deletedLeadCount])).toEqual([
      ['a', 0, 2],
      ['b', 1, 0],
    ]);
    expect(client.lead.groupBy).toHaveBeenCalledWith({
      by: ['currentStageId'],
      where: { currentStageId: { in: ['a', 'b'] }, deletedAt: { not: null } },
      _count: { _all: true },
    });
    client.pipeline.findFirst.mockResolvedValue({ id: PIPELINE, stages: [{ id: 'a', _count: { leads: 0 } }] });
    const one = await service.findOne(PIPELINE);
    expect(one.stages[0].deletedLeadCount).toBe(2);
  });

  it('sin etapas no consulta', async () => {
    const { service, client } = build();
    client.pipeline.findMany = jest.fn().mockResolvedValue([{ id: PIPELINE, stages: [] }]);
    await service.findAll();
    expect(client.lead.groupBy).not.toHaveBeenCalled();
  });
});
