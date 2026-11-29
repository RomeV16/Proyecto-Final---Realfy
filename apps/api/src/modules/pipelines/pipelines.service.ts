import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreatePipelineSchema,
  UpdatePipelineSchema,
  CreatePipelineStageSchema,
  UpdatePipelineStageSchema,
  ReorderPipelineStagesSchema,
  RemovePipelineStageSchema,
  PipelineType,
  DEFAULT_PIPELINE_STAGES,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { AuditService } from '../../common/audit/audit.service';
import { includeDeleted, onlyDeleted } from '../../common/prisma/soft-delete';

/** Cuántos interesados hay por etapa, para que la pantalla avise antes de borrar. */
const STAGES_WITH_LEAD_COUNT = {
  orderBy: { sortOrder: 'asc' },
  include: { _count: { select: { leads: true } } },
} as const;

const interesados = (count: number) => (count === 1 ? '1 interesado' : `${count} interesados`);

/**
 * Suma a cada etapa `deletedLeadCount`, los interesados eliminados que siguen en ella. `_count.leads`
 * cuenta solo los vivos (la extensión lo filtra), pero una etapa con eliminados no se puede borrar
 * sin elegir a dónde moverlos: la pantalla necesita los dos números para explicarlo.
 */
async function withDeletedLeadCounts(client: any, pipelines: any[]) {
  const stageIds = pipelines.flatMap((p) => (p.stages ?? []).map((s: { id: string }) => s.id));
  if (stageIds.length === 0) return pipelines;
  const rows: Array<{ currentStageId: string; _count: { _all: number } }> = await client.lead.groupBy({
    by: ['currentStageId'],
    where: { currentStageId: { in: stageIds }, ...onlyDeleted() },
    _count: { _all: true },
  });
  const deleted = new Map(rows.map((r) => [r.currentStageId, r._count._all]));
  return pipelines.map((p) => ({
    ...p,
    stages: (p.stages ?? []).map((s: { id: string }) => ({ ...s, deletedLeadCount: deleted.get(s.id) ?? 0 })),
  }));
}

