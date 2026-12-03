import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MergePersonsSchema,
  type MergePersonsPlan,
  type MergePersonsPlanItem,
  type MergePersonsResult,
  todayIsoInAR,
} from '@realfy/shared';
import { PiiService } from '../../common/pii/pii.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { includeDeleted, onlyDeleted, restoreData, softDeleteData } from '../../common/prisma/soft-delete';
import { cascadePersonRemoval } from '../persons/person-removal';
import { nextIdentityMarks } from '../persons/person-identity';
import { auditJson } from '../cash/cash.errors';
import { normalizeCbu } from './normalize';
import { Prisma } from '@prisma/client';
import { cuitIndex, dniIndexes } from '../../common/pii/identity-index';
import { dniKey } from '../../common/pii/identity-keys';
import { MERGE_FILL_FIELDS, MERGE_MODELS, MERGE_RULES, type MergeRule } from './person-merge.config';
import { SOFT_DELETE_MODELS } from '../../common/prisma/soft-delete';
import { byCode } from '../../common/compare';
import { FileService } from '../../common/files/file.service';

/**
 * Las filas eliminadas de la persona unida también pasan a la conservada (un interesado
 * eliminado sigue siendo historia de quien queda): en los modelos con eliminación lógica la
 * regla mira también lo eliminado.
 */
const isSoftDeleteRule = (rule: MergeRule) => SOFT_DELETE_MODELS.has(MERGE_MODELS[rule.delegate] as never);
const withDeleted = (rule: MergeRule) => (isSoftDeleteRule(rule) ? includeDeleted() : {});

/** Lo que el plan decidió hacer con las filas de una regla. */
interface RuleOutcome {
  rule: MergeRule;
  moveIds: string[];
  discardIds: string[];
  conflicts: number;
  /** De `moveIds`, las filas ya eliminadas que pasan como historia: no cuentan en la vista previa como filas que se ven. */
  historyCount?: number;
  /**
   * Filas eliminadas de la conservada que vuelven con los datos de una fila viva repetida de una unida (que queda
   * descartada): el único es completo y la fila eliminada de la conservada ocupa la clave (un rol quitado, por ejemplo).
   */
  reviveRows?: Array<{ keepRowId: string; fromId: string }>;
  /** Perfil de proveedor eliminado de la persona conservada que se reactiva con los datos del perfil vivo de una unida. */
  revive?: { keepProfileId: string; fromId: string };
  /**
   * La conservada tiene un acceso al portal DESACTIVADO y una unida el único activo: el acceso activo pasa a la conservada
   * (su fila toma la contraseña y el estado del activo) y el de la unida queda desactivado con ella. Nada se borra.
   */
  credentialTransfer?: { keepCredentialId: string; fromId: string };
}

/** Filas completas que la unión descartó por estar repetidas: borradas, o marcadas en un modelo con eliminación lógica. */
interface DiscardedRows {
  entity: string;
  rows: unknown[];
}

const SNAPSHOT_FIELDS = ['id', 'firstName', 'lastName', 'isActive', 'deletedAt', 'cuit', 'externalRef', 'notes', ...MERGE_FILL_FIELDS];

const pick = (row: Record<string, unknown>) =>
  Object.fromEntries(SNAPSHOT_FIELDS.filter((k) => k in row).map((k) => [k, row[k]]));

/**
 * Une personas repetidas: todo lo que apunta a las personas unidas pasa a la
 * conservada y las unidas quedan eliminadas en forma lógica (ADR-0020: `deletedAt`,
 * `mergedIntoId` con la conservada, `isActive = false` por la escritura doble, sin
 * CUIT y con una nota que dice con quién se unieron). No se borra ninguna fila de
 * persona y queda la referencia (`externalRef`) de la carga original.
 *
 * Todo ocurre en una sola transacción. Si dos personas tienen una fila que no
 * se puede combinar (por ejemplo, las dos con perfil de proveedor), la unión
 * se rechaza con 409 y no cambia nada.
 */
@Injectable()
export class PersonMergeService {
  private readonly logger = new Logger(PersonMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tenantContext: TenantContextService,
    private readonly files: FileService,
    private readonly pii: PiiService = new PiiService(),
  ) {}

  /** Qué se movería y qué se descartaría, sin cambiar nada. */
  async preview(body: unknown): Promise<MergePersonsPlan> {
    const input = parseOrThrow(MergePersonsSchema, body, 'Invalid merge request');
    await this.loadPeople(this.prisma.client, input.keepId, input.mergeIds);
    const { plan } = await this.plan(this.prisma.client, input.keepId, input.mergeIds);
    return plan;
  }

