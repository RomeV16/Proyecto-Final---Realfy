import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { assertNotDeleted, assertPersonsActive, assertPropertyActive } from '../../common/errors/assert-active';
import { idsMatchingText } from '../../common/search/accent-insensitive';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { ensureRole } from '../persons/person-roles.service';
import { createPersonWithRoles } from '../persons/person-create';
import { PiiService } from '../../common/pii/pii.service';
import { assertAcknowledged, findContactMatches } from '../persons/person-identity';
import {
  CreateLeadSchema,
  UpdateLeadSchema,
  MoveLeadStageSchema,
  AssignLeadSchema,
  ConvertLeadSchema,
  LoseLeadSchema,
  LeadFilterSchema,
  LeadStatus,
  PersonRole,
  UserRole,
  hasAnyUserRole,
  personName,
  primaryUserRole,
  sortUserRoles,
  normalizeSearch,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { includeDeleted, restoreData, softDeleteData } from '../../common/prisma/soft-delete';
import { AuditService } from '../../common/audit/audit.service';
import { Prisma } from '@prisma/client';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { SALES_ROLES } from '../../common/auth/role-groups';
import { lockLivePipeline } from '../pipelines/pipeline-lock';

/**
 * Standard includes for lead queries — person, pipeline, currentStage, property, assignedToUser.
 * La propiedad es una relación a-uno: llega aunque esté eliminada, con `deletedAt` para marcarla
 * (el interés es de la persona y sigue vivo).
 */
const LEAD_INCLUDES = {
  person: true,
  pipeline: true,
  currentStage: true,
  property: { select: { id: true, title: true, deletedAt: true } },
  assignedToUser: {
    select: { id: true, firstName: true, lastName: true, email: true, roles: true },
  },
} as const;

/** Estados en los que un interesado sigue en curso: los únicos desde los que se mueve, se convierte o se pierde. */
const OPEN_STATUSES = [LeadStatus.Nuevo, LeadStatus.Contactado, LeadStatus.Calificado];

/** El 409 que corresponde a un interesado que ya no está en curso. */
function closedLeadError(status: string | undefined, attempted: 'convert' | 'lose' | 'move'): ConflictException {
  if (status === LeadStatus.Convertido) {
    return new ConflictException({
      error: attempted === 'move' ? 'LEAD_NOT_OPEN' : 'LEAD_ALREADY_CONVERTED',
      message: attempted === 'lose' ? 'Cannot mark a converted lead as lost' : 'Lead has already been converted',
    });
  }
  if (status === LeadStatus.Perdido) {
    return new ConflictException({
      error: attempted === 'move' ? 'LEAD_NOT_OPEN' : 'LEAD_ALREADY_LOST',
      message: attempted === 'convert' ? 'Cannot convert a lost lead' : 'Lead has already been marked as lost',
    });
  }
  return new ConflictException({ error: 'LEAD_NOT_OPEN', message: 'The lead is no longer open' });
}

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly pii: PiiService = new PiiService(),
  ) {}

  // ─── Assignable users ─────────────────────────────────

  /**
   * Activos a quienes se puede asignar un interesado: los que tienen algún rol comercial entre los suyos. Devuelve id,
   * nombre, roles (en orden de prioridad) y el rol principal.
   */
  async listAssignableUsers() {
    const tenantId = this.tenantContext.getTenantId()!;
    const users = await this.prisma.client.user.findMany({
      where: { tenantId, isActive: true, roles: { hasSome: [...SALES_ROLES] } },
      select: { id: true, firstName: true, lastName: true, roles: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    });
    return users.map((u) => {
      const roles = sortUserRoles(u.roles);
      return { ...u, role: primaryUserRole(roles) ?? UserRole.Lectura, roles };
    });
  }

  // ─── List Leads (with filters + pagination) ───────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(LeadFilterSchema, query, 'Invalid filter parameters');

    // Lo eliminado se ve solo si se pide; la vista de eliminados, solo quien puede eliminar.
    assertDeletedFilterAllowed(filters.deleted, this.tenantContext.getUserRoles(), SALES_ROLES);
    const where: any = { ...deletedWhere(filters.deleted) };

    if (filters.pipelineId) where.pipelineId = filters.pipelineId;
    if (filters.currentStageId) where.currentStageId = { in: filters.currentStageId };
    if (filters.assignedToUserId) where.assignedToUserId = { in: filters.assignedToUserId };
    if (filters.source) where.source = { in: filters.source };
    if (filters.status) where.status = { in: filters.status };

    // Search across person firstName, lastName, and lead notes
    // (el nombre sin importar acentos ni mayúsculas; cada palabra del texto debe estar en el nombre)
    if (filters.search) {
      const words = searchWords(filters.search);
      const inNotes = await idsMatchingText(this.prisma.client, this.tenantContext.getTenantId(), 'leads', ['notes'], filters.search);
      where.OR = [
        ...(words.length > 0
          ? [{ person: { AND: words.map((word) => ({ searchText: { contains: escapeLike(normalizeSearch(word)) } })) } }]
          : []),
        { id: { in: inNotes } },
      ];
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.lead.findMany({
        where,
        include: LEAD_INCLUDES,
        orderBy: { [filters.sortBy]: filters.sortOrder },
        skip,
        take: filters.limit,
      }),
      this.prisma.client.lead.count({ where }),
    ]);

    return {
      items: filters.deleted === 'exclude' ? items : await withDeletedBy(this.prisma.client, items),
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Get Single Lead ──────────────────────────────────

  /** La ficha también existe para un interesado eliminado; `deletedAt` y `deletedBy` lo marcan. */
  async findOne(id: string) {
    const lead = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
      include: LEAD_INCLUDES,
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }

    const [marked] = await withDeletedBy(this.prisma.client, [lead]);
    return marked;
  }

  // ─── Create Lead (with person auto-creation + round-robin) ─

  async create(data: unknown) {
    const validated: any = parseOrThrow(CreateLeadSchema, data, 'Invalid lead data');

    const tenantId = this.tenantContext.getTenantId()!;

    // Resolve the person — find existing or auto-create
    let personId: string | null = null;
    if (validated.personId) {
      // Verify person exists in this tenant (también entre lo eliminado: así el error es
      // PERSON_INACTIVE y no un 404).
      const person = await this.prisma.client.person.findFirst({
        where: { id: validated.personId, ...includeDeleted() },
      });
      if (!person) {
        throw new NotFoundException({
          error: 'PERSON_NOT_FOUND',
          message: 'Person not found',
        });
      }
      personId = person.id;
    } else {
      // Persona nueva: el control de duplicados va antes y el alta, en la transacción del interesado.
      await this._assertNewPersonAllowed(tenantId, validated);
    }

    if (personId) await assertPersonsActive(this.prisma.client, [personId]);
    await assertPropertyActive(this.prisma.client, validated.propertyId);

    // Resolve assignedToUserId — use provided or round-robin
    let assignedToUserId = validated.assignedToUserId;
    if (assignedToUserId) {
      await this.assertAssignable(assignedToUserId, tenantId);
    } else {
      assignedToUserId = await this._roundRobinAssign(tenantId);
    }

    // El embudo y la etapa se resuelven con el embudo vivo tomado (FOR SHARE): una eliminación del embudo o de la
    // etapa que llega a la vez espera, o el alta la espera a ella y ve lo eliminado (ADR-0020).
    let currentStageId = validated.currentStageId;
    const lead = await this.prisma.client.$transaction(async (tx: any) => {
      // La persona, con su rol de interesado, y el interesado se guardan juntos: si el embudo ya no está, no queda una
      // persona suelta.
      personId ??= await this._createPerson(tx, tenantId, validated);
      if (!(await lockLivePipeline(tx, validated.pipelineId, tenantId))) {
        throw new NotFoundException({
          error: 'PIPELINE_NOT_FOUND',
          message: 'Pipeline not found',
        });
      }
      const pipeline = await tx.pipeline.findFirst({
        where: { id: validated.pipelineId },
        include: { stages: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!pipeline) {
        throw new NotFoundException({
          error: 'PIPELINE_NOT_FOUND',
          message: 'Pipeline not found',
        });
      }

      // Resolve currentStageId — use provided or find default stage
      if (currentStageId) {
        const stageExists = pipeline.stages.some((s: any) => s.id === currentStageId);
        if (!stageExists) {
          throw new BadRequestException({
            error: 'STAGE_NOT_IN_PIPELINE',
            message: 'The specified stage does not belong to this pipeline',
          });
        }
      } else {
        // Use first stage (lowest sortOrder) as default
        if (pipeline.stages.length === 0) {
          throw new BadRequestException({
            error: 'PIPELINE_HAS_NO_STAGES',
            message: 'Pipeline has no stages — cannot create a lead without a stage',
          });
        }
        currentStageId = pipeline.stages[0].id;
      }

      return tx.lead.create({
        data: {
          tenantId,
          personId,
          pipelineId: validated.pipelineId,
          currentStageId,
          propertyId: validated.propertyId ?? null,
          assignedToUserId: assignedToUserId ?? null,
          source: validated.source,
          notes: validated.notes ?? null,
          budget: validated.budget ?? null,
          budgetCurrency: validated.budgetCurrency ?? undefined,
        },
        include: LEAD_INCLUDES,
      });
    });

    this.logger.log(`Created lead`, {
      leadId: lead.id,
      tenantId,
      personId,
      pipelineId: validated.pipelineId,
      currentStageId,
      assignedToUserId: assignedToUserId ?? 'none',
      source: validated.source,
    });

    return lead;
  }

  // ─── Update Lead ──────────────────────────────────────

  async update(id: string, data: unknown) {
    const validated: any = parseOrThrow(UpdateLeadSchema, data, 'Invalid lead data');

    const existing = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }
    assertNotDeleted(existing, 'lead');

    if (validated.propertyId && validated.propertyId !== existing.propertyId) {
      await assertPropertyActive(this.prisma.client, validated.propertyId);
    }

    const lead = await this.prisma.client.lead.update({
      where: { id },
      data: validated,
      include: LEAD_INCLUDES,
    });

    this.logger.log(`Updated lead`, {
      leadId: id,
      tenantId: lead.tenantId,
      fieldsUpdated: Object.keys(validated),
    });

    return lead;
  }

  // ─── Move Stage ───────────────────────────────────────

  async moveStage(id: string, data: unknown) {
    const validated: any = parseOrThrow(MoveLeadStageSchema, data, 'Invalid stage data');

    const lead = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
      include: { pipeline: { include: { stages: true } } },
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }
    assertNotDeleted(lead, 'lead');

    if (lead.status === LeadStatus.Convertido || lead.status === LeadStatus.Perdido) {
      throw new ConflictException({
        error: 'LEAD_NOT_OPEN',
        message: 'A converted or lost lead can not change stage',
      });
    }

    const stageNotInPipeline = () =>
      new BadRequestException({
        error: 'STAGE_NOT_IN_PIPELINE',
        message: 'The target stage does not belong to this lead\'s pipeline',
      });

    // Validate that the new stage belongs to the same pipeline
    const stageInPipeline = lead.pipeline.stages.some(
      (s: any) => s.id === validated.newStageId,
    );

    if (!stageInPipeline) throw stageNotInPipeline();

    // Escritura condicional: si otro pedido cerró el interesado entre la lectura y ésta, no se mueve. Con el embudo
    // vivo tomado (FOR SHARE) se vuelve a mirar la etapa: una eliminación de la etapa que llega a la vez espera, o el
    // cambio la espera a ella y ya no ve la etapa (ADR-0020).
    const moved = await this.prisma.client.$transaction(async (tx: any) => {
      const live =
        (await lockLivePipeline(tx, lead.pipelineId, lead.tenantId)) &&
        (await tx.pipelineStage.findFirst({ where: { id: validated.newStageId, pipelineId: lead.pipelineId } }));
      if (!live) throw stageNotInPipeline();
      return tx.lead.updateMany({
        where: { id, status: { in: OPEN_STATUSES } },
        data: { currentStageId: validated.newStageId },
      });
    });
    if (moved.count === 0) {
      const current = await this.prisma.client.lead.findFirst({ where: { id }, select: { status: true } });
      throw closedLeadError(current?.status, 'move');
    }
    const updated = await this.prisma.client.lead.findFirst({ where: { id }, include: LEAD_INCLUDES });

    this.logger.log(`Moved lead stage`, {
      leadId: id,
      tenantId: lead.tenantId,
      fromStageId: lead.currentStageId,
      toStageId: validated.newStageId,
      pipelineId: lead.pipelineId,
    });

    return updated;
  }

  // ─── Assign Lead ──────────────────────────────────────

  async assign(id: string, data: unknown) {
    const validated: any = parseOrThrow(AssignLeadSchema, data, 'Invalid assignment data');

    const lead = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }
    assertNotDeleted(lead, 'lead');

    await this.assertAssignable(validated.assignedToUserId, lead.tenantId);

    const updated = await this.prisma.client.lead.update({
      where: { id },
      data: { assignedToUserId: validated.assignedToUserId },
      include: LEAD_INCLUDES,
    });

    this.logger.log(`Reassigned lead`, {
      leadId: id,
      tenantId: lead.tenantId,
      previousAssignee: lead.assignedToUserId,
      newAssignee: validated.assignedToUserId,
    });

    return updated;
  }

  // ─── Convert Lead ─────────────────────────────────────

  async convert(id: string, data: unknown) {
    const validated: any = parseOrThrow(ConvertLeadSchema, data, 'Invalid conversion data');

    const lead = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }
    assertNotDeleted(lead, 'lead');

    if (lead.status === LeadStatus.Convertido) {
      throw new ConflictException({
        error: 'LEAD_ALREADY_CONVERTED',
        message: 'Lead has already been converted',
      });
    }

    if (lead.status === LeadStatus.Perdido) {
      throw new ConflictException({
        error: 'LEAD_ALREADY_LOST',
        message: 'Cannot convert a lost lead',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    // Cierra el interesado con una escritura condicional y crea el rol en la misma transacción: una conversión y una
    // pérdida simultáneas no pasan las dos, y el rol no queda a medias si algo falla.
    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      const claimed = await tx.lead.updateMany({
        where: { id, status: { in: OPEN_STATUSES } },
        data: { status: LeadStatus.Convertido, convertedAt: new Date() },
      });
      if (claimed.count === 0) {
        const current = await tx.lead.findFirst({ where: { id }, select: { status: true } });
        throw closedLeadError(current?.status, 'convert');
      }
      // Rol de destino (Inquilino o Comprador) en la persona; idempotente si ya lo tiene.
      await ensureRole(tx, lead.personId, validated.targetRole);
      return tx.lead.findFirst({ where: { id }, include: LEAD_INCLUDES });
    });

    this.logger.log(`Converted lead`, {
      leadId: id,
      tenantId,
      personId: lead.personId,
      targetRole: validated.targetRole,
    });

    return updated;
  }

  // ─── Lose Lead ────────────────────────────────────────

  async lose(id: string, data: unknown) {
    const validated: any = parseOrThrow(LoseLeadSchema, data, 'Invalid lost data');

    const lead = await this.prisma.client.lead.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!lead) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }
    assertNotDeleted(lead, 'lead');

    if (lead.status === LeadStatus.Perdido) {
      throw new ConflictException({
        error: 'LEAD_ALREADY_LOST',
        message: 'Lead has already been marked as lost',
      });
    }

    if (lead.status === LeadStatus.Convertido) {
      throw new ConflictException({
        error: 'LEAD_ALREADY_CONVERTED',
        message: 'Cannot mark a converted lead as lost',
      });
    }

    const lost = await this.prisma.client.lead.updateMany({
      where: { id, status: { in: OPEN_STATUSES } },
      data: {
        status: LeadStatus.Perdido,
        lostReason: validated.lostReason,
        lostAt: new Date(),
      },
    });
    if (lost.count === 0) {
      const current = await this.prisma.client.lead.findFirst({ where: { id }, select: { status: true } });
      throw closedLeadError(current?.status, 'lose');
    }
    const updated = await this.prisma.client.lead.findFirst({ where: { id }, include: LEAD_INCLUDES });

    this.logger.log(`Lead marked as lost`, {
      leadId: id,
      tenantId: lead.tenantId,
      lostReason: validated.lostReason,
    });

    return updated;
  }

  // ─── Delete Lead (soft-delete) ────────────────────────

  async remove(id: string) {
    const existing = await this.prisma.client.lead.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'LEAD_NOT_FOUND',
        message: 'Lead not found',
      });
    }

    await this.prisma.client.lead.update({
      where: { id },
      data: softDeleteData(this.tenantContext.getUserId()),
    });

    this.logger.log(`Lead soft-deleted`, {
      leadId: id,
      tenantId: existing.tenantId,
    });

    return { deleted: true };
  }

  // ─── Restore Lead ─────────────────────────────────────

  /**
   * Restaura un interesado eliminado (ADR-0020), en una transacción. Bloquea primero a la persona (FOR SHARE) y
   * después al interesado (FOR UPDATE): es el orden de la baja de una persona, que bloquea su fila y después
   * marca a sus interesados, así que las dos no se cruzan. Una restauración de la persona simultánea termina
   * antes, y esta ve al interesado ya vivo (409 `LEAD_NOT_DELETED`); un doble clic, lo mismo. Si una unión movió al
   * interesado a otra persona entre la lectura y el bloqueo, se bloquea a la nueva y se vuelve a mirar una vez; si
   * vuelve a cambiar, 409 `LEAD_CHANGED`.
   *
   * - Con la persona eliminada: 409 `LEAD_PERSON_DELETED`; primero hay que restaurar a la persona (que trae de
   *   vuelta a los interesados que cayeron con ella).
   * - Con el embudo eliminado: 409 `LEAD_PIPELINE_DELETED` (un embudo se elimina con interesados eliminados
   *   adentro, que quedan ahí). Con la etapa eliminada, pasa a la etapa por defecto del embudo (`stageChanged`); hoy
   *   no ocurre, porque eliminar una etapa mueve antes a todos sus interesados, también los eliminados.
   *
   * Vuelve en el estado que tenía; el que se había movido a otra etapa con la baja de la suya, en esa etapa.
   */
  async restore(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const outcome = await this.prisma.client.$transaction(async (tx: any) => {
      const head = await tx.lead.findFirst({ where: { id, ...includeDeleted() }, select: { personId: true, pipelineId: true } });
      if (!head) throw new NotFoundException({ error: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      // Si una unión movió al interesado a otra persona entre la lectura y el bloqueo, se bloquea a la nueva y se
      // vuelve a mirar (una vez): la persona que se comprueba es siempre la que está bloqueada. El interesado se
      // bloquea recién después, para respetar el orden persona → interesado de la baja de una persona.
      let lockedPersonId: string = head.personId;
      let stable = false;
      for (let attempt = 0; attempt < 2 && !stable; attempt++) {
        await tx.$queryRaw(Prisma.sql`-- incluye eliminados: bloqueo por id; si la persona está eliminada lo decide la consulta siguiente.
          SELECT id FROM persons WHERE id = ${lockedPersonId} AND "tenantId" = ${tenantId} FOR SHARE`);
        const now = await tx.lead.findFirst({ where: { id, ...includeDeleted() }, select: { personId: true } });
        stable = now.personId === lockedPersonId;
        if (!stable) lockedPersonId = now.personId;
      }
      // El embudo vivo (FOR SHARE) antes que el interesado: es el orden de la eliminación de una etapa, que toma el
      // embudo y después mueve a sus interesados. El embudo de un interesado no cambia nunca.
      const pipelineLive = await lockLivePipeline(tx, head.pipelineId, tenantId);
      await tx.$queryRaw(Prisma.sql`-- incluye eliminados: bloqueo por id del interesado que se restaura.
        SELECT id FROM leads WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`);
      const lead = await tx.lead.findFirst({
        where: { id, ...includeDeleted() },
        include: { person: { select: { id: true, firstName: true, lastName: true, deletedAt: true } } },
      });
      if (!stable || lead.personId !== lockedPersonId) {
        throw new ConflictException({
          error: 'LEAD_CHANGED',
          message: 'El interesado cambió de persona mientras se restauraba: volvé a intentarlo.',
          leadId: id,
        });
      }
      if (!lead.deletedAt) {
        throw new ConflictException({ error: 'LEAD_NOT_DELETED', message: 'El interesado no está eliminado: no hay nada que restaurar.', leadId: id });
      }
      if (lead.person.deletedAt) {
        throw new ConflictException({
          error: 'LEAD_PERSON_DELETED',
          message: 'La persona del interesado está eliminada: restaurala primero.',
          personId: lead.person.id,
          person: { id: lead.person.id, name: personName(lead.person) },
        });
      }
      // Con el embudo vivo tomado (FOR SHARE): una eliminación del embudo o de una etapa no se cruza con esta lectura.
      const pipeline = pipelineLive
        ? await tx.pipeline.findFirst({ where: { id: lead.pipelineId }, include: { stages: true } })
        : null;
      if (!pipeline) {
        throw new ConflictException({ error: 'LEAD_PIPELINE_DELETED', message: 'El embudo del interesado ya no existe.', pipelineId: lead.pipelineId });
      }
      let stageId = lead.currentStageId;
      if (!pipeline.stages.some((s: { id: string }) => s.id === stageId)) {
        const fallback = pipeline.stages.find((s: { isDefault: boolean }) => s.isDefault) ?? pipeline.stages[0];
        if (!fallback) {
          throw new ConflictException({ error: 'LEAD_PIPELINE_DELETED', message: 'El embudo del interesado no tiene etapas.', pipelineId: lead.pipelineId });
        }
        stageId = fallback.id;
      }

      await tx.lead.update({
        where: { id, ...includeDeleted() },
        data: { ...restoreData({ clearVia: true }), currentStageId: stageId },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Lead',
        entityId: id,
        before: { id, deletedAt: lead.deletedAt, deletedById: lead.deletedById, deletedVia: lead.deletedVia, currentStageId: lead.currentStageId },
        after: { id, deletedAt: null, deletedById: null, deletedVia: null, currentStageId: stageId },
        metadata: { operation: 'leads.restore', personId: lead.personId },
      });
      return { leadId: id, stageChanged: stageId !== lead.currentStageId };
    });
    this.logger.log(`Lead restored`, { leadId: id, tenantId });
    return { ...outcome, lead: await this.findOne(id) };
  }

  /** El responsable existe, está activo, es de la misma inmobiliaria y alguno de sus roles gestiona interesados. */
  private async assertAssignable(userId: string, tenantId: string) {
    const assignee = await this.prisma.client.user.findFirst({
      where: { id: userId, tenantId },
      select: { id: true, isActive: true, roles: true },
    });
    if (!assignee) {
      throw new NotFoundException({
        error: 'USER_NOT_FOUND',
        message: `User ${userId} not found`,
      });
    }
    if (!assignee.isActive) {
      throw new BadRequestException({
        error: 'USER_INACTIVE',
        message: 'The user is not active and can not be assigned',
      });
    }
    if (!hasAnyUserRole(assignee.roles, SALES_ROLES)) {
      throw new BadRequestException({
        error: 'USER_CANNOT_MANAGE_LEADS',
        message: 'The user can not manage leads',
      });
    }
  }

  // ─── Private: Find or Create Person ───────────────────

  /**
   * El control de la persona de un interesado nuevo cargado a mano. Ya no se vincula en silencio a otra con el mismo
   * correo o teléfono (podía ser un familiar): si hay coincidencias, 409 `PERSON_POSSIBLE_DUPLICATE` y la pantalla elige
   * usar esa persona (manda `personId`) o confirmar que es otra (manda sus ids en `acknowledgeDuplicates`). Es el mismo
   * control que el alta de una persona.
   */
  private async _assertNewPersonAllowed(
    tenantId: string,
    data: { email?: string; phone?: string; acknowledgeDuplicates?: string[] },
  ): Promise<void> {
    assertAcknowledged(
      await findContactMatches(this.prisma.baseClient, tenantId, { email: data.email, phone: data.phone }),
      data.acknowledgeDuplicates,
    );
  }

  /** Alta de la persona del interesado (con el rol Lead) por la escritura única de personas, dentro de `tx`. */
  private async _createPerson(
    tx: any,
    tenantId: string,
    data: { firstName: string; lastName: string; email?: string; phone?: string },
  ): Promise<string> {
    const person = await createPersonWithRoles(
      tx,
      this.pii,
      tenantId,
      { firstName: data.firstName, lastName: data.lastName, email: data.email ?? null, phone: data.phone ?? null },
      { roles: [PersonRole.Lead] },
    );

    this.logger.log(`Auto-created person for lead`, {
      personId: person.id,
      tenantId,
    });

    return person.id;
  }

  // ─── Private: Round-Robin Assignment ──────────────────

  private async _roundRobinAssign(tenantId: string): Promise<string | null> {
    // Activos con Ventas entre sus roles (un Gerente que además tiene Ventas también atiende).
    const ventasUsers = await this.prisma.baseClient.user.findMany({
      where: {
        tenantId,
        roles: { has: UserRole.Ventas },
        isActive: true,
      },
      select: { id: true },
    });

    if (ventasUsers.length === 0) {
      return null; // No Ventas users — leave unassigned
    }

    // Count active leads per Ventas user
    const leadCounts = await Promise.all(
      ventasUsers.map(async (user: any) => {
        const count = await this.prisma.client.lead.count({
          where: {
            assignedToUserId: user.id,
            status: { in: [LeadStatus.Nuevo, LeadStatus.Contactado, LeadStatus.Calificado] },
          },
        });
        return { userId: user.id, count };
      }),
    );

    // Assign to least-loaded user
    leadCounts.sort((a: any, b: any) => a.count - b.count);
    const leastLoaded = leadCounts[0];

    this.logger.log(`Round-robin assigned lead`, {
      tenantId,
      assignedToUserId: leastLoaded.userId,
      activeLeadCount: leastLoaded.count,
      candidateCount: ventasUsers.length,
    });

    return leastLoaded.userId;
  }
}
