import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { personName, type PortalAccessReviewView, type PortalKind } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { findStaff } from '../../common/auth/find-staff';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { PrismaService } from '../../common/prisma/prisma.service';

const OPEN = ['Pending', 'Kept'] as const;

export interface PortalAccessReviewRun {
  created: number;
  resolved: number;
  notified: number;
}

/** Qué tuvo y qué tiene vivo una persona: de eso sale si su acceso al portal quedó sin nada que ver. */
interface Standing {
  everTenant: boolean;
  liveTenant: boolean;
  everOwner: boolean;
  liveOwner: boolean;
}

const notFound = () =>
  new NotFoundException({ error: 'PORTAL_REVIEW_NOT_FOUND', message: 'There is no pending portal access review with that id' });

/**
 * Revisión del acceso al portal de quien ya no tiene nada vivo: un inquilino sin contrato vivo (todos terminaron o se
 * rescindieron) o un titular sin propiedad, que sigue con el acceso activo. No corta nada: avisa al equipo (Admin y
 * Gerente) y la inmobiliaria decide, «Mantener acceso» (la decisión se recuerda) o «Quitar acceso» (con bitácora). Una
 * persona que es inquilino y titular solo aparece cuando no le queda nada vivo en ninguno de los dos portales.
 */
@Injectable()
export class PortalAccessReviewService {
  private readonly logger = new Logger(PortalAccessReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Revisa la inmobiliaria del contexto (la corrida diaria fija el contexto de cada una): abre la revisión de quien quedó
   * sin nada vivo y todavía no tiene una, y cierra las que dejaron de aplicar (volvió a tener contrato o propiedad, o su
   * acceso ya no está activo), de modo que una pérdida futura vuelve a avisar. Una revisión mantenida no se repite.
   */
  async detectForTenant(tenantId: string, today: Date = new Date()): Promise<PortalAccessReviewRun> {
    const db = this.prisma.client;
    const credentials: { personId: string }[] = await db.portalCredential.findMany({
      where: { isActive: true, loginEmail: { not: null }, person: { deletedAt: null } },
      select: { personId: true },
    });
    const ids = credentials.map((c) => c.personId);
    const standing = await this.standingOf(ids, today);
    const dead = new Map<string, PortalKind[]>();
    for (const [personId, s] of standing) {
      const kinds: PortalKind[] = [];
      if (s.everTenant) kinds.push('inquilino');
      if (s.everOwner) kinds.push('titular');
      if (kinds.length > 0 && !s.liveTenant && !s.liveOwner) dead.set(personId, kinds);
    }

    const open: { id: string; personId: string; status: string }[] = await db.portalAccessReview.findMany({
      where: { status: { in: [...OPEN] } },
      select: { id: true, personId: true, status: true },
    });
    const openByPerson = new Map(open.map((r) => [r.personId, r]));

    let created = 0;
    let resolved = 0;
    let notified = 0;
    const now = new Date();
    for (const r of open) {
      if (dead.has(r.personId)) continue;
      await db.portalAccessReview.updateMany({ where: { id: r.id, status: { in: [...OPEN] } }, data: { status: 'Resolved', decidedAt: now } });
      await db.notification.updateMany({
        where: { type: 'PortalAccessReview', entityType: 'Person', entityId: r.personId, isRead: false },
        data: { isRead: true },
      });
      resolved++;
    }

    for (const [personId, kinds] of dead) {
      if (openByPerson.has(personId)) continue;
      try {
        // La revisión y los avisos se escriben juntos: si el proceso se cae a mitad, no queda una revisión abierta sin avisar.
        const sent = await db.$transaction(async (tx: any) => {
          const review = await tx.portalAccessReview.create({ data: { tenantId, personId, kinds } });
          return this.notifyStaff(tx, tenantId, review.id, personId, kinds);
        });
        created++;
        notified += sent;
      } catch (err) {
        // Otra corrida (o el reintento) abrió la misma revisión: el índice único parcial deja pasar una sola.
        if ((err as { code?: string }).code !== 'P2002') throw err;
      }
    }
    return { created, resolved, notified };
  }

  private async notifyStaff(tx: any, tenantId: string, reviewId: string, personId: string, kinds: PortalKind[]): Promise<number> {
    const person = await tx.person.findFirst({ where: { id: personId }, select: { firstName: true, lastName: true } });
    const name = personName(person) || 'Una persona';
    const what = kinds.includes('inquilino') && kinds.includes('titular')
      ? 'ya no tiene contratos vivos ni propiedades'
      : kinds.includes('titular')
        ? 'ya no tiene propiedades'
        : 'ya no tiene contratos vivos';
    const users = await findStaff(this.prisma, tenantId, MANAGEMENT_ROLES, { id: true });
    let sent = 0;
    for (const user of users) {
      // La revisión abierta ya es la deduplicación (una por persona): no se usa el corte de 24 horas de los demás avisos.
      await tx.notification.create({
        data: {
          tenantId,
          userId: user.id,
          type: 'PortalAccessReview',
          title: 'Acceso al portal sin contrato vivo',
          message: `${name} ${what} y sigue con acceso al portal. Decida si mantiene o quita el acceso desde la ficha de la persona.`,
          entityType: 'Person',
          entityId: personId,
        },
      });
      sent++;
    }
    this.logger.log(`Portal access review opened: reviewId=${reviewId} personId=${personId} notified=${sent}`);
    return sent;
  }

  /** Lo que tuvo y lo que tiene vivo cada persona, en pocas consultas (no una por persona). */
  private async standingOf(personIds: string[], today: Date): Promise<Map<string, Standing>> {
    const result = new Map<string, Standing>(
      personIds.map((id) => [id, { everTenant: false, liveTenant: false, everOwner: false, liveOwner: false }]),
    );
    if (personIds.length === 0) return result;
    const db = this.prisma.client;
    const [tenancies, ownerships, lessors] = await Promise.all([
      db.contractPerson.findMany({
        where: { personId: { in: personIds }, role: 'Inquilino', contract: { status: { not: 'Borrador' } } },
        select: { personId: true, contract: { select: { status: true } } },
      }),
      db.propertyOwnership.findMany({
        where: { personId: { in: personIds }, property: { deletedAt: null } },
        select: { personId: true, until: true },
      }),
      db.contractLessor.findMany({
        where: { personId: { in: personIds }, contract: { status: { not: 'Borrador' } } },
        select: { personId: true, validFrom: true, validTo: true, contract: { select: { status: true } } },
      }),
    ]);
    for (const t of tenancies as { personId: string; contract: { status: string } }[]) {
      const s = result.get(t.personId)!;
      s.everTenant = true;
      if (t.contract.status === 'Activo') s.liveTenant = true;
    }
    for (const o of ownerships as { personId: string; until: Date | null }[]) {
      const s = result.get(o.personId)!;
      s.everOwner = true;
      if (!o.until || o.until.getTime() > today.getTime()) s.liveOwner = true;
    }
    for (const l of lessors as { personId: string; validFrom: Date; validTo: Date | null; contract: { status: string } }[]) {
      const s = result.get(l.personId)!;
      s.everOwner = true;
      const inForce = l.validFrom.getTime() <= today.getTime() && (!l.validTo || l.validTo.getTime() > today.getTime());
      if (inForce && l.contract.status === 'Activo') s.liveOwner = true;
    }
    return result;
  }

  private view(row: any, name: string): PortalAccessReviewView {
    return {
      id: row.id,
      personId: row.personId,
      personName: name,
      kinds: row.kinds as PortalKind[],
      status: row.status,
      detectedAt: row.detectedAt.toISOString(),
    };
  }

  /** La revisión abierta de una persona (pendiente o mantenida), para su panel «Acceso al portal». */
  async openFor(personId: string): Promise<PortalAccessReviewView | null> {
    const row = await this.prisma.client.portalAccessReview.findFirst({
      where: { personId, status: { in: [...OPEN] } },
      include: { person: { select: { firstName: true, lastName: true } } },
    });
    return row ? this.view(row, personName(row.person)) : null;
  }

  /** Las revisiones que esperan decisión de la inmobiliaria, las más viejas primero. */
  async listPending(): Promise<PortalAccessReviewView[]> {
    const rows = await this.prisma.client.portalAccessReview.findMany({
      where: { status: 'Pending', person: { deletedAt: null } },
      include: { person: { select: { firstName: true, lastName: true } } },
      orderBy: [{ detectedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r: any) => this.view(r, personName(r.person)));
  }

  /** Una revisión pendiente de la inmobiliaria del pedido. */
  async getPending(id: string): Promise<{ id: string; personId: string }> {
    const row = await this.prisma.client.portalAccessReview.findFirst({ where: { id, status: 'Pending' }, select: { id: true, personId: true } });
    if (!row) throw notFound();
    return row;
  }

  /**
   * Cierra la revisión con la decisión de la inmobiliaria. `Kept` la deja como decisión recordada (no se vuelve a avisar
   * mientras la persona siga sin nada vivo); `Revoked` la cierra (el acceso ya se quitó). Condicionada a que siga pendiente.
   */
  async decide(id: string, status: 'Kept' | 'Revoked', actorId: string, db: any = this.prisma.client): Promise<void> {
    const { count } = await db.portalAccessReview.updateMany({
      where: { id, status: 'Pending' },
      data: { status, decidedAt: new Date(), decidedById: actorId },
    });
    if (count !== 1) throw notFound();
    const row = await db.portalAccessReview.findFirst({ where: { id }, select: { personId: true } });
    if (row) {
      // La decisión resuelve el aviso de todo el equipo.
      await db.notification.updateMany({
        where: { type: 'PortalAccessReview', entityType: 'Person', entityId: row.personId, isRead: false },
        data: { isRead: true },
      });
    }
    await this.audit.record(db, {
      action: 'UPDATE',
      entity: 'PortalAccessReview',
      entityId: id,
      before: { status: 'Pending' },
      after: { status },
      metadata: { operation: status === 'Kept' ? 'portal-access-review-keep' : 'portal-access-review-revoke', personId: row?.personId ?? null },
    });
  }
}