  async merge(body: unknown): Promise<MergePersonsResult> {
    const input = parseOrThrow(MergePersonsSchema, body, 'Invalid merge request');
    const { keepId, mergeIds } = input;

    const result = await this.prisma.client.$transaction(async (tx: any) => {
      const { keep, merged } = await this.loadPeople(tx, keepId, mergeIds);
      const { plan, outcomes, accountDupes } = await this.plan(tx, keepId, mergeIds);

      // Las filas descartadas por duplicadas se borran: quedan completas en la auditoría.
      const discardedRows: DiscardedRows[] = [];
      await this.mergeBankAccounts(tx, keepId, mergeIds, accountDupes, discardedRows);
      // Las cuentas repetidas quedan marcadas con la unida: no pasan a la conservada con las demás.
      const accountsKept = accountDupes.map((d) => d.id);
      // Un enlace de acceso al portal que sigue abierto en una persona unida deja de servir antes de pasar las filas: la
      // conservada puede tener el suyo y solo hay uno abierto por persona y propósito.
      const openLinkWhere = { personId: { in: mergeIds }, purpose: { in: ['PortalInvitation', 'PortalPasswordReset', 'EmailVerification'] }, usedAt: null, revokedAt: null };
      const openLinks: { id: string }[] = await tx.accessLink.findMany({ where: openLinkWhere, select: { id: true } });
      await tx.accessLink.updateMany({ where: openLinkWhere, data: { revokedAt: new Date() } });
      // Lo que seguía en cola de esos enlaces se cancela también, y con él desaparece el enlace de la bandeja.
      if (openLinks.length) {
        await tx.messageOutbox.updateMany({
          where: { relatedType: 'AccessLink', relatedId: { in: openLinks.map((l) => l.id) }, status: { in: ['Pending', 'Blocked'] } },
          data: { status: 'Cancelled', statusReason: 'INVITATION_REVOKED', nextAttemptAt: null, vars: {} },
        });
      }
      // La revisión de acceso al portal abierta de una persona unida deja de aplicar (solo hay una abierta por persona).
      await tx.portalAccessReview.updateMany({
        where: { personId: { in: mergeIds }, status: { in: ['Pending', 'Kept'] } },
        data: { status: 'Resolved', decidedAt: new Date() },
      });
      for (const o of outcomes) {
        await this.apply(tx, o, keepId, mergeIds, discardedRows, o.rule.delegate === 'personBankAccount' ? accountsKept : []);
      }
      await this.repointPeriodGuarantors(tx, keepId, mergeIds);

      const fill: Record<string, unknown> = {};
      // Con el criterio del alta: un CUIT de la unida que ya es de otra persona (viva o eliminada) no se copia, porque es
      // único; un DNI se copia aunque lo tenga otra viva (no es único entre vivas) y se informa, y no se copia si solo
      // lo tiene una eliminada (se ofrece restaurarla). Las personas ya unidas con otra no cuentan.
      const fillSkipped: Array<{ field: string; conflictingPersonId: string }> = [];
      const fillShared: Array<{ field: string; sharedWithPersonId: string }> = [];
      for (const field of MERGE_FILL_FIELDS) {
        if (keep[field] != null && keep[field] !== '') continue;
        const donor = merged.find((m: any) => m[field] != null && m[field] !== '');
        if (!donor) continue;
        if (field === 'cuit' || field === 'dni') {
          const owner = await this.documentOwner(tx, keep.tenantId, field, donor[field], [keepId, ...mergeIds]);
          if (owner && (field === 'cuit' || owner.deleted)) {
            fillSkipped.push({ field, conflictingPersonId: owner.id });
            continue;
          }
          if (owner) fillShared.push({ field, sharedWithPersonId: owner.id });
        }
        fill[field] = donor[field];
      }

      // El CUIT y el DNI son únicos por inmobiliaria (índices ciegos): se liberan en la unida antes de pasarlos a la
      // conservada (los originales quedan en el `before` de la auditoría).
      const note = `Unida con ${keep.lastName}, ${keep.firstName} (${keepId}) el ${todayIsoInAR()}`;
      const removal = softDeleteData(this.tenantContext.getUserId());
      for (const m of merged) {
        // Sin CUIT y sin DNI: los dos documentos quedan libres para la persona que se conserva (la que reemplaza a la
        // unida), en claro, cifrados y en sus índices; los originales siguen en el `before` de la auditoría. El
        // `FOR NO KEY UPDATE` de `lockedIdentity` espera a una edición que esté escribiendo esa ficha.
        const current = await this.pii.lockedIdentity(tx, m.id, m);
        const identity = await this.pii.identityData(tx, m.tenantId, m.id, { cuit: null, dni: null, personType: current?.personType });
        await tx.person.update({
          where: { id: m.id },
          data: {
            ...removal,
            ...identity,
            mergedIntoId: keepId,
            isActive: false,
            notes: [m.notes, note].filter(Boolean).join('\n'),
          },
        });
        // Lo que no se llevó la conservada (el perfil vivo cuando reactiva el suyo, la credencial del portal) cae con
        // la unida, igual que en la baja de una persona.
        await cascadePersonRemoval(tx, m.id, removal, this.audit);
      }
      let after = keep;
      // Las marcas y los índices no salen en las lecturas del modelo: se leen aparte, con la fila bloqueada.
      type Marks = { identityConflict: boolean; dniShared: boolean; cuitBidx: string | null; dniBidx: string | null };
      const readMarks = async (): Promise<Marks> =>
        (await tx.$queryRaw<Marks[]>`
          -- incluye eliminados: se lee por id la ficha que se conserva, esté o no eliminada.
          SELECT "identityConflict", "dniShared", "cuitBidx", "dniBidx" FROM persons WHERE id = ${keepId} FOR UPDATE`)[0] ??
        { identityConflict: false, dniShared: false, cuitBidx: null, dniBidx: null };
      const marksBefore = await readMarks();
      const sharedDni = fillShared.some((f) => f.field === 'dni');
      if (Object.keys(fill).length) {
        const current = await this.pii.lockedIdentity(tx, keepId, keep, fill);
        // Un DNI que otra persona viva ya tiene se copia (se informa en `fillShared`) y la ficha queda como conflicto de
        // identidad: fuera de los únicos, para resolverla en Calidad de datos.
        after = await tx.person.update({
          where: { id: keepId },
          data: { ...(await this.pii.withIdentity(tx, keep.tenantId, keepId, current, fill)), ...(sharedDni ? { identityConflict: true } : {}) },
        });
      }
      // Con las unidas ya sin documento, la conservada vuelve a evaluar sus marcas bajo el mismo bloqueo: sale de
      // `identityConflict` si nadie más tiene su CUIT ni su DNI, y lo conserva si todavía lo comparte con otra persona.
      if (!sharedDni && (marksBefore.identityConflict || marksBefore.dniShared)) {
        const marksAfter = await readMarks();
        const marks = await nextIdentityMarks(tx, {
          tenantId: keep.tenantId,
          personId: keepId,
          current: marksBefore,
          previous: marksBefore,
          next: marksAfter,
          sharedByChange: false,
        });
        const { identityConflict } = marks;
        if (identityConflict !== marksBefore.identityConflict || marks.dniShared !== marksBefore.dniShared) {
          await tx.$executeRaw`
            -- incluye eliminados: se escribe por id la ficha que se conserva, esté o no eliminada.
            UPDATE persons SET "identityConflict" = ${identityConflict}, "dniShared" = ${marks.dniShared} WHERE id = ${keepId}`;
        }
      }

      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Person',
        entityId: keepId,
        before: pick(keep),
        after: pick(after),
        metadata: {
          operation: 'persons.merge',
          mergedIds: mergeIds,
          items: plan.items,
          discarded: plan.discarded,
          discardedRows: auditJson(discardedRows),
          fillSkipped,
          fillShared,
        },
      });
      for (const m of merged) {
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'Person',
          entityId: m.id,
          before: pick(m),
          after: { isActive: false, cuit: null, dni: null, mergedInto: keepId, mergedIntoId: keepId, deletedAt: removal.deletedAt },
          metadata: { operation: 'persons.merge' },
        });
      }
      return { ...plan, merged: merged.length, fillSkipped, fillShared };
    });

    this.logger.log(`Persons merged: keep=${keepId} merged=${mergeIds.join(',')}`);
    return result;
  }

  /**
   * Otra persona de la inmobiliaria con el mismo CUIT o DNI (por su índice ciego; un DNI de relleno no cuenta), fuera de las
   * que se unen y de las ya unidas con otra (`mergedIntoId`: no son otra persona). Prefiere una viva; `deleted` dice si la
   * única que lo tiene está eliminada.
   */
  private async documentOwner(
    tx: any,
    tenantId: string,
    field: 'cuit' | 'dni',
    value: unknown,
    exceptIds: string[],
  ): Promise<{ id: string; deleted: boolean } | null> {
    if (field === 'cuit') {
      const index = await cuitIndex(tx, tenantId, String(value));
      if (!index) return null;
      const rows: Array<{ id: string; deleted: boolean }> = await tx.$queryRaw(Prisma.sql`
        -- incluye eliminados: el documento de una persona eliminada tampoco se repite en la conservada.
        SELECT id, ("deletedAt" IS NOT NULL) AS deleted FROM persons
        WHERE "tenantId" = ${tenantId}
          AND id NOT IN (${Prisma.join(exceptIds)})
          AND "mergedIntoId" IS NULL
          AND "cuitBidx" = ${index}
        ORDER BY ("deletedAt" IS NOT NULL), "identityConflict", id
        LIMIT 1`);
      return rows[0] ?? null;
    }
    const key = dniKey(String(value));
    if (!key) return null;
    const [index] = await dniIndexes(tx, tenantId, [key]);
    const rows: Array<{ id: string; deleted: boolean }> = await tx.$queryRaw(Prisma.sql`
      -- incluye eliminados: el documento de una persona eliminada tampoco se repite en la conservada.
      SELECT id, ("deletedAt" IS NOT NULL) AS deleted FROM persons
      WHERE "tenantId" = ${tenantId}
        AND id NOT IN (${Prisma.join(exceptIds)})
        AND "mergedIntoId" IS NULL
        AND ("dniBidx" = ${index} OR "cuilDniBidx" = ${index})
      ORDER BY ("deletedAt" IS NOT NULL), "identityConflict", id
      LIMIT 1`);
    return rows[0] ?? null;
  }

  private async loadPeople(client: any, keepId: string, mergeIds: string[]) {
    // También entre lo eliminado: una persona eliminada da el error claro y no un 404.
    const people = await client.person.findMany({ where: { id: { in: [keepId, ...mergeIds] }, ...includeDeleted() } });
    const byId = new Map<string, any>(people.map((p: any) => [p.id, p]));
    if (people.length !== mergeIds.length + 1) {
      throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    }
    const inactive = people.filter((p: any) => p.deletedAt != null);
    if (inactive.length) {
      throw new ConflictException({
        error: 'MERGE_CONFLICT',
        message: 'Inactive persons cannot be merged',
        conflicts: inactive.map(() => ({ entity: 'Person', field: 'deletedAt', count: 1 })),
      });
    }
    return { keep: byId.get(keepId), merged: mergeIds.map((id) => byId.get(id)) };
  }

  /** Decide qué hace cada regla con las filas de las personas unidas. Rechaza lo que no se puede combinar. */
  private async plan(client: any, keepId: string, mergeIds: string[]) {
    const outcomes: RuleOutcome[] = [];
    for (const rule of MERGE_RULES) outcomes.push(await this.planRule(client, rule, keepId, mergeIds));

    const conflicts: MergePersonsPlanItem[] = outcomes
      .filter((o) => o.conflicts > 0)
      .map((o) => ({ entity: o.rule.delegate, field: o.rule.field, count: o.conflicts }));

    // Un poder entre las personas que se unen quedaría de una persona hacia sí misma.
    const both = { in: [keepId, ...mergeIds] };
    const selfPowers = await client.powerOfAttorney.count({ where: { principalId: both, agentId: both } });
    if (selfPowers > 0) conflicts.push({ entity: 'powerOfAttorney', field: 'principalId', count: selfPowers });

    // Las dos personas tienen acceso al portal de inquilinos: su propio código y qué hacer (una persona tiene un solo acceso).
    if (conflicts.length && conflicts.every((c) => c.entity === 'portalCredential')) {
      throw new ConflictException({
        error: 'MERGE_PORTAL_CREDENTIALS',
        message:
          'Las dos personas tienen acceso activo al portal de inquilinos y una persona tiene uno solo: desactivá el acceso al portal de la que no se conserva (en su ficha, «Desactivar acceso») y volvé a unir.',
        conflicts,
      });
    }
    if (conflicts.length) {
      throw new ConflictException({
        error: 'MERGE_CONFLICT',
        message: 'The persons have records that cannot be combined',
        conflicts,
      });
    }

    const accountDupes = await this.duplicateAccounts(client, keepId, mergeIds);
    const accountDiscards = accountDupes.map((d) => d.id);
    const items: MergePersonsPlanItem[] = [];
    const discarded: MergePersonsPlanItem[] = [];
    for (const o of outcomes) {
      const moved = o.moveIds.length - (o.historyCount ?? 0) + (o.revive ? 1 : 0) + (o.credentialTransfer ? 1 : 0);
      const dropped = o.discardIds.length;
      if (moved) items.push({ entity: o.rule.delegate, field: o.rule.field, count: moved });
      if (dropped) discarded.push({ entity: o.rule.delegate, field: o.rule.field, count: dropped });
    }
    const guarantorPeriods = await client.contractPeriod.count({ where: { guarantorPersonIds: { hasSome: mergeIds } } });
    if (guarantorPeriods) items.push({ entity: 'contractPeriod', field: 'guarantorPersonIds', count: guarantorPeriods });
    if (accountDiscards.length) {
      const idx = items.findIndex((i) => i.entity === 'personBankAccount');
      if (idx >= 0) {
        items[idx].count -= accountDiscards.length;
        if (items[idx].count === 0) items.splice(idx, 1);
      }
      discarded.push({ entity: 'personBankAccount', field: 'cbu', count: accountDiscards.length });
    }
    return { plan: { keepId, mergeIds, items, discarded } satisfies MergePersonsPlan, outcomes, accountDupes };
  }

  private async planRule(client: any, rule: MergeRule, keepId: string, mergeIds: string[]): Promise<RuleOutcome> {
    if (rule.delegate === 'providerProfile') return this.planProviderProfile(client, rule, keepId, mergeIds);
    if (rule.delegate === 'portalCredential') return this.planPortalCredential(client, rule, keepId, mergeIds);
    const delegate = client[rule.delegate];
    if (rule.kind === 'repoint') {
      const soft = isSoftDeleteRule(rule);
      const rows = await delegate.findMany({
        where: { [rule.field]: { in: mergeIds }, ...withDeleted(rule) },
        select: soft ? { id: true, deletedAt: true } : { id: true },
      });
      return {
        rule,
        moveIds: rows.map((r: any) => r.id),
        discardIds: [],
        conflicts: 0,
        historyCount: soft ? rows.filter((r: any) => r.deletedAt).length : 0,
      };
    }

    const select = Object.fromEntries([['id', true], [rule.field, true], ...rule.scope.map((s) => [s, true])]);
    if (rule.kind === 'dedupe' && isSoftDeleteRule(rule)) return this.planSoftDedupe(client, rule, keepId, mergeIds, select);
    const rows: any[] = await delegate.findMany({ where: { [rule.field]: { in: [keepId, ...mergeIds] } }, select });
    const keyOf = (r: any) => rule.scope.map((s) => String(r[s])).join('|');
    const seen = new Set(rows.filter((r) => r[rule.field] === keepId).map(keyOf));

    const outcome: RuleOutcome = { rule, moveIds: [], discardIds: [], conflicts: 0 };
    for (const mergeId of mergeIds) {
      for (const r of rows.filter((x) => x[rule.field] === mergeId)) {
        const key = keyOf(r);
        if (!seen.has(key)) {
          seen.add(key);
          outcome.moveIds.push(r.id);
        } else if (rule.kind === 'dedupe') {
          outcome.discardIds.push(r.id);
        } else {
          outcome.conflicts++;
        }
      }
    }
    return outcome;
  }

  /**
   * Repetidos en un modelo con eliminación lógica y único completo (los roles: uno por persona y rol). Las filas
   * eliminadas siguen ocupando la clave, así que el plan las mira también:
   * - una fila viva de una unida pasa a la conservada si esta no tiene la clave; si la tiene viva, se descarta
   *   (queda marcada con la unida); si la tiene eliminada, la de la conservada vuelve con sus datos y la de la unida
   *   se descarta (`reviveRows`);
   * - una fila eliminada de una unida pasa a la conservada como historia solo si la clave está libre; si no, queda
   *   con la unida, que también queda eliminada.
   * Las vivas se reparten primero: una eliminada nunca le gana la clave a una viva.
   */
  private async planSoftDedupe(
    client: any,
    rule: MergeRule & { kind: 'dedupe' },
    keepId: string,
    mergeIds: string[],
    select: Record<string, boolean>,
  ): Promise<RuleOutcome> {
    const rows: any[] = await client[rule.delegate].findMany({
      where: { [rule.field]: { in: [keepId, ...mergeIds] }, ...includeDeleted() },
      select: { ...select, deletedAt: true },
      orderBy: { id: 'asc' },
    });
    const keyOf = (r: any) => rule.scope.map((s) => String(r[s])).join('|');
    const slot = new Map<string, { state: 'live' | 'deleted'; keepRowId?: string }>();
    for (const r of rows.filter((x) => x[rule.field] === keepId)) {
      slot.set(keyOf(r), r.deletedAt ? { state: 'deleted', keepRowId: r.id } : { state: 'live' });
    }
    const outcome: RuleOutcome = { rule, moveIds: [], discardIds: [], conflicts: 0, reviveRows: [] };
    const others = mergeIds.flatMap((mergeId) => rows.filter((x) => x[rule.field] === mergeId));
    for (const r of [...others.filter((x) => !x.deletedAt), ...others.filter((x) => x.deletedAt)]) {
      const key = keyOf(r);
      const current = slot.get(key);
      if (r.deletedAt) {
        if (!current) {
          outcome.moveIds.push(r.id);
          slot.set(key, { state: 'deleted' });
        }
        continue;
      }
      if (!current) {
        outcome.moveIds.push(r.id);
        slot.set(key, { state: 'live' });
      } else if (current.state === 'live') {
        outcome.discardIds.push(r.id);
      } else if (current.keepRowId) {
        outcome.reviveRows!.push({ keepRowId: current.keepRowId, fromId: r.id });
        outcome.discardIds.push(r.id);
        slot.set(key, { state: 'live' });
      } else {
        // La clave la tomó una fila eliminada movida desde otra unida: no pasa, porque las vivas van primero.
        outcome.discardIds.push(r.id);
      }
    }
    return outcome;
  }

  /**
   * El perfil de proveedor es uno por persona y puede estar eliminado (la persona dejó de ser proveedor y sigue con otros
   * roles). Los eliminados no cuentan como choque: el perfil vivo de una unida pasa a la conservada si esta no tiene
   * perfil, y si tiene uno eliminado lo reactiva con los datos del vivo (la restricción única no deja tener dos). Solo
   * dos perfiles vivos son un choque.
   */
  /**
   * El acceso al portal es uno por persona. Uno desactivado de una persona unida no choca: queda con ella (que queda eliminada),
   * nada se borra. Si la conservada no tiene acceso, pasa el activo de la unida (o, sin activos, el primero); si tiene uno
   * desactivado, el único activo de las unidas pasa a ella (`credentialTransfer`). Solo dos accesos ACTIVOS son un choque: se
   * desactiva uno antes de unir.
   */
  private async planPortalCredential(client: any, rule: MergeRule, keepId: string, mergeIds: string[]): Promise<RuleOutcome> {
    const rows: { id: string; personId: string; isActive: boolean }[] = await client.portalCredential.findMany({
      where: { personId: { in: [keepId, ...mergeIds] } },
      select: { id: true, personId: true, isActive: true },
      orderBy: { id: 'asc' },
    });
    const outcome: RuleOutcome = { rule, moveIds: [], discardIds: [], conflicts: 0 };
    const others = rows.filter((r) => r.personId !== keepId);
    const active = others.filter((r) => r.isActive);
    const keepRow = rows.find((r) => r.personId === keepId);
    if (keepRow?.isActive) {
      outcome.conflicts = active.length;
      return outcome;
    }
    if (keepRow) {
      const [from, ...rest] = active;
      outcome.conflicts = rest.length;
      if (from) outcome.credentialTransfer = { keepCredentialId: keepRow.id, fromId: from.id };
      return outcome;
    }
    const [first, ...rest] = active.length > 0 ? active : others.slice(0, 1);
    outcome.conflicts = active.length > 0 ? rest.length : 0;
    if (first) outcome.moveIds.push(first.id);
    return outcome;
  }

  private async planProviderProfile(client: any, rule: MergeRule, keepId: string, mergeIds: string[]): Promise<RuleOutcome> {
    const rows: { id: string; personId: string; deletedAt: Date | null }[] = await client.providerProfile.findMany({
      where: { personId: { in: [keepId, ...mergeIds] }, ...includeDeleted() },
      select: { id: true, personId: true, deletedAt: true },
    });
    const keepRow = rows.find((r) => r.personId === keepId);
    const live = rows.filter((r) => r.personId !== keepId && !r.deletedAt);
    const outcome: RuleOutcome = { rule, moveIds: [], discardIds: [], conflicts: 0 };
    if (keepRow && !keepRow.deletedAt) {
      outcome.conflicts = live.length;
      return outcome;
    }
    const [first, ...rest] = live;
    outcome.conflicts = rest.length;
    if (first) {
      if (keepRow) outcome.revive = { keepProfileId: keepRow.id, fromId: first.id };
      else outcome.moveIds.push(first.id);
    }
    return outcome;
  }

  private async apply(
    tx: any,
    o: RuleOutcome,
    keepId: string,
    mergeIds: string[],
    discardedRows: DiscardedRows[],
    keptWithMerged: string[] = [],
  ) {
    const { rule } = o;
    if (rule.kind === 'repoint') {
      // Los archivos de los documentos van atados a su dueño (ADR-0024): con la fila pasa también su clave, vuelta a
      // envolver para la conservada y en esta misma transacción. Sin esto el documento quedaría ilegible.
      const movedFiles =
        rule.delegate === 'personDocument'
          ? await tx.personDocument.findMany({ where: { personId: { in: mergeIds }, fileId: { not: null } }, select: { fileId: true } })
          : [];
      for (const { fileId } of movedFiles) await this.files.reassignOwner(tx, fileId, keepId);
      await tx[rule.delegate].updateMany({
        where: {
          [rule.field]: { in: mergeIds },
          ...(keptWithMerged.length ? { id: { notIn: keptWithMerged } } : {}),
          ...withDeleted(rule),
        },
        data: { [rule.field]: keepId },
      });
      return;
    }
    if (o.credentialTransfer) {
      const from = await tx.portalCredential.findFirst({ where: { id: o.credentialTransfer.fromId } });
      const kept = await tx.portalCredential.findFirst({ where: { id: o.credentialTransfer.keepCredentialId } });
      // El estado anterior del acceso de la conservada queda en la auditoría (sin la contraseña).
      discardedRows.push({ entity: 'portalCredential', rows: [{ ...kept, passwordHash: undefined }] });
      // El correo de acceso (y su verificación) viaja con la contraseña: primero se libera en la unida (es único en toda la base) y después lo
      // toma la conservada, que deja el suyo. Así la persona entra con el correo de siempre.
      await tx.portalCredential.update({ where: { id: from.id }, data: { isActive: false, loginEmail: null } });
      await tx.portalCredential.update({
        where: { id: o.credentialTransfer.keepCredentialId },
        data: {
          passwordHash: from.passwordHash,
          isActive: true,
          lastLoginAt: from.lastLoginAt ?? null,
          loginEmail: from.loginEmail,
          // La prueba del correo viaja con el correo: una dirección que nadie probó no queda verificada por pasar a otra credencial.
          emailVerificationPending: from.emailVerificationPending,
          emailVerifiedAt: from.emailVerifiedAt ?? null,
        },
      });
    }
    if (o.revive) {
      const from = await tx.providerProfile.findFirst({ where: { id: o.revive.fromId } });
      await tx.providerProfile.update({
        where: { id: o.revive.keepProfileId, ...includeDeleted() },
        data: {
          rubros: from.rubros,
          coverageZones: from.coverageZones,
          notes: from.notes,
          isActive: from.isActive,
          ...restoreData(),
        },
      });
    }
    for (const r of o.reviveRows ?? []) {
      // La fila eliminada de la conservada vuelve con los datos de la viva repetida, que se descarta abajo.
      const { id: _id, [rule.field]: _owner, deletedAt: _d, deletedById: _b, ...data } = await tx[rule.delegate].findFirst({
        where: { id: r.fromId },
      });
      await tx[rule.delegate].update({ where: { id: r.keepRowId, ...includeDeleted() }, data: { ...data, ...restoreData() } });
    }
    if (o.discardIds.length) {
      const where = { id: { in: o.discardIds } };
      discardedRows.push({ entity: rule.delegate, rows: await tx[rule.delegate].findMany({ where }) });
      if (isSoftDeleteRule(rule)) {
        // Eliminación lógica (ADR-0020): la repetida queda marcada con la unida, que también queda eliminada.
        await tx[rule.delegate].updateMany({ where, data: softDeleteData(this.tenantContext.getUserId()) });
      } else {
        await tx[rule.delegate].deleteMany({ where });
      }
    }
    if (o.moveIds.length) {
      // También las eliminadas que el plan movió (historia de la unida que pasa a la conservada).
      await tx[rule.delegate].updateMany({ where: { id: { in: o.moveIds }, ...withDeleted(rule) }, data: { [rule.field]: keepId } });
    }
  }

  /**
   * Los garantes que reafirmaron un período de renovación se guardan como lista de ids, no como
   * relación: se reemplaza cada unida por la conservada, sin repetirla.
   */
  private async repointPeriodGuarantors(tx: any, keepId: string, mergeIds: string[]) {
    const periods: { id: string; guarantorPersonIds: string[] }[] = await tx.contractPeriod.findMany({
      where: { guarantorPersonIds: { hasSome: mergeIds } },
      select: { id: true, guarantorPersonIds: true },
    });
    const merged = new Set(mergeIds);
    for (const p of periods) {
      const next = [...new Set(p.guarantorPersonIds.map((id) => (merged.has(id) ? keepId : id)))];
      await tx.contractPeriod.update({ where: { id: p.id }, data: { guarantorPersonIds: next } });
    }
  }

  /** Cuentas de las personas unidas con el mismo CBU que una de la conservada (o entre sí). */
  private async duplicateAccounts(client: any, keepId: string, mergeIds: string[]) {
    const accounts: any[] = await client.personBankAccount.findMany({
      where: { personId: { in: [keepId, ...mergeIds] } },
      orderBy: { createdAt: 'asc' },
    });
    const kept = new Map<string, string>();
    const dupes: { id: string; keepAccountId: string }[] = [];
    const ordered = [...accounts.filter((a) => a.personId === keepId), ...accounts.filter((a) => a.personId !== keepId)];
    for (const a of ordered) {
      const cbu = normalizeCbu(a.cbu);
      if (!cbu) continue;
      const key = `${a.currency}|${cbu}`;
      const first = kept.get(key);
      if (first && a.personId !== keepId) dupes.push({ id: a.id, keepAccountId: first });
      else if (!first) kept.set(key, a.id);
    }
    return dupes;
  }

  /**
   * Las cuentas repetidas se descartan y los locadores que cobraban en ellas
   * pasan a la cuenta que queda; en el resto, la cuenta predeterminada de la
   * conservada sigue siéndolo.
   */
  private async mergeBankAccounts(
    tx: any,
    keepId: string,
    mergeIds: string[],
    dupes: { id: string; keepAccountId: string }[],
    discardedRows: DiscardedRows[],
  ) {
    if (dupes.length) {
      // Cerrojo entre la unión y quitar una cuenta: las repetidas y las que quedan se toman en el mismo orden que al
      // quitar; si una que queda se quitó antes, la unión no repunta locadores a una cuenta quitada.
      const ids = [...new Set(dupes.flatMap((d) => [d.id, d.keepAccountId]))].sort(byCode);
      const locked: { id: string }[] = await tx.$queryRaw(
        Prisma.sql`SELECT id FROM person_bank_accounts WHERE id IN (${Prisma.join(ids)}) AND "tenantId" = ${this.tenantContext.getTenantId()} AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`,
      );
      if (locked.length !== ids.length) {
        throw new ConflictException({
          error: 'BANK_ACCOUNT_DELETED',
          message: 'A bank account of the merge was deleted meanwhile; preview the merge again',
        });
      }
    }
    for (const d of dupes) {
      await tx.contractLessor.updateMany({ where: { bankAccountId: d.id }, data: { bankAccountId: d.keepAccountId } });
    }
    if (dupes.length) {
      const where = { id: { in: dupes.map((d) => d.id) } };
      const rows: any[] = await tx.personBankAccount.findMany({ where });
      discardedRows.push({
        entity: 'personBankAccount',
        rows: rows.map((r) => ({ ...r, mergedIntoAccountId: dupes.find((d) => d.id === r.id)?.keepAccountId })),
      });
      // Eliminación lógica (ADR-0020): la cuenta repetida queda marcada con la unida; sus locadores ya cobran en la que queda.
      await tx.personBankAccount.updateMany({
        where,
        data: { ...softDeleteData(this.tenantContext.getUserId()), isDefault: false },
      });
    }
    // Una cuenta quitada no es predeterminada: las quitadas que pasan a la conservada como historia dejan de serlo.
    await tx.personBankAccount.updateMany({
      where: { personId: { in: [keepId, ...mergeIds] }, isDefault: true, ...onlyDeleted() },
      data: { isDefault: false },
    });

    const keepDefaults: any[] = await tx.personBankAccount.findMany({
      where: { personId: keepId, isDefault: true },
      select: { currency: true },
    });
    for (const { currency } of keepDefaults) {
      await tx.personBankAccount.updateMany({
        where: { personId: { in: mergeIds }, currency, isDefault: true },
        data: { isDefault: false },
      });
    }
  }
}
