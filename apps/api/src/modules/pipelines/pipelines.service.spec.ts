import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PipelinesService } from './pipelines.service';
import { INCLUDE_DELETED } from '../../common/prisma/soft-delete';

const PIPELINE = 'pipe-1';
const STAGE = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

function build(opts: { leads?: number; target?: boolean; stageIsDefault?: boolean; fkOnDelete?: boolean } = {}) {
  const { leads = 0, target = true, stageIsDefault = false, fkOnDelete = false } = opts;
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    lead: {
      findMany: jest.fn().mockResolvedValue([{ id: 'l1' }, { id: 'l2' }]),
      updateMany: jest.fn().mockResolvedValue({ count: leads }) },
    pipelineStage: {
      delete: jest.fn().mockImplementation(() => {
        if (fkOnDelete) throw Object.assign(new Error('fk'), { code: 'P2003' });
        return Promise.resolve({});
      }),
      deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
      findMany: jest.fn().mockResolvedValue([
        { id: 'a', sortOrder: 1, isDefault: false },
        { id: 'b', sortOrder: 2, isDefault: false },
      ]),
      update: jest.fn().mockResolvedValue({}),
    },
    pipeline: {
      findFirst: jest.fn().mockResolvedValue({ id: PIPELINE, stages: [{ id: 'a' }, { id: 'b' }] }),
      delete: jest.fn().mockImplementation(() => {
      if (fkOnDelete) throw Object.assign(new Error('fk'), { code: 'P2003' });
      return Promise.resolve({});
    }) },
  };
  const client: any = {
    pipeline: { findFirst: jest.fn().mockResolvedValue({ id: PIPELINE }) },
    pipelineStage: {
      findFirst: jest.fn().mockImplementation(({ where }: any) => {
        if (where.id === STAGE) return Promise.resolve({ id: STAGE, pipelineId: PIPELINE, isDefault: stageIsDefault });
        return Promise.resolve(target && where.id === TARGET ? { id: TARGET, pipelineId: PIPELINE } : null);
      }),
    },
    lead: {
      count: jest.fn().mockResolvedValue(leads),
      groupBy: jest.fn().mockResolvedValue([{ currentStageId: 'a', _count: { _all: 2 } }]),
    },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PipelinesService({ client } as any, { getTenantId: () => 't1' } as any, audit as any);
  return { service, client, tx, audit };
}

describe('CP-1602: PipelinesService borra sin perder interesados', () => {
  describe('removeStage', () => {
    it('responde 409 STAGE_HAS_LEADS con el conteo si hay interesados y no se indica destino', async () => {
      const { service, tx } = build({ leads: 4 });
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'STAGE_HAS_LEADS', count: 4 });
      expect(tx.pipelineStage.delete).not.toHaveBeenCalled();
    });

    it('mueve, borra, renumera y audita en una transacción', async () => {
      const { service, tx, audit } = build({ leads: 2 });
      await expect(service.removeStage(PIPELINE, STAGE, { moveLeadsTo: TARGET })).resolves.toEqual({
        deleted: true,
        movedLeads: 2,
      });
      // También los interesados eliminados: si no, la clave foránea frenaría el borrado de la etapa.
      expect(tx.lead.updateMany).toHaveBeenCalledWith({
        where: { currentStageId: STAGE, deletedAt: INCLUDE_DELETED },
        data: { currentStageId: TARGET },
      });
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

    it('si un interesado entra entre el conteo y el borrado, la clave foránea lo frena y responde 409', async () => {
      const { service } = build({ leads: 0, fkOnDelete: true });
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().error).toBe('STAGE_HAS_LEADS');
    });

    it('si el destino se borra en paralelo responde 404 TARGET_STAGE_NOT_FOUND, no STAGE_HAS_LEADS', async () => {
      const { service, client, tx } = build({ leads: 1 });
      tx.lead.updateMany.mockRejectedValue(Object.assign(new Error('fk'), { code: 'P2003' }));
      let calls = 0;
      client.pipelineStage.findFirst.mockImplementation(({ where }: any) => {
        if (where.id === STAGE) return Promise.resolve({ id: STAGE, pipelineId: PIPELINE });
        return Promise.resolve(++calls === 1 ? { id: TARGET } : null);
      });
      const err: any = await service.removeStage(PIPELINE, STAGE, { moveLeadsTo: TARGET }).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.getResponse().error).toBe('TARGET_STAGE_NOT_FOUND');
    });

    it('si la etapa se borra en paralelo responde 404 STAGE_NOT_FOUND', async () => {
      const { service, tx } = build();
      tx.pipelineStage.delete.mockRejectedValue(Object.assign(new Error('gone'), { code: 'P2025' }));
      const err: any = await service.removeStage(PIPELINE, STAGE).catch((e) => e);
      expect(err.getResponse().error).toBe('STAGE_NOT_FOUND');
    });

    it('CP-1608: con un embudo de otra inmobiliaria responde 404 sin tocar la etapa (borrar, editar y reordenar)', async () => {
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
      expect(tx.pipelineStage.delete).not.toHaveBeenCalled();
      expect(tx.pipelineStage.update).not.toHaveBeenCalled();
    });

    it('propaga cualquier otro error de la transacción', async () => {
      const { service, tx } = build();
      tx.pipelineStage.delete.mockRejectedValue(new Error('boom'));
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
    it('responde 409 PIPELINE_HAS_LEADS con el conteo si el embudo tiene interesados', async () => {
      const { service, tx } = build({ leads: 3 });
      const err: any = await service.remove(PIPELINE).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ error: 'PIPELINE_HAS_LEADS', count: 3 });
      expect(err.getResponse().message).toContain('Podés desactivarlo');
      expect(tx.pipeline.delete).not.toHaveBeenCalled();
    });

    it('sin interesados borra primero las etapas y después el embudo', async () => {
      const { service, tx } = build();
      await expect(service.remove(PIPELINE)).resolves.toEqual({ deleted: true });
      expect(tx.pipelineStage.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.pipeline.delete.mock.invocationCallOrder[0],
      );
    });

    it('404 si no existe, y 409 si la clave foránea frena un interesado que llegó tarde', async () => {
      const missing = build();
      missing.client.pipeline.findFirst.mockResolvedValue(null);
      await expect(missing.service.remove(PIPELINE)).rejects.toBeInstanceOf(NotFoundException);

      const race = build({ fkOnDelete: true });
      const err: any = await race.service.remove(PIPELINE).catch((e) => e);
      expect(err.getResponse().error).toBe('PIPELINE_HAS_LEADS');
    });

    it('propaga cualquier otro error', async () => {
      const { service, tx } = build();
      tx.pipeline.delete.mockRejectedValue(new Error('boom'));
      await expect(service.remove(PIPELINE)).rejects.toThrow('boom');
    });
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
