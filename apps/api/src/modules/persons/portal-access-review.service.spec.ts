import { PortalAccessReviewService } from './portal-access-review.service';

const TODAY = new Date('2026-12-02T12:00:00Z');

function build(over: {
  credentials?: string[];
  tenancies?: { personId: string; status: string }[];
  ownerships?: { personId: string; until: Date | null }[];
  lessors?: { personId: string; validFrom: Date; validTo: Date | null; status: string }[];
  open?: { id: string; personId: string; status: string }[];
  createFails?: boolean;
} = {}) {
  const db: any = {
    portalCredential: { findMany: jest.fn().mockResolvedValue((over.credentials ?? []).map((personId) => ({ personId }))) },
    contractPerson: { findMany: jest.fn().mockResolvedValue((over.tenancies ?? []).map((t) => ({ personId: t.personId, contract: { status: t.status } }))) },
    propertyOwnership: { findMany: jest.fn().mockResolvedValue(over.ownerships ?? []) },
    contractLessor: {
      findMany: jest.fn().mockResolvedValue((over.lessors ?? []).map((l) => ({ personId: l.personId, validFrom: l.validFrom, validTo: l.validTo, contract: { status: l.status } }))),
    },
    portalAccessReview: {
      findMany: jest.fn().mockResolvedValue(over.open ?? []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: over.createFails
        ? jest.fn().mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }))
        : jest.fn(async ({ data }: any) => ({ id: `rev-${data.personId}`, ...data })),
    },
    notification: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), create: jest.fn().mockResolvedValue({}) },
    person: { findFirst: jest.fn().mockResolvedValue({ firstName: 'Vera', lastName: 'Portal' }) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }, { id: 'gerente-1' }]) },
  };
  db.$transaction = jest.fn(async (fn: (tx: any) => unknown) => fn(db));
  const prisma: any = { client: db, baseClient: { ...db, user: db.user } };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new PortalAccessReviewService(prisma, audit), db, audit };
}

describe('PortalAccessReviewService.detectForTenant', () => {
  it('CP-4585 — abre la revisión de un inquilino sin contrato vivo y avisa a Admin y Gerente; con un contrato Activo no', async () => {
    const { service, db } = build({
      credentials: ['ended', 'live'],
      tenancies: [{ personId: 'ended', status: 'Vencido' }, { personId: 'ended', status: 'Rescindido' }, { personId: 'live', status: 'Activo' }, { personId: 'live', status: 'Vencido' }],
    });
    expect(await service.detectForTenant('t1', TODAY)).toEqual({ created: 1, resolved: 0, notified: 2 });
    expect(db.portalAccessReview.create).toHaveBeenCalledWith({ data: { tenantId: 't1', personId: 'ended', kinds: ['inquilino'] } });
    expect(db.notification.create).toHaveBeenCalledTimes(2);
    expect(db.notification.create.mock.calls[0][0].data).toMatchObject({ type: 'PortalAccessReview', entityType: 'Person', entityId: 'ended', tenantId: 't1' });
  });

  it('CP-4585 — un titular sin titularidad vigente ni locación vigente se avisa; con una de las dos no, y quien es inquilino y titular solo si ninguno vive', async () => {
    const past = new Date('2020-01-01');
    const { service, db } = build({
      credentials: ['sold', 'owner', 'lessor', 'both', 'none'],
      ownerships: [
        { personId: 'sold', until: past },
        { personId: 'owner', until: null },
        { personId: 'both', until: null },
        { personId: 'none', until: past },
      ],
      lessors: [{ personId: 'lessor', validFrom: past, validTo: null, status: 'Activo' }],
      tenancies: [{ personId: 'both', status: 'Vencido' }, { personId: 'none', status: 'Vencido' }],
    });
    await service.detectForTenant('t1', TODAY);
    const created = db.portalAccessReview.create.mock.calls.map((c: any) => [c[0].data.personId, c[0].data.kinds]);
    expect(created.map((c: any) => c[0]).sort()).toEqual(['none', 'sold']);
    expect(created.find((c: any) => c[0] === 'sold')[1]).toEqual(['titular']);
    expect(created.find((c: any) => c[0] === 'none')[1]).toEqual(['inquilino', 'titular']);
  });

  it('CP-4586 — con una revisión abierta (pendiente o mantenida) no se vuelve a avisar; si la persona recupera algo vivo, se resuelve y se leen sus avisos', async () => {
    const { service, db } = build({
      credentials: ['kept', 'back'],
      tenancies: [{ personId: 'kept', status: 'Vencido' }, { personId: 'back', status: 'Activo' }],
      open: [{ id: 'r1', personId: 'kept', status: 'Kept' }, { id: 'r2', personId: 'back', status: 'Pending' }],
    });
    expect(await service.detectForTenant('t1', TODAY)).toEqual({ created: 0, resolved: 1, notified: 0 });
    expect(db.portalAccessReview.updateMany).toHaveBeenCalledWith({ where: { id: 'r2', status: { in: ['Pending', 'Kept'] } }, data: { status: 'Resolved', decidedAt: expect.any(Date) } });
    expect(db.notification.updateMany).toHaveBeenCalledWith({ where: { type: 'PortalAccessReview', entityType: 'Person', entityId: 'back', isRead: false }, data: { isRead: true } });
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('CP-4586 — un acceso que dejó de estar activo cierra su revisión abierta', async () => {
    const { service, db } = build({ credentials: [], open: [{ id: 'r1', personId: 'off', status: 'Pending' }] });
    expect(await service.detectForTenant('t1', TODAY)).toMatchObject({ resolved: 1 });
    expect(db.contractPerson.findMany).not.toHaveBeenCalled();
  });

  it('CP-4589 — si otra corrida abrió la misma revisión (índice único parcial) no falla ni avisa de nuevo', async () => {
    const { service, db } = build({ credentials: ['p'], tenancies: [{ personId: 'p', status: 'Vencido' }], createFails: true });
    expect(await service.detectForTenant('t1', TODAY)).toEqual({ created: 0, resolved: 0, notified: 0 });
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('CP-4585 — un contrato en borrador no cuenta (la consulta lo excluye) y los datos de una persona sin nada nunca la marcan', async () => {
    const { service, db } = build({ credentials: ['p'] });
    expect(await service.detectForTenant('t1', TODAY)).toEqual({ created: 0, resolved: 0, notified: 0 });
    expect(db.contractPerson.findMany.mock.calls[0][0].where.contract).toEqual({ status: { not: 'Borrador' } });
    expect(db.propertyOwnership.findMany.mock.calls[0][0].where.property).toEqual({ deletedAt: null });
  });
});

describe('PortalAccessReviewService.decide', () => {
  it('CP-4586 — cierra la revisión pendiente con quien decidió, lee los avisos y deja la bitácora', async () => {
    const { service, db, audit } = build();
    db.portalAccessReview.findFirst = jest.fn().mockResolvedValue({ personId: 'p1' });
    await service.decide('r1', 'Kept', 'admin-1');
    expect(db.portalAccessReview.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', status: 'Pending' }, data: { status: 'Kept', decidedAt: expect.any(Date), decidedById: 'admin-1' } });
    expect(db.notification.updateMany).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(db, expect.objectContaining({ entity: 'PortalAccessReview', entityId: 'r1', after: { status: 'Kept' } }));
  });

  it('CP-4586 — una revisión que ya no está pendiente responde 404', async () => {
    const { service, db } = build();
    db.portalAccessReview.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.decide('r1', 'Revoked', 'admin-1')).rejects.toMatchObject({ response: { error: 'PORTAL_REVIEW_NOT_FOUND' } });
  });
});
