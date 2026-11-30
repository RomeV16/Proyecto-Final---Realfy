import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType, UserRole, todayInAR } from '@realfy/shared';

/**
 * Rescisión con fecha efectiva y motivo (CP-2970 a CP-2984): fija el fin real con las mismas reglas que la entrega,
 * prorratea el borrador del mes, no toca el mes ya emitido, rechaza con borradores posteriores y convive con la
 * entrega de las llaves. Los cruces con barrera retienen la fila del contrato (o de la liquidación) en otra
 * transacción que escribe lo que haría la otra operación: si se quita el bloqueo, la prueba falla.
 */
describe('Contratos: rescisión (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });
  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });
  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const REASON = 'Mutuo acuerdo entre las partes';

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@rescision.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    const tenantId: string = user.user.tenantId;
    let seq = 0;
    const property = (
      await http()
        .post('/api/properties')
        .set(auth)
        .send({ title: 'Depto rescisión', type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: '742', city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
        .expect(201)
    ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@rescision.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    const tenant = await mkPerson('Inquilino', PersonRole.Inquilino);
    return { auth, tenantId, property, owner, tenant };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  /** El contrato del despliegue: Activo desde el 01/10 por 90.000, sin ajustes que aplicar en noviembre ni diciembre. */
  async function october(ctx: Ctx) {
    return (
      await http()
        .post('/api/contracts')
        .set(ctx.auth)
        .send({
          propertyId: ctx.property.id,
          contractType: ContractType.Alquiler,
          status: ContractStatus.Activo,
          startDate: '2026-10-01',
          endDate: '2028-10-01',
          rentAmount: '90000.00',
          rentCurrency: 'ARS',
          adjustmentType: AdjustmentType.FixedPercent,
          adjustmentPeriod: AdjustmentPeriod.Semestral,
          customAdjustmentPct: '10.00',
          persons: [
            { personId: ctx.owner.id, role: PersonRole.Propietario },
            { personId: ctx.tenant.id, role: PersonRole.Inquilino },
          ],
          guarantees: [],
        })
        .expect(201)
    ).body;
  }
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);
  const generate = (ctx: Ctx, month: number, year = 2026) => post(ctx, 'liquidaciones/generate', { month, year }).expect(201);
  const terminate = (ctx: Ctx, id: string, body: Record<string, unknown>) => post(ctx, `contracts/${id}/terminate`, body);
  const liq = (contractId: string, period: string) => prisma.baseClient.liquidacion.findFirst({ where: { contractId, period: new Date(period) } });
  const contractRow = (id: string) => prisma.baseClient.contract.findUniqueOrThrow({ where: { id } });
  const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

  async function asRole(ctx: Ctx, role: UserRole, email: string) {
    await createUserDirect(prisma, ctx.tenantId, { email, password: 'Password123!', role });
    const login = await loginUser(app, email, 'Password123!');
    return { Authorization: `Bearer ${login.accessToken}` };
  }

  /** Otra transacción toma el `FOR UPDATE` de `table` y escribe (`work`); `during` lanza el pedido y libera. */
  async function holding<T>(table: 'contracts' | 'liquidaciones', id: string, work: (tx: any) => Promise<void>, during: (release: () => void) => Promise<T>): Promise<T> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const gotLock = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.baseClient.$transaction(
      async (tx: any) => {
        if (table === 'contracts') await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${id} FOR UPDATE`;
        else await tx.$queryRaw`SELECT id FROM liquidaciones WHERE id = ${id} FOR UPDATE`;
        await work(tx);
        locked();
        await released;
      },
      { timeout: 60_000, maxWait: 30_000 },
    );
    await gotLock;
    try {
      return await during(release);
    } finally {
      release();
      await holder;
    }
  }
  async function mustWait<T = request.Response>(release: () => void, pending: PromiseLike<T>): Promise<T> {
    const started = Promise.resolve(pending).then((r) => ({ settled: true as const, r }));
    const early = await Promise.race([started, sleep(900).then(() => ({ settled: false as const, r: null }))]);
    expect(early.settled).toBe(false);
    release();
    return (await started).r as T;
  }

  describe('la rescisión fija el fin real como la entrega', () => {
    it('CP-2970 — el caso del despliegue: con el borrador de diciembre vivo la rescisión responde 409 con la lista y el contrato sigue Activo; anulado ese borrador, rescinde, prorratea noviembre y la generación de diciembre no crea nada', async () => {
      const ctx = await context('despliegue');
      const active = await october(ctx);
      await generate(ctx, 11);
      await generate(ctx, 12);
      const dec = (await liq(active.id, '2026-12-01'))!;

      const blocked = await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }).expect(409);
      expect(blocked.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect(blocked.body.settlements.map((s: any) => s.id)).toEqual([dec.id]);
      expect(await contractRow(active.id)).toMatchObject({ status: 'Activo', isActive: true, actualEndDate: null });

      await post(ctx, `liquidaciones/${dec.id}/transition`, { status: 'Anulada' }).expect(200);
      const res = await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }).expect(201);
      expect(res.body.status).toBe('Rescindido');
      expect(res.body.termination.recalculatedPeriods).toEqual(['2026-11']);
      const row = await contractRow(active.id);
      expect(row).toMatchObject({ status: 'Rescindido', isActive: false, terminationReason: REASON });
      expect(iso(row.actualEndDate)).toBe('2026-11-15');
      expect(iso(row.terminationDate)).toBe('2026-11-15');
      expect(row.closedAt).not.toBeNull();
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(45000);

      // La generación posterior no crea el mes siguiente al fin real.
      await generate(ctx, 12);
      expect(await prisma.baseClient.liquidacion.count({ where: { contractId: active.id, period: new Date('2026-12-01'), status: { not: 'Anulada' } } })).toBe(0);

      // Queda en la auditoría, con la fecha, el motivo y lo que hizo con cada liquidación.
      const audit = (await prisma.baseClient.auditLog.findMany({ where: { entity: 'Contract', entityId: active.id } })).map((a) => a.changes as any).find((c) => c?.operation === 'termination');
      expect(audit).toMatchObject({ terminationDate: '2026-11-15', reason: REASON, recalculatedPeriods: ['2026-11'] });
      expect(audit.before).toMatchObject({ status: 'Activo' });
      expect(audit.after).toMatchObject({ status: 'Rescindido', actualEndDate: '2026-11-15T00:00:00.000Z' });
    });

    it('CP-2971 — rescindir a mitad de mes con el borrador del mes lo recalcula prorrateado; la revisión también', async () => {
      const ctx = await context('prorrateo');
      const active = await october(ctx);
      await generate(ctx, 11);
      const nov = (await liq(active.id, '2026-11-01'))!;
      await post(ctx, `liquidaciones/${nov.id}/transition`, { status: 'Revision' }).expect(200);
      const res = await terminate(ctx, active.id, { terminationDate: '2026-11-10', reason: REASON }).expect(201);
      expect(res.body.termination).toMatchObject({ recalculatedPeriods: ['2026-11'], keptPeriods: [], settledMonth: null });
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(30000);
    });

    it('CP-2972 — con el mes ya emitido por el mes completo: no se toca y se informa; antes del comienzo de ese período responde 409 TERMINATION_TOO_EARLY con la liquidación que fija el mínimo', async () => {
      const ctx = await context('emitido');
      const active = await october(ctx);
      await generate(ctx, 11);
      const nov = (await liq(active.id, '2026-11-01'))!;
      await prisma.baseClient.liquidacion.update({ where: { id: nov.id }, data: { status: 'Enviada', sentAt: new Date() } });

      const early = await terminate(ctx, active.id, { terminationDate: '2026-10-31', reason: REASON }).expect(409);
      expect(early.body).toMatchObject({ error: 'TERMINATION_TOO_EARLY', minimum: '2026-11-01', settlement: { id: nov.id, status: 'Enviada' } });
      expect((await contractRow(active.id)).status).toBe('Activo');

      const res = await terminate(ctx, active.id, { terminationDate: '2026-11-10', reason: REASON }).expect(201);
      expect(res.body.termination.settledMonth).toMatchObject({ liquidacionId: nov.id, period: '2026-11-01', status: 'Enviada' });
      expect(res.body.termination.recalculatedPeriods).toEqual([]);
      const after = (await liq(active.id, '2026-11-01'))!;
      expect(after.status).toBe('Enviada');
      expect(Number(after.total)).toBe(90000);
    });

    it('CP-2973 — con el alquiler del mes cargado a mano el borrador no se pisa: queda igual y se informa', async () => {
      const ctx = await context('manual');
      const active = await october(ctx);
      await generate(ctx, 11);
      const nov = (await liq(active.id, '2026-11-01'))!;
      await prisma.baseClient.liquidacionLineItem.deleteMany({ where: { liquidacionId: nov.id } });
      await post(ctx, `liquidaciones/${nov.id}/line-items`, { type: 'Alquiler', description: 'Alquiler pactado de palabra', amount: '80000.00' }).expect(201);
      const before = Number((await liq(active.id, '2026-11-01'))!.total);

      const res = await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }).expect(201);
      expect(res.body.termination).toMatchObject({ recalculatedPeriods: [], keptPeriods: ['2026-11'] });
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(before);
    });

    it('CP-2974 — pide motivo, no acepta una fecha futura ni anterior al inicio, es de gerencia, y un contrato ya cerrado por entrega no se rescinde; sin fecha toma la de hoy', async () => {
      const ctx = await context('validaciones');
      const active = await october(ctx);
      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas@rescision.test');
      await http().post(`/api/contracts/${active.id}/terminate`).set(ventas).send({ reason: REASON }).expect(403);
      expect((await terminate(ctx, active.id, {}).expect(400)).body.error).toBe('VALIDATION_ERROR');
      expect((await terminate(ctx, active.id, { reason: '   ' }).expect(400)).body.error).toBe('VALIDATION_ERROR');
      expect((await terminate(ctx, active.id, { reason: REASON, terminationDate: '2099-01-01' }).expect(400)).body.error).toBe('TERMINATION_IN_FUTURE');
      expect((await terminate(ctx, active.id, { reason: REASON, terminationDate: '2026-09-30' }).expect(400)).body.error).toBe('TERMINATION_BEFORE_START');
      expect((await contractRow(active.id)).status).toBe('Activo');

      const res = await terminate(ctx, active.id, { reason: REASON }).expect(201);
      expect(iso(new Date(res.body.terminationDate))).toBe(iso(todayInAR()));
      expect(res.body.terminationReason).toBe(REASON);
      // Rescindir otra vez no: ya está cerrado.
      expect((await terminate(ctx, active.id, { reason: REASON }).expect(409)).body.error).toBe('CONTRACT_NOT_ACTIVE');
    });

    it('CP-2974 — un contrato Vencido cerrado por la entrega no se rescinde', async () => {
      const ctx = await context('vencido');
      const active = await october(ctx);
      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      expect((await terminate(ctx, active.id, { reason: REASON, terminationDate: '2026-11-20' }).expect(409)).body.error).toBe('CONTRACT_NOT_ACTIVE');
      expect((await contractRow(active.id)).status).toBe('Vencido');
    });

    it('CP-2975 — sin liquidación del mes de la rescisión, la generación de ese mes la crea prorrateada hasta el fin real y la del mes siguiente no crea nada', async () => {
      const ctx = await context('sin-mes');
      const active = await october(ctx);
      await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }).expect(201);
      await generate(ctx, 11);
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(45000);
      await generate(ctx, 12);
      expect(await liq(active.id, '2026-12-01')).toBeNull();
    });

    it('CP-2976 — la vista previa dice qué pasará con cada liquidación antes de confirmar, con el mismo criterio que la rescisión', async () => {
      const ctx = await context('vista-previa');
      const active = await october(ctx);
      await generate(ctx, 11);
      await generate(ctx, 12);
      const nov = (await liq(active.id, '2026-11-01'))!;
      const dec = (await liq(active.id, '2026-12-01'))!;
      const preview = await http().get(`/api/contracts/${active.id}/terminate/preview?terminationDate=2026-11-15`).set(ctx.auth).expect(200);
      expect(preview.body).toMatchObject({ terminationDate: '2026-11-15', canTerminate: false, problem: { error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS' } });
      expect(preview.body.settlements).toEqual([
        expect.objectContaining({ id: nov.id, period: '2026-11-01', outcome: 'prorated' }),
        expect.objectContaining({ id: dec.id, period: '2026-12-01', outcome: 'blocking' }),
      ]);
      await prisma.baseClient.liquidacion.update({ where: { id: nov.id }, data: { status: 'Enviada', sentAt: new Date() } });
      await post(ctx, `liquidaciones/${dec.id}/transition`, { status: 'Anulada' }).expect(200);
      const ok = await http().get(`/api/contracts/${active.id}/terminate/preview?terminationDate=2026-11-15`).set(ctx.auth).expect(200);
      expect(ok.body).toMatchObject({ canTerminate: true, problem: null });
      expect(ok.body.settlements).toEqual([expect.objectContaining({ id: nov.id, outcome: 'issued' })]);
      const early = await http().get(`/api/contracts/${active.id}/terminate/preview?terminationDate=2026-10-20`).set(ctx.auth).expect(200);
      expect(early.body.problem).toMatchObject({ error: 'TERMINATION_TOO_EARLY', minimum: '2026-11-01' });
    });
  });

  describe('rescisión y entrega de las llaves', () => {
    it('CP-2977 — entregar después de rescindir con una fecha anterior o igual a la rescisión registra la entrega sin mover el fin real ni la facturación', async () => {
      const ctx = await context('entrega-antes');
      const active = await october(ctx);
      await generate(ctx, 11);
      await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }).expect(201);
      const res = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-12' }).expect(201);
      expect(res.body.handover.recalculatedPeriods).toEqual([]);
      const row = await contractRow(active.id);
      expect(row).toMatchObject({ status: 'Rescindido', isActive: false });
      expect(iso(row.actualEndDate)).toBe('2026-11-15');
      expect(iso(row.deliveredAt)).toBe('2026-11-12');
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(45000);
      // Una segunda entrega no.
      expect((await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-14' }).expect(409)).body.error).toBe('CONTRACT_NOT_ACTIVE');
    });

    it('CP-2978 — entregar después de la fecha de rescisión corre el fin real hasta la entrega (el inquilino ocupó hasta entonces): el borrador vuelve a calcularse y el mes siguiente se liquida hasta la entrega; deshacer la entrega lo vuelve a la rescisión', async () => {
      const ctx = await context('entrega-despues');
      const active = await october(ctx);
      await terminate(ctx, active.id, { terminationDate: '2026-10-20', reason: REASON }).expect(201);
      await generate(ctx, 10);
      expect(Number((await liq(active.id, '2026-10-01'))!.total)).toBe(58064.52);

      const res = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-10' }).expect(201);
      expect(res.body.handover.recalculatedPeriods).toEqual(['2026-10']);
      let row = await contractRow(active.id);
      expect(row.status).toBe('Rescindido');
      expect(iso(row.actualEndDate)).toBe('2026-11-10');
      expect(iso(row.terminationDate)).toBe('2026-10-20');
      expect(Number((await liq(active.id, '2026-10-01'))!.total)).toBe(90000);

      await post(ctx, `contracts/${active.id}/handover/undo`).expect(201);
      row = await contractRow(active.id);
      expect(row).toMatchObject({ status: 'Rescindido', isActive: false, deliveredAt: null });
      expect(iso(row.actualEndDate)).toBe('2026-10-20');
      expect(Number((await liq(active.id, '2026-10-01'))!.total)).toBe(58064.52);

      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-10' }).expect(201);
      await generate(ctx, 11);
      expect(Number((await liq(active.id, '2026-11-01'))!.total)).toBe(30000);
      await generate(ctx, 12);
      expect(await liq(active.id, '2026-12-01')).toBeNull();
    });
  });

  describe('cruces con barrera', () => {
    it('CP-2979 — rescindir mientras la generación del mes siguiente retiene el contrato: la rescisión espera, ve el borrador nuevo y responde 409', async () => {
      const ctx = await context('b-generacion');
      const active = await october(ctx);
      const res = await holding(
        'contracts',
        active.id,
        async (tx) => {
          await tx.liquidacion.create({ data: { tenantId: ctx.tenantId, contractId: active.id, period: new Date('2026-12-01'), dueDate: new Date('2026-12-10'), subtotal: '90000', total: '90000' } });
        },
        async (release) => mustWait(release, terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON })),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect((await contractRow(active.id)).status).toBe('Activo');
    });

    it('CP-2980 — generar el mes siguiente mientras la rescisión retiene el contrato: la generación espera, relee el fin real y no crea la liquidación', async () => {
      const ctx = await context('b-rescision');
      const active = await october(ctx);
      const res = await holding(
        'contracts',
        active.id,
        async (tx) => {
          await tx.contract.update({
            where: { id: active.id },
            data: { status: 'Rescindido', isActive: false, closedAt: new Date(), actualEndDate: new Date('2026-11-15'), terminationDate: new Date('2026-11-15'), terminationReason: REASON },
          });
        },
        async (release) => mustWait(release, generate(ctx, 12)),
      );
      expect(res.status).toBe(201);
      expect(await prisma.baseClient.liquidacion.count({ where: { contractId: active.id } })).toBe(0);
    });

    it('CP-2981 — aprobar un borrador posterior y rescindir a la vez: con la aprobación reteniendo la liquidación la rescisión ve el borrador y responde 409; a la par, ninguna combinación deja una liquidación aprobada posterior al fin real', async () => {
      const ctx = await context('b-aprobacion');
      const active = await october(ctx);
      await generate(ctx, 11);
      await generate(ctx, 12);
      const dec = (await liq(active.id, '2026-12-01'))!;
      const res = await holding(
        'liquidaciones',
        dec.id,
        async (tx) => {
          await tx.liquidacion.update({ where: { id: dec.id }, data: { status: 'Revision' } });
        },
        async (release) => {
          const r = await terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON });
          release();
          return r;
        },
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');

      const [approve, end] = await Promise.all([
        post(ctx, `liquidaciones/${dec.id}/transition`, { status: 'Aprobada' }),
        terminate(ctx, active.id, { terminationDate: '2026-11-15', reason: REASON }),
      ]);
      expect([200, 409]).toContain(approve.status);
      expect([201, 409]).toContain(end.status);
      const row = await contractRow(active.id);
      const approvedAfterEnd = await prisma.baseClient.liquidacion.count({
        where: { contractId: active.id, status: { in: ['Aprobada', 'Enviada', 'Vencida', 'Pagada'] }, ...(row.actualEndDate ? { period: { gt: row.actualEndDate } } : { id: 'ninguna' }) },
      });
      expect(approvedAfterEnd).toBe(0);
    });
  });

  describe('datos de antes', () => {
    it('CP-2982 — un contrato Rescindido sin fin real con un borrador posterior vivo: la ficha lo avisa, el borrador no se puede revisar ni aprobar y se resuelve anulándolo', async () => {
      const ctx = await context('heredado');
      const active = await october(ctx);
      await generate(ctx, 11);
      await generate(ctx, 12);
      const dec = (await liq(active.id, '2026-12-01'))!;
      // Como quedaba con la rescisión anterior: Rescindido, sin fin real ni fecha, cerrado el 27/11.
      await prisma.baseClient.contract.update({ where: { id: active.id }, data: { status: 'Rescindido', isActive: false, closedAt: new Date('2026-11-27T15:00:00Z') } });

      const detail = await http().get(`/api/contracts/${active.id}`).set(ctx.auth).expect(200);
      expect(detail.body.settlementsAfterEnd).toEqual([expect.objectContaining({ id: dec.id, period: '2026-12-01T00:00:00.000Z', status: 'Borrador' })]);
      const blocked = await post(ctx, `liquidaciones/${dec.id}/transition`, { status: 'Revision' }).expect(409);
      expect(blocked.body).toMatchObject({ error: 'SETTLEMENT_AFTER_CONTRACT_END', contractEnd: '2026-11-27' });
      // El mes del cierre sí sigue su curso.
      const nov = (await liq(active.id, '2026-11-01'))!;
      await post(ctx, `liquidaciones/${nov.id}/transition`, { status: 'Revision' }).expect(200);

      await post(ctx, `liquidaciones/${dec.id}/transition`, { status: 'Anulada' }).expect(200);
      expect((await http().get(`/api/contracts/${active.id}`).set(ctx.auth).expect(200)).body.settlementsAfterEnd).toEqual([]);
    });
  });
});
