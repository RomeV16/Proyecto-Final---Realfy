import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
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
import { includeDeleted, onlyDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { lockPipeline } from './pipeline-lock';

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

function stageHasLeads(count: number) {
  return new ConflictException({
    error: 'STAGE_HAS_LEADS', params: { count },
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
    error: 'PIPELINE_HAS_LEADS', params: { count },
    message: `El embudo tiene ${interesados(count)} sin eliminar y no se puede eliminar mientras los tenga. Podés desactivarlo.`,
    count,
  });
}

/** Traduce el P2025 de un update sobre una fila que se eliminó en el medio al 404 del recurso. */
function notFoundOnP2025(notFound: () => NotFoundException) {
  return (err: unknown): never => {
    if ((err as { code?: string })?.code === 'P2025') throw notFound();
    throw err;
  };
}

function pipelineNotFound() {
  return new NotFoundException({
    error: 'PIPELINE_NOT_FOUND',
    message: 'Pipeline not found',
  });
}

function stageNotFound() {
  return new NotFoundException({
    error: 'STAGE_NOT_FOUND',
    message: 'Pipeline stage not found',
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
          error: 'PIPELINE_TYPE_EXISTS', params: { type: validated.type },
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

    // Una baja simultánea deja la fila eliminada y la extensión la saca del update (P2025): 404, como si no existiera.
    const pipeline = await this.prisma.client.pipeline
      .update({
        where: { id },
        data: validated,
        include: {
          stages: { orderBy: { sortOrder: 'asc' } },
        },
      })
      .catch(notFoundOnP2025(pipelineNotFound));

    this.logger.log(`Updated pipeline`, {
      pipelineId: pipeline.id,
      fieldsUpdated: Object.keys(validated),
    });

    return pipeline;
  }

  // ─── Delete Pipeline ─────────────────────────────────

  /**
   * Eliminación lógica de un embudo (ADR-0020). Con interesados vivos no se elimina: no se pueden pasar a otro
   * embudo (cada tipo tiene sus propias etapas), así que primero hay que eliminarlos o resolverlos. Los eliminados
   * no lo impiden: quedan en el embudo eliminado y restaurarlos responde 409 `LEAD_PIPELINE_DELETED`. Sus etapas
   * vivas caen con él (`deletedVia` = el embudo). El tipo queda libre para otro embudo (único parcial).
   *
   * Toma el embudo con `FOR UPDATE` antes de contar: un alta o un cambio de etapa que llega a la vez toma el embudo
   * vivo con `FOR SHARE` (`pipeline-lock.ts`), así que o entra antes y se cuenta, o espera y ve el embudo eliminado.
   */
  async remove(id: string) {
    const userId = this.tenantContext.getUserId();
    const tenantId = this.tenantContext.getTenantId()!;
    await this.prisma.client.$transaction(async (tx: any) => {
      await lockPipeline(tx, id, tenantId);
      const existing = await tx.pipeline.findFirst({ where: { id } });
      if (!existing) throw pipelineNotFound();

      const leadCount = await tx.lead.count({ where: { pipelineId: id } });
      if (leadCount > 0) throw pipelineHasLeads(leadCount);

      const stages = await tx.pipelineStage.findMany({ where: { pipelineId: id }, select: { id: true } });
      const removal = softDeleteData(userId);
      await tx.pipelineStage.updateMany({ where: { pipelineId: id }, data: { ...removal, deletedVia: id } });
      await tx.pipeline.update({ where: { id }, data: { deletedAt: removal.deletedAt, deletedById: removal.deletedById } });
      const deletedLeads = await tx.lead.count({ where: { pipelineId: id, ...onlyDeleted() } });

      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'Pipeline',
        entityId: id,
        before: existing,
        metadata: {
          operation: 'pipeline.remove',
          stageIds: stages.map((s: { id: string }) => s.id),
          deletedLeads,
        },
      });
    });

    this.logger.log(`Deleted pipeline`, {
      pipelineId: id,
    });

    return { deleted: true };
  }

  // ─── Add Stage ────────────────────────────────────────

  /**
   * Agrega una etapa con el embudo tomado (`FOR UPDATE`) y releído vivo: una baja del embudo a la vez espera o es
   * esperada, así que nunca queda una etapa viva en un embudo eliminado (ADR-0020).
   */
  async addStage(pipelineId: string, data: unknown) {
    const validated: any = parseOrThrow(CreatePipelineStageSchema, data, 'Invalid stage data');
    const tenantId = this.tenantContext.getTenantId()!;

    const stage = await this.prisma.client.$transaction(async (tx: any) => {
      await lockPipeline(tx, pipelineId, tenantId);
      const pipeline = await tx.pipeline.findFirst({
        where: { id: pipelineId },
        include: { stages: { orderBy: { sortOrder: 'asc' } } },
      });

      if (!pipeline) throw pipelineNotFound();

      // Shift existing stages down to make room for the new sortOrder
      const existingAtOrAfter = pipeline.stages.filter((s: any) => s.sortOrder >= validated.sortOrder);

      // Shift stages in reverse order to avoid unique constraint violations
      for (let i = existingAtOrAfter.length - 1; i >= 0; i--) {
        const current = existingAtOrAfter[i];
        await tx.pipelineStage.update({
          where: { id: current.id },
          data: { sortOrder: current.sortOrder + 1 },
        });
      }

      return tx.pipelineStage.create({
        data: {
          pipelineId,
          name: validated.name,
          sortOrder: validated.sortOrder,
          staleDays: validated.staleDays ?? null,
          isDefault: validated.isDefault ?? false,
        },
      });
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

    // Una baja simultánea de la etapa o del embudo: 404 (P2025), no 500.
    const updated = await this.prisma.client.pipelineStage
      .update({
        where: { id: stageId },
        data: validated,
      })
      .catch(notFoundOnP2025(stageNotFound));

    this.logger.log(`Updated pipeline stage`, {
      stageId,
      pipelineId,
      fieldsUpdated: Object.keys(validated),
    });

    return updated;
  }

  // ─── Remove Stage ────────────────────────────────────

  /**
   * Elimina una etapa en forma lógica (ADR-0020). Si tiene interesados (vivos o eliminados) hay que indicar a qué
   * otra etapa del mismo embudo pasan: se mueven todos, con sus interacciones y visitas, en la misma transacción
   * que marca la etapa y renumera las vivas (el orden es único solo entre ellas).
   *
   * Dentro de la transacción toma el embudo con `FOR UPDATE` y vuelve a mirar la etapa, el destino y los
   * interesados: un cambio de etapa o un alta que llega a la vez toma el embudo con `FOR SHARE`, así que o entra
   * antes y se mueve con los demás, o espera y ya no ve la etapa.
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
        await lockPipeline(tx, pipelineId, this.tenantContext.getTenantId()!);
        // Lo leído antes del bloqueo puede haber cambiado: se vuelve a mirar con el embudo tomado.
        if (!(await tx.pipelineStage.findFirst({ where: { id: stageId, pipelineId } }))) throw stageNotFound();
        if (moveLeadsTo && !(await tx.pipelineStage.findFirst({ where: { id: moveLeadsTo, pipelineId } }))) {
          throw targetStageNotFound();
        }
        if (!moveLeadsTo) {
          const now = await tx.lead.count({ where: { currentStageId: stageId, ...includeDeleted() } });
          if (now > 0) throw stageHasLeads(now);
        }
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

        await tx.pipelineStage.update({ where: { id: stageId }, data: softDeleteData(this.tenantContext.getUserId()) });

        // Renumera las vivas (la eliminada conserva su orden: el único es parcial, solo entre las vivas).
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
      // Otro pedido eliminó la etapa entre la lectura y la escritura (no debería pasar: el embudo está tomado).
      if (err?.code === 'P2025') throw stageNotFound();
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
      await lockPipeline(tx, pipelineId, this.tenantContext.getTenantId()!);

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