/** Bloquea el embudo hasta el fin de la transacción: dos cambios de etapas del mismo embudo no se pisan. */
async function lockPipeline(tx: any, pipelineId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM pipelines WHERE id = ${pipelineId} FOR UPDATE`);
}

function stageHasLeads(count: number) {
  return new ConflictException({
    error: 'STAGE_HAS_LEADS',
    message: `La etapa tiene ${interesados(count)}: indicá a qué etapa moverlos.`,
    count,
  });
}

function targetStageNotFound() {
  return new NotFoundException({
    error: 'TARGET_STAGE_NOT_FOUND',
    message: 'La etapa de destino no existe en este embudo.',
  });
}

function pipelineHasLeads(count: number) {
  return new ConflictException({
    error: 'PIPELINE_HAS_LEADS',
    message: `El embudo tiene ${interesados(count)}, activos o eliminados, y no se puede borrar mientras los tenga. Podés desactivarlo.`,
    count,
  });
}

@Injectable()
export class PipelinesService {
  private readonly logger = new Logger(PipelinesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  // ─── Seed Defaults ────────────────────────────────────

  /**
   * Seeds default Alquiler and Venta pipelines with their stages for a new tenant.
   * Called during registration — accepts a transaction client.
   */
  async seedDefaults(tenantId: string, tx: any): Promise<void> {
    for (const pipelineType of [PipelineType.Alquiler, PipelineType.Venta]) {
      const stages = DEFAULT_PIPELINE_STAGES[pipelineType];

      const pipeline = await tx.pipeline.create({
        data: {
          tenantId,
          type: pipelineType,
          name: `Pipeline ${pipelineType}`,
          isActive: true,
        },
      });

      for (const stage of stages) {
        await tx.pipelineStage.create({
          data: {
            pipelineId: pipeline.id,
            name: stage.name,
            sortOrder: stage.sortOrder,
            staleDays: stage.staleDays,
            isDefault: stage.isDefault,
          },
        });
      }

      this.logger.log(`Seeded ${pipelineType} pipeline with ${stages.length} stages`, {
        pipelineId: pipeline.id,
        tenantId,
        type: pipelineType,
        stageCount: stages.length,
      });
    }
  }

  // ─── List All Pipelines ───────────────────────────────

  async findAll() {
    const pipelines = await this.prisma.client.pipeline.findMany({
      include: { stages: STAGES_WITH_LEAD_COUNT },
      orderBy: { createdAt: 'asc' },
    });

    return withDeletedLeadCounts(this.prisma.client, pipelines);
  }

  // ─── Get Single Pipeline ──────────────────────────────

  async findOne(id: string) {
    const pipeline = await this.prisma.client.pipeline.findFirst({
      where: { id },
      include: { stages: STAGES_WITH_LEAD_COUNT },
    });

    if (!pipeline) {
      throw new NotFoundException({
        error: 'PIPELINE_NOT_FOUND',
        message: 'Pipeline not found',
      });
    }

    const [counted] = await withDeletedLeadCounts(this.prisma.client, [pipeline]);
    return counted;
  }

  // ─── Create Pipeline ─────────────────────────────────

  async create(data: unknown) {
    const validated: any = parseOrThrow(CreatePipelineSchema, data, 'Invalid pipeline data');

    const tenantId = this.tenantContext.getTenantId()!;

    try {
      const pipeline = await this.prisma.client.pipeline.create({
        data: {
          tenantId,
          type: validated.type,
          name: validated.name,
        },
        include: {
          stages: { orderBy: { sortOrder: 'asc' } },
        },
      });

      this.logger.log(`Created pipeline`, {
        pipelineId: pipeline.id,
        tenantId,
        type: validated.type,
      });

      return pipeline;
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException({
          error: 'PIPELINE_TYPE_EXISTS',
          message: `A pipeline of type ${validated.type} already exists for this tenant`,
        });
      }
      throw err;
    }
  }

  // ─── Update Pipeline ─────────────────────────────────

  async update(id: string, data: unknown) {
    const validated: any = parseOrThrow(UpdatePipelineSchema, data, 'Invalid pipeline data');

    const existing = await this.prisma.client.pipeline.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PIPELINE_NOT_FOUND',
        message: 'Pipeline not found',
      });
    }

    const pipeline = await this.prisma.client.pipeline.update({
      where: { id },
      data: validated,
      include: {
        stages: { orderBy: { sortOrder: 'asc' } },
      },
    });

    this.logger.log(`Updated pipeline`, {
      pipelineId: pipeline.id,
      fieldsUpdated: Object.keys(validated),
    });

    return pipeline;
  }

  // ─── Delete Pipeline ─────────────────────────────────

  /**
   * Un embudo con interesados no se borra: los interesados no se pueden pasar a
   * otro embudo (cada tipo tiene sus propias etapas), así que primero hay que
   * eliminarlos o resolverlos. Sin interesados, se borra con sus etapas.
   */
  async remove(id: string) {
    const existing = await this.prisma.client.pipeline.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PIPELINE_NOT_FOUND',
        message: 'Pipeline not found',
      });
    }

    const leadCount = await this.prisma.client.lead.count({ where: { pipelineId: id, ...includeDeleted() } });
    if (leadCount > 0) throw pipelineHasLeads(leadCount);

    try {
      await this.prisma.client.$transaction(async (tx: any) => {
        await tx.pipelineStage.deleteMany({ where: { pipelineId: id } });
        await tx.pipeline.delete({ where: { id } });
      });
    } catch (err: any) {
      // Un interesado que entró después del conteo: la clave foránea lo frena.
      if (err?.code === 'P2003') {
        throw pipelineHasLeads(
          await this.prisma.client.lead.count({ where: { pipelineId: id, ...includeDeleted() } }),
        );
      }
      throw err;
    }

    this.logger.log(`Deleted pipeline`, {
      pipelineId: id,
    });

    return { deleted: true };
  }

  // ─── Add Stage ────────────────────────────────────────

  async addStage(pipelineId: string, data: unknown) {
    const validated: any = parseOrThrow(CreatePipelineStageSchema, data, 'Invalid stage data');

    const pipeline = await this.prisma.client.pipeline.findFirst({
      where: { id: pipelineId },
      include: { stages: { orderBy: { sortOrder: 'asc' } } },
    });

    if (!pipeline) {
      throw new NotFoundException({
        error: 'PIPELINE_NOT_FOUND',
        message: 'Pipeline not found',
      });
    }

    // Shift existing stages down to make room for the new sortOrder
    const existingAtOrAfter = pipeline.stages.filter(
      (s: any) => s.sortOrder >= validated.sortOrder,
    );

    if (existingAtOrAfter.length > 0) {
      // Shift stages in reverse order to avoid unique constraint violations
      for (let i = existingAtOrAfter.length - 1; i >= 0; i--) {
        const stage = existingAtOrAfter[i];
        await this.prisma.client.pipelineStage.update({
          where: { id: stage.id },
          data: { sortOrder: stage.sortOrder + 1 },
        });
      }
    }

    const stage = await this.prisma.client.pipelineStage.create({
      data: {
        pipelineId,
        name: validated.name,
        sortOrder: validated.sortOrder,
        staleDays: validated.staleDays ?? null,
        isDefault: validated.isDefault ?? false,
      },
    });

    this.logger.log(`Added stage to pipeline`, {
      stageId: stage.id,
      pipelineId,
      name: validated.name,
      sortOrder: validated.sortOrder,
    });

    return stage;
  }

  /** El embudo tiene que ser de esta inmobiliaria: las etapas no se filtran por ella. */
  private async assertPipeline(pipelineId: string) {
    const pipeline = await this.prisma.client.pipeline.findFirst({ where: { id: pipelineId } });
    if (!pipeline) {
      throw new NotFoundException({
        error: 'PIPELINE_NOT_FOUND',
        message: 'Pipeline not found',
      });
    }
  }

  // ─── Update Stage ────────────────────────────────────

  async updateStage(pipelineId: string, stageId: string, data: unknown) {
    const validated: any = parseOrThrow(UpdatePipelineStageSchema, data, 'Invalid stage data');

    await this.assertPipeline(pipelineId);

    const stage = await this.prisma.client.pipelineStage.findFirst({
      where: { id: stageId, pipelineId },
    });

    if (!stage) {
      throw new NotFoundException({
        error: 'STAGE_NOT_FOUND',
        message: 'Pipeline stage not found',
      });
    }

    const updated = await this.prisma.client.pipelineStage.update({
      where: { id: stageId },
      data: validated,
    });

    this.logger.log(`Updated pipeline stage`, {
      stageId,
      pipelineId,
      fieldsUpdated: Object.keys(validated),
    });

    return updated;
  }

  // ─── Remove Stage ────────────────────────────────────

  /**
   * Borra una etapa. Si tiene interesados hay que indicar a qué otra etapa del
   * mismo embudo pasan: se mueven todos, con sus interacciones y visitas, en la
   * misma transacción que borra la etapa y renumera las que quedan.
   */
  async removeStage(pipelineId: string, stageId: string, data?: unknown) {
    const { moveLeadsTo }: { moveLeadsTo?: string } = parseOrThrow(
      RemovePipelineStageSchema,
      data ?? {},
      'Invalid stage deletion data',
    );

    await this.assertPipeline(pipelineId);

    const stage = await this.prisma.client.pipelineStage.findFirst({
      where: { id: stageId, pipelineId },
    });

    if (!stage) {
      throw new NotFoundException({
        error: 'STAGE_NOT_FOUND',
        message: 'Pipeline stage not found',
      });
    }

    const leadCount = await this.prisma.client.lead.count({ where: { currentStageId: stageId, ...includeDeleted() } });

    if (moveLeadsTo && moveLeadsTo === stageId) {
      throw new BadRequestException({
        error: 'INVALID_TARGET_STAGE',
        message: 'La etapa de destino tiene que ser distinta de la que se borra.',
      });
    }

    if (leadCount > 0 && !moveLeadsTo) throw stageHasLeads(leadCount);

    if (moveLeadsTo) {
      const target = await this.prisma.client.pipelineStage.findFirst({
        where: { id: moveLeadsTo, pipelineId },
      });
      if (!target) {
        throw targetStageNotFound();
      }
    }

    let moved = 0;
    try {
      moved = await this.prisma.client.$transaction(async (tx: any) => {
        await lockPipeline(tx, pipelineId);
        let count = 0;
        let leadIds: string[] = [];
        if (moveLeadsTo) {
          leadIds = (
            await tx.lead.findMany({ where: { currentStageId: stageId, ...includeDeleted() }, select: { id: true } })
          ).map((l: { id: string }) => l.id);
          // Se mueven también los eliminados: la etapa no se puede borrar mientras alguno la
          // referencie, y al restaurarlos vuelven en la etapa nueva.
          const result = await tx.lead.updateMany({
            where: { currentStageId: stageId, ...includeDeleted() },
            data: { currentStageId: moveLeadsTo },
          });
          count = result.count;
        }

        await tx.pipelineStage.delete({ where: { id: stageId } });

        // Re-compact sort orders after deletion
        const remaining = await tx.pipelineStage.findMany({
          where: { pipelineId },
          orderBy: { sortOrder: 'asc' },
        });
        for (let i = 0; i < remaining.length; i++) {
          if (remaining[i].sortOrder !== i) {
            await tx.pipelineStage.update({
              where: { id: remaining[i].id },
              data: { sortOrder: i },
            });
          }
        }

        await this.audit.record(tx, {
          action: 'DELETE',
          entity: 'PipelineStage',
          entityId: stageId,
          before: stage,
          metadata: {
            operation: 'pipeline-stage-delete',
            pipelineId,
            fromStageId: stageId,
            toStageId: moveLeadsTo ?? null,
            movedLeads: count,
            leadIds,
          },
        });
        return count;
      });
    } catch (err: any) {
      // Un interesado que entró después del conteo: la clave foránea lo frena.
      if (err?.code === 'P2025') {
        // Otro pedido borró la etapa entre la lectura y el borrado.
        throw new NotFoundException({
          error: 'STAGE_NOT_FOUND',
          message: 'Pipeline stage not found',
        });
      }
      if (err?.code === 'P2003') {
        // El destino se borró en paralelo: no es que la etapa tenga interesados sin destino.
        if (moveLeadsTo) {
          const target = await this.prisma.client.pipelineStage.findFirst({
            where: { id: moveLeadsTo, pipelineId },
          });
          if (!target) throw targetStageNotFound();
        }
        throw stageHasLeads(
          await this.prisma.client.lead.count({ where: { currentStageId: stageId, ...includeDeleted() } }),
        );
      }
      throw err;
    }

    this.logger.log(`Removed pipeline stage`, {
      stageId,
      pipelineId,
      movedLeads: moved,
      toStageId: moveLeadsTo ?? null,
    });

    return { deleted: true, movedLeads: moved };
  }

  // ─── Reorder Stages ──────────────────────────────────

  async reorderStages(pipelineId: string, data: unknown) {
    const validated: any = parseOrThrow(ReorderPipelineStagesSchema, data, 'Invalid reorder data');

    const stageIds: string[] = validated.stageIds;

    await this.prisma.client.$transaction(async (tx: any) => {
      await lockPipeline(tx, pipelineId);

      const pipeline = await tx.pipeline.findFirst({
        where: { id: pipelineId },
        include: { stages: true },
      });

      if (!pipeline) {
        throw new NotFoundException({
          error: 'PIPELINE_NOT_FOUND',
          message: 'Pipeline not found',
        });
      }

      const existingIds = new Set(pipeline.stages.map((s: any) => s.id));

      // Validate all provided IDs belong to this pipeline
      for (const sid of stageIds) {
        if (!existingIds.has(sid)) {
          throw new BadRequestException({
            error: 'INVALID_STAGE_ID',
            message: `Stage ${sid} does not belong to pipeline ${pipelineId}`,
          });
        }
      }

      // To avoid unique constraint violations on [pipelineId, sortOrder],
      // first set all to negative offsets, then assign final positions
      for (let i = 0; i < stageIds.length; i++) {
        await tx.pipelineStage.update({
          where: { id: stageIds[i] },
          data: { sortOrder: -(i + 1) },
        });
      }

      for (let i = 0; i < stageIds.length; i++) {
        await tx.pipelineStage.update({
          where: { id: stageIds[i] },
          data: { sortOrder: i },
        });
      }
    });

    this.logger.log(`Reordered pipeline stages`, {
      pipelineId,
      stageCount: stageIds.length,
    });

    // Return the pipeline with updated stage order
    return this.findOne(pipelineId);
  }
}
