import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
  listeningUrl,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { FollowUpsScheduler } from '../../src/modules/follow-ups/follow-ups.scheduler';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyType,
  UserRole,
} from '@realfy/shared';

/**
 * Tercera revisión (CP-2570 a CP-2590): la entrega de la propiedad, deshacer una prórroga, `CONTRACT_BUSY` de verdad,
 * el importador sin atajos y los cruces con barrera. En los cruces una transacción abierta toma el `FOR UPDATE` del
 * contrato, ESCRIBE lo que haría la otra operación y recién al liberar la confirma: un pedido que no toma el bloqueo
 * como primer paso lee el estado viejo y termina con otro resultado, así que la prueba falla si se quita el bloqueo.
 */
describe('Contratos: entrega, bloqueo y cruces (e2e)', () => {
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

  // Un servidor que escucha una sola vez: varias pruebas lanzan pedidos a la vez (ver `listeningUrl`).
  let url: string;
  beforeAll(async () => {
    url = await listeningUrl(app);
  });
  const http = () => request(url);
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function context(prefix: string) {
    const user = await registerUser(app, {
      email: `${prefix}@entrega.test`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'User',
    });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    const tenantId: string = user.user.tenantId;
    let seq = 0;
    const mkProperty = async (title: string, street = 'Av. Corrientes') =>
      (
        await http()
          .post('/api/properties')
          .set(auth)
          .send({ title, type: PropertyType.Departamento, street, number: '500', city: 'Buenos Aires', province: 'CABA', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
          .expect(201)
      ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (
        await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@entrega.test` }).expect(201)
      ).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const property = await mkProperty('Depto de prueba');
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    const tenant = await mkPerson('Inquilino', PersonRole.Inquilino);
    return { auth, tenantId, property, owner, tenant, mkProperty, mkPerson };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  async function create(ctx: Ctx, overrides: Record<string, unknown> = {}) {
    return (
      await http()
        .post('/api/contracts')
        .set(ctx.auth)
        .send({
          propertyId: ctx.property.id,
          contractType: ContractType.Alquiler,
          status: ContractStatus.Borrador,
          startDate: '2026-01-01',
          endDate: '2028-01-01',
          rentAmount: '100000.00',
          rentCurrency: 'ARS',
          adjustmentType: AdjustmentType.FixedPercent,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          customAdjustmentPct: '15.00',
          persons: [
            { personId: ctx.owner.id, role: PersonRole.Propietario },
            { personId: ctx.tenant.id, role: PersonRole.Inquilino },
          ],
          guarantees: [],
          ...overrides,
        })
        .expect(201)
    ).body;
  }
  const patch = (ctx: Ctx, id: string, body: Record<string, unknown>) => http().patch(`/api/contracts/${id}`).set(ctx.auth).send(body);
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);

  async function asRole(ctx: Ctx, role: UserRole, email: string) {
    await createUserDirect(prisma, ctx.tenantId, { email, password: 'Password123!', role });
    const login = await loginUser(app, email, 'Password123!');
    return { Authorization: `Bearer ${login.accessToken}` };
  }

  /**
   * Otra transacción toma el `FOR UPDATE` del contrato y hace su escritura (`work`); `during` lanza el pedido, comprueba
   * que ESPERA (no termina mientras el bloqueo sigue retenido) y libera. Devuelve lo que `during` devuelva.
   */
  async function holding<T>(contractId: string, work: (tx: any) => Promise<void>, during: (release: () => void) => Promise<T>): Promise<T> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const gotLock = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.baseClient.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId} FOR UPDATE`;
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
  /** Retiene el bloqueo más que el tiempo máximo (acortado) y devuelve lo que respondan los pedidos lanzados. */
  async function holdPastTimeout<T>(contractId: string, launch: () => PromiseLike<T>[]): Promise<T[]> {
    const previous = process.env.CONTRACT_LOCK_TIMEOUT_MS;
    process.env.CONTRACT_LOCK_TIMEOUT_MS = '1200';
    try {
      return await holding(
        contractId,
        async () => undefined,
        async (release) => {
          const done = await Promise.all(launch().map((r) => Promise.resolve(r)));
          release();
          return done;
        },
      );
    } finally {
      if (previous === undefined) delete process.env.CONTRACT_LOCK_TIMEOUT_MS;
      else process.env.CONTRACT_LOCK_TIMEOUT_MS = previous;
    }
  }

  // ─── H2: registrar la entrega y deshacer una prórroga ───

  describe('entrega de la propiedad', () => {
    it('CP-2570 — registrar la entrega es de gerencia, cierra el contrato con todos sus efectos y el último mes se prorratea', async () => {
      const ctx = await context('entrega');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await prisma.baseClient.contractFollowUp.create({
        data: { tenantId: ctx.tenantId, contractId: active.id, kind: 'Devolucion', dueDate: new Date('2028-01-01') },
      });
      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas-entrega@entrega.test');
      await http().post(`/api/contracts/${active.id}/handover`).set(ventas).send({ deliveredAt: '2026-11-15' }).expect(403);
      const future = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2030-01-01' }).expect(400);
      expect(future.body.error).toBe('HANDOVER_IN_FUTURE');

      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15', note: 'Se fue antes' }).expect(201);

      const row = await prisma.baseClient.contract.findUnique({ where: { id: active.id } });
      expect(row).toMatchObject({ status: 'Vencido', isActive: false });
      expect(row!.actualEndDate!.toISOString().slice(0, 10)).toBe('2026-11-15');
      expect(row!.closedAt).not.toBeNull();
      expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: active.id, status: 'Pending' } })).toBe(0);
      const followUp = await prisma.baseClient.contractFollowUp.findFirst({ where: { contractId: active.id } });
      expect(followUp).toMatchObject({ status: 'Cerrado', outcome: 'Devuelto' });
      const op = await prisma.baseClient.propertyOperation.findFirst({ where: { propertyId: ctx.property.id, operationType: 'Alquiler' } });
      expect(op!.state).not.toBe('Alquilado');
      const audit = await prisma.baseClient.auditLog.findMany({ where: { entity: 'Contract', entityId: active.id, action: 'UPDATE' } });
      const entry = audit.map((a) => a.changes as any).find((c) => c?.operation === 'handover');
      expect(entry.before).toMatchObject({ status: 'Activo', isActive: true });
      expect(entry.after).toMatchObject({ status: 'Vencido', isActive: false });

      // El último mes se liquida hasta la entrega (15 de 30 días), aunque el contrato ya esté inactivo.
      await post(ctx, 'liquidaciones/generate', { month: 11, year: 2026 }).expect(201);
      const liq = await prisma.baseClient.liquidacion.findFirst({ where: { contractId: active.id } });
      expect(Number(liq!.total)).toBe(50000);
    });

    it('CP-2571 — la entrega se rechaza antes del fin del último período liquidado, con liquidaciones en borrador posteriores o sin contrato activo', async () => {
      const ctx = await context('entrega-rechazos');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await prisma.baseClient.liquidacion.create({
        data: { tenantId: ctx.tenantId, contractId: active.id, period: new Date('2026-11-01'), dueDate: new Date('2026-11-10'), subtotal: '100000', total: '100000', status: 'Enviada' },
      });
      const early = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-10-31' }).expect(409);
      expect(early.body.error).toBe('HANDOVER_TOO_EARLY');
      // El piso es el comienzo del último período emitido (no su fin): dentro del mes emitido la fecha real vale.
      expect(early.body.minimum).toBe('2026-11-01');
      await rawPrisma().liquidacion.deleteMany({ where: { contractId: active.id, status: 'Enviada' } });

      await prisma.baseClient.liquidacion.create({
        data: { tenantId: ctx.tenantId, contractId: active.id, period: new Date('2026-12-01'), dueDate: new Date('2026-12-10'), subtotal: '100000', total: '100000' },
      });
      const drafts = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-29' }).expect(409);
      expect(drafts.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect(drafts.body.settlements).toHaveLength(1);

      const draft = await create(ctx, { propertyId: (await ctx.mkProperty('Depto B', 'Calle B')).id });
      const notActive = await post(ctx, `contracts/${draft.id}/handover`, { deliveredAt: '2026-11-15' }).expect(409);
      expect(notActive.body.error).toBe('CONTRACT_NOT_ACTIVE');
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.status).toBe('Activo');
    });

    it('CP-2572 — deshacer una prórroga de palabra vuelve el fin real al anterior y anula su convenio, solo si no hay liquidaciones más allá', async () => {
      const ctx = await context('deshacer');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2028-06-01', note: 'Hablado' }).expect(201);
      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2028-09-01', note: 'Otra más' }).expect(201);
      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas-deshacer@entrega.test');
      await http().post(`/api/contracts/${active.id}/oral-extension/undo`).set(ventas).expect(403);

      await post(ctx, `contracts/${active.id}/oral-extension/undo`).expect(201);
      let row = await prisma.baseClient.contract.findUnique({ where: { id: active.id } });
      expect(row!.actualEndDate!.toISOString().slice(0, 10)).toBe('2028-06-01');
      expect(await prisma.baseClient.contractAgreement.count({ where: { contractId: active.id, kind: 'Prorroga' } })).toBe(1);
      const audited = await prisma.baseClient.auditLog.findMany({ where: { entity: 'Contract', entityId: active.id, action: 'UPDATE' } });
      expect(audited.some((a) => (a.changes as any)?.operation === 'oral-extension-undo')).toBe(true);

      // Con una liquidación más allá del fin anterior (2028-01-01 pactado) no se deshace la primera prórroga.
      await prisma.baseClient.liquidacion.create({
        data: { tenantId: ctx.tenantId, contractId: active.id, period: new Date('2028-03-01'), dueDate: new Date('2028-03-10'), subtotal: '1', total: '1', status: 'Enviada' },
      });
      const blocked = await post(ctx, `contracts/${active.id}/oral-extension/undo`).expect(409);
      expect(blocked.body.error).toBe('EXTENSION_HAS_SETTLEMENTS');
      row = await prisma.baseClient.contract.findUnique({ where: { id: active.id } });
      expect(row!.actualEndDate!.toISOString().slice(0, 10)).toBe('2028-06-01');
    });
  });

  // ─── H1: CONTRACT_BUSY de verdad ───

  describe('contención del bloqueo', () => {
    it('CP-2573 — si el bloqueo se retiene más que el tiempo máximo, el PATCH y la activación responden 409 CONTRACT_BUSY y no 500', async () => {
      const ctx = await context('busy');
      const draft = await create(ctx);
      const previous = process.env.CONTRACT_LOCK_TIMEOUT_MS;
      process.env.CONTRACT_LOCK_TIMEOUT_MS = '1200';
      try {
        const [patched, activated] = await holding(
          draft.id,
          async () => undefined,
          async (release) => {
            const requests = [patch(ctx, draft.id, { notes: 'No debería escribirse' }), post(ctx, `contracts/${draft.id}/activate`)];
            const done = await Promise.all(requests.map((r) => Promise.resolve(r)));
            release();
            return done;
          },
        );
        expect(patched.status).toBe(409);
        expect(patched.body.error).toBe('CONTRACT_BUSY');
        expect(activated.status).toBe(409);
        expect(activated.body.error).toBe('CONTRACT_BUSY');
      } finally {
        if (previous === undefined) delete process.env.CONTRACT_LOCK_TIMEOUT_MS;
        else process.env.CONTRACT_LOCK_TIMEOUT_MS = previous;
      }
      expect((await prisma.baseClient.contract.findUnique({ where: { id: draft.id } }))!.notes).toBeNull();
    });
  });

  // ─── H3 y H6: el importador ───

  describe('importador', () => {
    const batch = (ctx: Ctx, contract: Record<string, unknown>) =>
      http()
        .post('/api/import/batches')
        .set(ctx.auth)
        .send({
          dryRun: false,
          persons: [
            { externalRef: 'P-LOC', firstName: 'Luz', lastName: 'Locadora', dni: '10000001', roles: ['Propietario'] },
            { externalRef: 'P-INQ', firstName: 'Ines', lastName: 'Inquilina', dni: '20000001', roles: ['Inquilino'] },
          ],
          properties: [{ externalRef: 'U-1', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'Cordoba', owners: [{ personExternalRef: 'P-LOC', sharePct: 100 }] }],
          contracts: [contract],
        });
    const row = (over: Record<string, unknown> = {}) => ({
      externalRef: 'C-1',
      propertyExternalRef: 'U-1',
      status: 'Activo',
      startDate: '2026-01-01',
      endDate: '2028-12-31',
      rentAmount: 110000,
      currency: 'ARS',
      initialRent: 100000,
      tenants: ['P-INQ'],
      lessors: [{ personExternalRef: 'P-LOC', payoutPct: 100 }],
      terms: { adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral', dueDay: 10 },
      commission: { type: 'FixedPercent', percentage: 7, adminFee: 0 },
      adjustmentsHistory: [{ periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 110000 }],
      ...over,
    });
    const errorOf = (res: request.Response) => res.body.rows.find((r: any) => r.externalRef === 'C-1').errors?.[0];

    it('CP-2574 — por lote un contrato existente solo se archiva: rescindir o vencer se rechaza con su motivo', async () => {
      const ctx = await context('imp-estado');
      await batch(ctx, row()).expect(201);
      for (const status of ['Rescindido', 'Vencido', 'Renovado']) {
        const res = await batch(ctx, row({ status })).expect(201);
        expect(errorOf(res)?.code).toBe('CONTRACT_NOT_DRAFT');
      }
      const contract = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
      expect(contract).toMatchObject({ status: 'Activo', isActive: true });

      // Un borrador sí puede archivarse por lote, con los efectos de cierre.
      await batch(ctx, row({ externalRef: 'C-2', status: 'Borrador', propertyExternalRef: 'U-1', startDate: '2030-01-01', endDate: '2031-01-01', adjustmentsHistory: undefined, rentAmount: 100000 })).expect(201);
      const archived = await batch(ctx, row({ externalRef: 'C-2', status: 'Archivado', startDate: '2030-01-01', endDate: '2031-01-01', adjustmentsHistory: undefined, rentAmount: 100000 })).expect(201);
      expect(archived.body.rows.find((r: any) => r.externalRef === 'C-2').errors ?? null).toBeNull();
      const closed = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-2' } });
      expect(closed).toMatchObject({ status: 'Archivado', isActive: false });
      expect(closed.closedAt).not.toBeNull();
    });

    it('CP-2575 — un contrato histórico Rescindido o Archivado entra cerrado del todo (inactivo, con fecha de cierre, propiedad libre) y un Vencido entra sin decisión (activo, sin fecha de cierre)', async () => {
      const ctx = await context('imp-cerrado');
      for (const status of ['Vencido', 'Rescindido', 'Archivado']) {
        const ref = `H-${status}`;
        await batch(ctx, row({ externalRef: ref, status, startDate: '2020-01-01', endDate: '2021-12-31', rentAmount: 80000, initialRent: 80000, adjustmentsHistory: undefined })).expect(201);
        const c = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: ref } });
        if (status === 'Vencido') {
          // Un Vencido heredado entra «sin decisión»: activo y sin fecha de cierre, a la vista en Vencimientos y calidad de datos.
          expect(c).toMatchObject({ status, isActive: true, closedAt: null });
        } else {
          expect(c).toMatchObject({ status, isActive: false });
          expect(c.closedAt).not.toBeNull();
        }
        expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: c.id, status: 'Pending' } })).toBe(0);
      }
      const property = await prisma.baseClient.property.findFirstOrThrow({ where: { externalRef: 'U-1' } });
      const rented = await prisma.baseClient.propertyOperation.count({ where: { propertyId: property.id, state: 'Alquilado' } });
      expect(rented).toBe(0);
    });

    it('CP-2576 — un ajuste provisorio guardado también es inmutable para el lote', async () => {
      const ctx = await context('imp-provisorio');
      await batch(ctx, row()).expect(201);
      const contract = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
      await prisma.baseClient.contractAdjustment.create({
        data: {
          tenantId: ctx.tenantId,
          contractId: contract.id,
          periodNumber: 2,
          adjustmentDate: new Date('2026-07-01'),
          previousAmount: '110000',
          newAmount: '121000',
          percentage: '10',
          calculatedAt: new Date('2026-07-01'),
          appliedAt: new Date('2026-07-01'),
          isProvisional: true,
        },
      });
      const res = await batch(
        ctx,
        row({
          rentAmount: 150000,
          adjustmentsHistory: [
            { periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 110000 },
            { periodNumber: 2, appliedAt: '2026-10-01', previousAmount: 110000, newAmount: 150000 },
          ],
        }),
      ).expect(201);
      expect(errorOf(res).code).toBe('CONTRACT_NOT_DRAFT');
      expect(errorOf(res).field).toBe('adjustmentsHistory');
      expect(await prisma.baseClient.contractAdjustment.count({ where: { contractId: contract.id, periodNumber: 2 } })).toBe(1);
    });

    it('CP-2581 — el importador y el cierre del contrato que se cruzan: la recarga espera el bloqueo, ve el contrato cerrado y no lo reabre', async () => {
      const ctx = await context('imp-cruce');
      await batch(ctx, row()).expect(201);
      const contract = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
      const res = await holding(
        contract.id,
        async (tx) => {
          await tx.contract.update({ where: { id: contract.id }, data: { status: 'Vencido', isActive: false, closedAt: new Date() } });
        },
        async (release) => mustWait(release, batch(ctx, row())),
      );
      expect(errorOf(res).code).toBe('CONTRACT_NOT_DRAFT');
      expect((await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } })).status).toBe('Vencido');
    });

    /** Cuántas conexiones esperan un bloqueo mientras ejecutan algo sobre `contracts`. */
    const waitingOnContracts = async () => {
      const rows = await prisma.baseClient.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint AS n FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock' AND query ILIKE '%contracts%'`;
      return Number(rows[0]?.n ?? 0);
    };
    const untilWaiting = async () => {
      for (let i = 0; i < 100; i++) {
        if ((await waitingOnContracts()) > 0) return;
        await sleep(100);
      }
      throw new Error('el lote no llegó a esperar un bloqueo sobre contracts');
    };

    const importPayload = (atomic: boolean, dryRun: boolean, contracts: Record<string, unknown>[]) => ({
      dryRun,
      atomic,
      persons: [
        { externalRef: 'P-LOC', firstName: 'Luz', lastName: 'Locadora', dni: '10000001', roles: ['Propietario'] },
        { externalRef: 'P-INQ', firstName: 'Ines', lastName: 'Inquilina', dni: '20000001', roles: ['Inquilino'] },
      ],
      properties: [{ externalRef: 'U-1', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'Cordoba', owners: [{ personExternalRef: 'P-LOC', sharePct: 100 }] }],
      contracts,
    });

    it('CP-2694 — un lote todo o nada que da de alta un contrato y corrige otro de la misma propiedad toma primero todos los contratos y después la propiedad: quien retiene el contrato pide la propiedad y la obtiene, sin interbloqueo', async () => {
      const ctx = await context('imp-orden');
      const later = row({ externalRef: 'C-2', startDate: '2029-01-01', endDate: '2030-12-31', rentAmount: 120000, initialRent: 120000, adjustmentsHistory: undefined });
      const send = (atomic: boolean, contracts: Record<string, unknown>[]) =>
        http().post('/api/import/batches').set(ctx.auth).send(importPayload(atomic, false, contracts));
      await send(false, [later]).expect(201);
      const target = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-2' } });
      const property = await prisma.baseClient.property.findFirstOrThrow({ where: { externalRef: 'U-1' } });

      // (a) una transacción retiene el contrato C-2; (b) se lanza el lote [C-1 nuevo en la propiedad, C-2 existente];
      // (c) se espera a ver al lote esperando un bloqueo sobre `contracts`; (d) la retenedora pide la propiedad.
      // Sin tomar todos los contratos al principio, el lote ya tiene la propiedad en ese momento y se cruzan (40P01 o timeout).
      let batch!: PromiseLike<request.Response>;
      let outcome: { ok: boolean; error?: string } = { ok: false };
      const retainer = prisma.baseClient
        .$transaction(
          async (tx: any) => {
            await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${target.id} FOR UPDATE`;
            // C-1 con su fin real decidido: un activo sin fin real ocuparía sin fin y C-2 no entraría (ADR-0023).
            batch = Promise.resolve(send(true, [row({ actualEndDate: '2028-12-31' }), later]));
            await untilWaiting();
            await tx.$queryRaw`SELECT set_config('lock_timeout', '3000ms', true)`;
            try {
              await tx.$queryRaw`SELECT id FROM properties WHERE id = ${property.id} FOR UPDATE`;
              outcome = { ok: true };
            } catch (err) {
              outcome = { ok: false, error: String((err as Error).message).slice(0, 160) };
              throw err;
            }
          },
          { timeout: 60_000, maxWait: 30_000 },
        )
        .catch(() => undefined);
      await retainer;
      const imported = await batch;
      expect(outcome).toEqual({ ok: true });
      expect(imported.status).toBe(201);
      expect(imported.body.status).toBe('Completado');
    });

    it('CP-2699 — el ensayo (dryRun) de un lote no toma ningún bloqueo: con el contrato retenido por otra transacción responde igual y no falla con CONTRACT_BUSY', async () => {
      const ctx = await context('imp-ensayo');
      const later = row({ externalRef: 'C-2', startDate: '2029-01-01', endDate: '2030-12-31', rentAmount: 120000, initialRent: 120000, adjustmentsHistory: undefined });
      await http().post('/api/import/batches').set(ctx.auth).send(importPayload(false, false, [later])).expect(201);
      const target = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-2' } });
      const previous = process.env.CONTRACT_LOCK_TIMEOUT_MS;
      process.env.CONTRACT_LOCK_TIMEOUT_MS = '1200';
      try {
        const res = await holding(
          target.id,
          async () => undefined,
          async () => http().post('/api/import/batches').set(ctx.auth).send(importPayload(true, true, [row(), later])),
        );
        expect(res.status).toBe(201);
        expect(res.body.status).toBe('Validado');
        expect(JSON.stringify(res.body)).not.toContain('CONTRACT_BUSY');
      } finally {
        if (previous === undefined) delete process.env.CONTRACT_LOCK_TIMEOUT_MS;
        else process.env.CONTRACT_LOCK_TIMEOUT_MS = previous;
      }
      // Y no dejó nada: ni C-1 ni cambios en C-2.
      expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-1' } })).toBe(0);
    });
  });

  // ─── Cruces con barrera: la otra operación escribe dentro del bloqueo retenido ───

  describe('cruces con barrera', () => {
    it('CP-2577 — aplicar un ajuste y rescindir: si la rescisión gana el bloqueo, el ajuste responde 409 y el alquiler no cambia', async () => {
      const ctx = await context('b-ajuste');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const schedule = (await prisma.baseClient.adjustmentSchedule.findFirst({ where: { contractId: active.id, status: 'Pending' }, orderBy: { periodNumber: 'asc' } }))!;
      const calculated = (await post(ctx, `contracts/${active.id}/adjustments/calculate`, { scheduleId: schedule.id }).expect(201)).body;
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contract.update({ where: { id: active.id }, data: { status: 'Rescindido', isActive: false, closedAt: new Date() } });
          await tx.adjustmentSchedule.updateMany({ where: { contractId: active.id, status: 'Pending' }, data: { status: 'Skipped' } });
        },
        async (release) => mustWait(release, post(ctx, `contracts/${active.id}/adjustments/${calculated.id}/apply`)),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_CLOSED');
      expect(Number((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.rentAmount)).toBe(100000);
    });

    it('CP-2578 — calcular un ajuste y acortar el fin: si el cronograma ya se rehízo, el cálculo responde 404 y no deja un ajuste huérfano', async () => {
      const ctx = await context('b-calculo');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const schedule = (await prisma.baseClient.adjustmentSchedule.findFirst({ where: { contractId: active.id, status: 'Pending' }, orderBy: { periodNumber: 'asc' } }))!;
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.adjustmentSchedule.deleteMany({ where: { contractId: active.id, status: 'Pending' } });
        },
        async (release) => mustWait(release, post(ctx, `contracts/${active.id}/adjustments/calculate`, { scheduleId: schedule.id })),
      );
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('SCHEDULE_NOT_FOUND');
      expect(await prisma.baseClient.contractAdjustment.count({ where: { contractId: active.id } })).toBe(0);
    });

    it('CP-2579 — quitar al inquilino y activar: si la activación ganó el bloqueo, quitarlo responde 409', async () => {
      const ctx = await context('b-inquilino');
      const draft = await create(ctx);
      const tenantRow = (await prisma.baseClient.contractPerson.findFirstOrThrow({ where: { contractId: draft.id, role: 'Inquilino' } }));
      const res = await holding(
        draft.id,
        async (tx) => {
          await tx.contract.update({ where: { id: draft.id }, data: { status: 'Activo', isActive: true } });
        },
        async (release) => mustWait(release, http().delete(`/api/contracts/${draft.id}/persons/${tenantRow.id}`).set(ctx.auth)),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_NOT_DRAFT');
      expect(await prisma.baseClient.contractPerson.count({ where: { contractId: draft.id, role: 'Inquilino' } })).toBe(1);
    });

    it('CP-2580 — renovar y rescindir: si la rescisión ganó el bloqueo, la renovación responde 409 y no agrega período', async () => {
      const ctx = await context('b-renovar');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contract.update({ where: { id: active.id }, data: { status: 'Rescindido', isActive: false, closedAt: new Date() } });
        },
        async (release) => mustWait(release, post(ctx, `contracts/${active.id}/renew`, { start: '2028-01-02', end: '2029-01-01', rent: '150000' })),
      );
      expect(res.status).toBe(409);
      expect(await prisma.baseClient.contractPeriod.count({ where: { contractId: active.id } })).toBe(1);
    });

    it('CP-2582 — una regla de cargos y un cambio de propiedad que se cruzan: la regla de la propiedad anterior se rechaza', async () => {
      const ctx = await context('b-regla');
      const draft = await create(ctx);
      const other = await ctx.mkProperty('Depto B', 'Calle B');
      const service = (
        await post(ctx, 'services', { propertyId: ctx.property.id, serviceType: 'Electricidad', providerName: 'Ente', amount: 10000, dueDay: 10 }).expect(201)
      ).body;
      const res = await holding(
        draft.id,
        async (tx) => {
          await tx.contract.update({ where: { id: draft.id }, data: { propertyId: other.id } });
        },
        async (release) =>
          mustWait(release, post(ctx, `contracts/${draft.id}/charge-rules`, { serviceId: service.id, payer: 'Inmobiliaria', validFrom: '2026-01-01' })),
      );
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('SERVICE_NOT_APPLICABLE');
      expect(await prisma.baseClient.contractChargeRule.count({ where: { contractId: draft.id } })).toBe(0);
    });

    it('CP-2583 — un honorario y el PATCH de alquiler que se cruzan: si el honorario ganó el bloqueo, el PATCH responde 409 CONTRACT_HAS_MOVEMENTS', async () => {
      const ctx = await context('b-honorario');
      const draft = await create(ctx);
      const res = await holding(
        draft.id,
        async (tx) => {
          await tx.fee.create({
            data: { tenantId: ctx.tenantId, kind: 'AltaAlquiler', contractId: draft.id, payerPersonId: ctx.tenant.id, payerRole: 'Inquilino', basis: 'TotalContrato', pct: '5', baseAmount: '2400000', netAmount: '120000', total: '120000', currency: 'ARS', installments: 1 },
          });
        },
        async (release) => mustWait(release, patch(ctx, draft.id, { rentAmount: '120000.00' })),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_HAS_MOVEMENTS');
      expect(Number((await prisma.baseClient.contract.findUnique({ where: { id: draft.id } }))!.rentAmount)).toBe(100000);
    });

    it('CP-2584 — un cargo y el PATCH de moneda que se cruzan: si el cargo ganó el bloqueo, el PATCH responde 409 CONTRACT_HAS_MOVEMENTS', async () => {
      const ctx = await context('b-cargo');
      const draft = await create(ctx);
      const res = await holding(
        draft.id,
        async (tx) => {
          await tx.pendingCharge.create({
            data: { tenantId: ctx.tenantId, propertyId: ctx.property.id, contractId: draft.id, chargedTo: 'Inquilino', kind: 'Reparacion', description: 'Cerradura', amount: '5000', incurredAt: new Date('2026-06-01') },
          });
        },
        async (release) => mustWait(release, patch(ctx, draft.id, { rentCurrency: 'USD' })),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_HAS_MOVEMENTS');
      expect((await prisma.baseClient.contract.findUnique({ where: { id: draft.id } }))!.rentCurrency).toBe('ARS');
    });

    it('CP-2585 — registrar la entrega y una liquidación en borrador que se cruzan: si el borrador ganó el bloqueo, la entrega responde 409', async () => {
      const ctx = await context('b-entrega-borrador');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.liquidacion.create({
            data: { tenantId: ctx.tenantId, contractId: active.id, period: new Date('2026-11-01'), dueDate: new Date('2026-11-10'), subtotal: '100000', total: '100000' },
          });
        },
        async (release) => mustWait(release, post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-10-20' })),
      );
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.status).toBe('Activo');
    });

    it('CP-2586 — generar liquidaciones y registrar la entrega que se cruzan: si la entrega ganó el bloqueo, no se genera el mes posterior', async () => {
      const ctx = await context('b-generar');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contract.update({
            where: { id: active.id },
            data: { status: 'Vencido', isActive: false, closedAt: new Date(), actualEndDate: new Date('2026-10-20') },
          });
        },
        async (release) => mustWait(release, post(ctx, 'liquidaciones/generate', { month: 11, year: 2026 })),
      );
      expect(res.status).toBe(201);
      expect(await prisma.baseClient.liquidacion.count({ where: { contractId: active.id } })).toBe(0);
    });

    it('CP-2587 — mover el inicio de un borrador a una fecha donde el mismo servicio ya tiene otra regla de cargos responde 409 CHARGE_RULE_EXISTS', async () => {
      const ctx = await context('regla-inicio');
      const draft = await create(ctx);
      const service = (
        await post(ctx, 'services', { propertyId: ctx.property.id, serviceType: 'Electricidad', providerName: 'Ente', amount: 10000, dueDay: 10 }).expect(201)
      ).body;
      await post(ctx, `contracts/${draft.id}/charge-rules`, { serviceId: service.id, payer: 'Inmobiliaria', validFrom: '2026-01-01' }).expect(201);
      await prisma.baseClient.contractChargeRule.create({
        data: { tenantId: ctx.tenantId, contractId: draft.id, serviceId: service.id, payer: 'Inquilino', validFrom: new Date('2025-11-01') },
      });
      const res = await patch(ctx, draft.id, { startDate: '2025-11-01' });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CHARGE_RULE_EXISTS');
    });
  });

  // ─── Integración con la eliminación lógica (ADR-0020) ───

  describe('lo eliminado y el bloqueo del contrato', () => {
    const softDelete = async (table: 'persons' | 'properties', id: string) => {
      await prisma.baseClient.$executeRawUnsafe(`UPDATE ${table} SET "deletedAt" = now(), "isActive" = false WHERE id = $1`, id);
    };

    it('CP-2591 — registrar la entrega, rescindir, archivar y deshacer una prórroga funcionan sobre un contrato cuyo inquilino, locador y propiedad se eliminaron', async () => {
      const ctx = await context('existente-eliminado');
      const sets: Array<{ property: any; owner: any; tenant: any }> = [{ property: ctx.property, owner: ctx.owner, tenant: ctx.tenant }];
      for (let i = 0; i < 3; i++) {
        sets.push({
          property: await ctx.mkProperty(`Depto ${i}`, `Calle ${i}`),
          owner: await ctx.mkPerson(`Locador${i}`, PersonRole.Propietario),
          tenant: await ctx.mkPerson(`Inquilino${i}`, PersonRole.Inquilino),
        });
      }
      const mk = (set: (typeof sets)[number]) =>
        create(ctx, {
          status: ContractStatus.Activo,
          propertyId: set.property.id,
          persons: [
            { personId: set.owner.id, role: PersonRole.Propietario },
            { personId: set.tenant.id, role: PersonRole.Inquilino },
          ],
        });
      const [c1, c2, c3, c4] = [await mk(sets[0]), await mk(sets[1]), await mk(sets[2]), await mk(sets[3])];
      await post(ctx, `contracts/${c4.id}/oral-extension`, { until: '2028-06-30', note: 'Por error' }).expect(201);
      for (const set of sets) {
        await softDelete('persons', set.tenant.id);
        await softDelete('persons', set.owner.id);
        await softDelete('properties', set.property.id);
      }

      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c1.id } })).status).toBe('Vencido');
      await post(ctx, `contracts/${c2.id}/terminate`, { reason: 'Mutuo acuerdo', terminationDate: '2026-11-15' }).expect(201);
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe('Rescindido');
      // Archivar: el contrato rescindido pasa a archivado aunque su propiedad y sus partes estén eliminadas.
      await patch(ctx, c2.id, { status: ContractStatus.Archivado }).expect(200);
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe('Archivado');
      await post(ctx, `contracts/${c3.id}/handover`, { deliveredAt: '2026-11-20' }).expect(201);
      await post(ctx, `contracts/${c4.id}/oral-extension/undo`).expect(201);
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c4.id } })).actualEndDate).toBeNull();
    });

    it('CP-2592 — una baja de persona que retiene su fila y el alta de un locador con esa persona no se interbloquean: el alta espera con el contrato bloqueado, responde 409 y nunca 500', async () => {
      const ctx = await context('baja-cruzada');
      const draft = await create(ctx);
      const extra = await ctx.mkPerson('Nuevo', PersonRole.Propietario);
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      // Como la baja de la API: la fila de la persona con FOR UPDATE y la baja escrita, sin confirmar todavía.
      const remover = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM persons WHERE id = ${extra.id} FOR UPDATE`;
          await tx.$executeRaw`UPDATE persons SET "deletedAt" = now(), "isActive" = false WHERE id = ${extra.id}`;
          locked();
          await released;
        },
        { timeout: 60_000, maxWait: 30_000 },
      );
      await gotLock;
      let res: request.Response;
      try {
        const lessor = http().post(`/api/contracts/${draft.id}/lessors`).set(ctx.auth).send({ personId: extra.id, capacity: 'Propietario', payoutPct: '10.00' });
        res = await mustWait(release, lessor);
      } finally {
        release();
        await remover;
      }
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toMatch(/PERSON_INACTIVE|CONTRACT_BUSY/);
      // La baja no necesita el bloqueo del contrato: otra escritura del mismo contrato no queda trabada detrás.
      await patch(ctx, draft.id, { notes: 'sigue editable' }).expect(200);
    });
  });

  // ─── Cuarta revisión: entrega con la fecha real, deshacer, portal y cruces ───

  describe('cuarta revisión', () => {
    const generate = (ctx: Ctx, month: number, year = 2026) => post(ctx, 'liquidaciones/generate', { month, year }).expect(201);
    const dropSettlements = async (where: Record<string, unknown>) => {
      await prisma.baseClient.liquidacionLineItem.deleteMany({ where: { liquidacion: where } });
      await rawPrisma().liquidacion.deleteMany({ where });
    };
    const novDraft = async (ctx: Ctx, contractId: string) => prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId, period: new Date('2026-11-01') } });
    /** Un contrato que arranca en octubre no tiene ajustes por aplicar en noviembre: la generación solo lee y crea. */
    const october = (ctx: Ctx, overrides: Record<string, unknown> = {}) =>
      create(ctx, { status: ContractStatus.Activo, startDate: '2026-10-01', endDate: '2028-10-01', adjustmentPeriod: AdjustmentPeriod.Semestral, ...overrides });

    it('CP-2662 — con un borrador del mes de la entrega, la entrega lo recalcula prorrateado; con borradores de meses posteriores responde 409 con la lista', async () => {
      const ctx = await context('e1-borrador');
      const active = await october(ctx);
      await generate(ctx, 11);
      expect(Number((await novDraft(ctx, active.id)).total)).toBe(100000);

      await generate(ctx, 12);
      const later = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(409);
      expect(later.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect(later.body.settlements).toHaveLength(1);
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.status).toBe('Activo');
      await dropSettlements({ contractId: active.id, period: new Date('2026-12-01') });

      const res = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      expect(res.body.handover.recalculatedPeriods).toEqual(['2026-11']);
      expect(Number((await novDraft(ctx, active.id)).total)).toBe(50000);
    });

    it('CP-2662 — con el mes de la entrega ya emitido por el mes completo, la entrega acepta la fecha real, no lo toca y lo informa; antes del comienzo de ese período, no', async () => {
      const ctx = await context('e1-emitida');
      const active = await october(ctx);
      await generate(ctx, 11);
      const draft = await novDraft(ctx, active.id);
      await prisma.baseClient.liquidacion.update({ where: { id: draft.id }, data: { status: 'Enviada', sentAt: new Date() } });

      const early = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-10-31' }).expect(409);
      expect(early.body).toMatchObject({ error: 'HANDOVER_TOO_EARLY', minimum: '2026-11-01' });
      const res = await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-10' }).expect(201);
      expect(res.body.handover.settledMonth).toMatchObject({ liquidacionId: draft.id, period: '2026-11-01', status: 'Enviada' });
      const after = await novDraft(ctx, active.id);
      expect(after).toMatchObject({ status: 'Enviada' });
      expect(Number(after.total)).toBe(100000);
      const audit = (await prisma.baseClient.auditLog.findMany({ where: { entity: 'Contract', entityId: active.id } })).map((a) => a.changes as any).find((c) => c?.operation === 'handover');
      expect(audit.fullMonthSettlement).toMatchObject({ liquidacionId: draft.id });
    });

    it('CP-2663 — la generación del mes y la entrega que se cruzan: la generación relee el fin real tras el bloqueo y prorratea', async () => {
      const ctx = await context('e1-carrera');
      const active = await october(ctx);
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contract.update({ where: { id: active.id }, data: { actualEndDate: new Date('2026-11-15'), status: 'Vencido', isActive: false, closedAt: new Date() } });
        },
        async (release) => mustWait(release, generate(ctx, 11)),
      );
      expect(res.status).toBe(201);
      expect(Number((await novDraft(ctx, active.id)).total)).toBe(50000);
    });

    it('CP-2664 — entregar y deshacer deja el contrato exactamente como estaba (estado, fin real, cierre, cronograma, seguimiento, propiedad y borrador); con liquidaciones generadas después o con otro alquiler, no se deshace', async () => {
      const ctx = await context('e2-ida-vuelta');
      const active = await october(ctx);
      await prisma.baseClient.contractFollowUp.create({ data: { tenantId: ctx.tenantId, contractId: active.id, kind: 'Renovacion', dueDate: new Date('2028-10-01') } });
      await generate(ctx, 11);
      const snapshot = async () => ({
        contract: await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id }, select: { status: true, isActive: true, actualEndDate: true, closedAt: true } }),
        schedule: (await prisma.baseClient.adjustmentSchedule.findMany({ where: { contractId: active.id }, orderBy: { periodNumber: 'asc' }, select: { id: true, status: true, nextAdjustmentDate: true } })),
        followUps: await prisma.baseClient.contractFollowUp.findMany({ where: { contractId: active.id }, select: { id: true, status: true, outcome: true, closedAt: true } }),
        property: (await prisma.baseClient.propertyOperation.findFirst({ where: { propertyId: ctx.property.id, operationType: 'Alquiler' } }))!.state,
        draft: Number((await novDraft(ctx, active.id)).total),
      });
      const before = await snapshot();
      expect(before.contract).toMatchObject({ status: 'Activo', isActive: true, closedAt: null });
      expect(before.schedule.some((r) => r.status === 'Pending')).toBe(true);

      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas-undo-handover@entrega.test');
      await http().post(`/api/contracts/${active.id}/handover/undo`).set(ventas).expect(403);
      expect((await post(ctx, `contracts/${active.id}/handover/undo`).expect(409)).body.error).toBe('NO_HANDOVER');

      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      const closed = await snapshot();
      expect(closed.contract).toMatchObject({ status: 'Vencido', isActive: false });
      expect(closed.draft).toBe(50000);
      await post(ctx, `contracts/${active.id}/handover/undo`).expect(201);
      expect(await snapshot()).toEqual(before);
      expect((await post(ctx, `contracts/${active.id}/handover/undo`).expect(409)).body.error).toBe('NO_HANDOVER');

      // Con una liquidación generada después de la entrega ya no se deshace.
      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-20' }).expect(201);
      await dropSettlements({ contractId: active.id });
      await generate(ctx, 11);
      expect((await post(ctx, `contracts/${active.id}/handover/undo`).expect(409)).body.error).toBe('HANDOVER_HAS_SETTLEMENTS');
    });

    it('CP-2664 — no se deshace la entrega si otro alquiler ocupa la propiedad', async () => {
      const ctx = await context('e2-superpuesto');
      const active = await october(ctx);
      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      const tenant2 = await ctx.mkPerson('Otro inquilino', PersonRole.Inquilino);
      await create(ctx, {
        status: ContractStatus.Activo,
        startDate: '2026-12-01',
        endDate: '2028-12-01',
        persons: [
          { personId: ctx.owner.id, role: PersonRole.Propietario },
          { personId: tenant2.id, role: PersonRole.Inquilino },
        ],
      });
      const res = await post(ctx, `contracts/${active.id}/handover/undo`);
      expect([400, 409]).toContain(res.status);
      expect(res.body.error).toBeDefined();
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.status).toBe('Vencido');
    });

    it('CP-2665 — deshacer la prórroga que reactivó un contrato vencido lo devuelve a Vencido con su fecha de cierre, libera la propiedad y reabre el seguimiento que cerró', async () => {
      const ctx = await context('e4-reactivado');
      const active = await october(ctx);
      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      const closedAt = (await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } })).closedAt!;
      const followUp = await prisma.baseClient.contractFollowUp.create({ data: { tenantId: ctx.tenantId, contractId: active.id, kind: 'Renovacion', dueDate: new Date('2026-11-16') } });

      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2027-03-31', note: 'Vuelve a quedarse' }).expect(201);
      expect(await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ status: 'Activo', isActive: true, closedAt: null });
      expect((await prisma.baseClient.contractFollowUp.findUniqueOrThrow({ where: { id: followUp.id } })).status).toBe('Cerrado');

      await post(ctx, `contracts/${active.id}/oral-extension/undo`).expect(201);
      const row = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } });
      expect(row).toMatchObject({ status: 'Vencido', isActive: false });
      expect(row.closedAt!.toISOString()).toBe(closedAt.toISOString());
      expect(row.actualEndDate!.toISOString().slice(0, 10)).toBe('2026-11-15');
      expect((await prisma.baseClient.contractFollowUp.findUniqueOrThrow({ where: { id: followUp.id } })).status).toBe('Abierto');
      const op = await prisma.baseClient.propertyOperation.findFirst({ where: { propertyId: ctx.property.id, operationType: 'Alquiler' } });
      expect(op!.state).not.toBe('Alquilado');
      expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: active.id, status: 'Pending' } })).toBe(0);
    });

    it('CP-2667 — un Vencido heredado por importación (sin decisión) se entrega con «Registrar entrega»', async () => {
      const ctx = await context('e5-entrega');
      await http()
        .post('/api/import/batches')
        .set(ctx.auth)
        .send({
          dryRun: false,
          persons: [
            { externalRef: 'P-LOC', firstName: 'Luz', lastName: 'Locadora', dni: '10000001', roles: ['Propietario'] },
            { externalRef: 'P-INQ', firstName: 'Ines', lastName: 'Inquilina', dni: '20000001', roles: ['Inquilino'] },
          ],
          properties: [{ externalRef: 'U-1', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'Cordoba', owners: [{ personExternalRef: 'P-LOC', sharePct: 100 }] }],
          contracts: [
            {
              externalRef: 'C-V',
              propertyExternalRef: 'U-1',
              status: 'Vencido',
              startDate: '2025-01-01',
              endDate: '2026-06-30',
              rentAmount: 90000,
              currency: 'ARS',
              initialRent: 90000,
              tenants: ['P-INQ'],
              lessors: [{ personExternalRef: 'P-LOC', payoutPct: 100 }],
              terms: { adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral', dueDay: 10 },
              commission: { type: 'FixedPercent', percentage: 7, adminFee: 0 },
            },
          ],
        })
        .expect(201);
      const imported = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-V' } });
      expect(imported).toMatchObject({ status: 'Vencido', isActive: true, closedAt: null });
      await post(ctx, `contracts/${imported.id}/handover`, { deliveredAt: '2026-07-15' }).expect(201);
      const closed = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: imported.id } });
      expect(closed).toMatchObject({ status: 'Vencido', isActive: false });
      expect(closed.closedAt).not.toBeNull();
    });

    it('CP-2668 — el egreso toma el bloqueo del contrato: espera al depósito que se da de alta a la vez, usa su moneda y, si la espera supera el máximo, responde 409 CONTRACT_BUSY', async () => {
      const ctx = await context('e6-egreso');
      const active = await october(ctx);
      const moveOut = () => post(ctx, `contracts/${active.id}/move-out`, { date: '2026-11-15', items: [] });
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contractDeposit.create({
            data: { tenantId: ctx.tenantId, contractId: active.id, amount: '1000', currency: 'USD', heldBy: 'Inmobiliaria', refundRule: 'MismaMoneda' },
          });
        },
        async (release) => mustWait(release, moveOut()),
      );
      expect(res.status).toBe(201);
      expect(res.body.currency).toBe('USD');
      await prisma.baseClient.moveOutSettlement.deleteMany({ where: { contractId: active.id } });
      const [busy] = await holdPastTimeout(active.id, () => [moveOut()]);
      expect(busy.status).toBe(409);
      expect(busy.body.error).toBe('CONTRACT_BUSY');
    });

    it('CP-2669 — la comisión y el PATCH de moneda que se cruzan: la comisión espera y toma la moneda con que quedó el contrato', async () => {
      const ctx = await context('e6-comision');
      const draft = await create(ctx);
      const res = await holding(
        draft.id,
        async (tx) => {
          await tx.contract.update({ where: { id: draft.id }, data: { rentCurrency: 'USD' } });
        },
        async (release) => mustWait(release, post(ctx, `contracts/${draft.id}/commission`, { type: 'FixedPercent', percentage: '7' })),
      );
      expect(res.status).toBe(201);
      expect(res.body.currency).toBe('USD');
    });

    it('CP-2670 — el cargo de una reparación toma el bloqueo como primer paso y con el envoltorio común: una espera mayor al máximo responde 409 CONTRACT_BUSY, no 500, y el ticket no queda imputado', async () => {
      const ctx = await context('e6-reparacion');
      const active = await october(ctx);
      const provider = (await post(ctx, 'providers', { firstName: 'Carlos', lastName: 'Plomero', rubros: ['Plomería'], coverageZones: ['CABA'] }).expect(201)).body;
      const caja = (await post(ctx, 'financial-accounts', { kind: 'Caja', name: 'Caja ARS', currency: 'ARS' }).expect(201)).body;
      const ticket = (await post(ctx, 'tickets', { propertyId: ctx.property.id, title: 'Pérdida en la cocina' }).expect(201)).body;
      await prisma.baseClient.ticket.update({
        where: { id: ticket.id },
        data: { status: 'TrabajoRealizado', providerId: provider.id, costAmount: '80000', costCurrency: 'ARS', contractId: active.id },
      });
      await prisma.baseClient.cashMovement.create({
        data: {
          tenantId: ctx.tenantId,
          accountId: caja.id,
          date: new Date('2026-11-10'),
          direction: 'Out',
          amount: '80000',
          currency: 'ARS',
          category: 'PagoProveedor',
          counterpartyId: provider.id,
          contractId: active.id,
          sourceType: 'Ticket',
          sourceId: ticket.id,
        },
      });
      const [busy] = await holdPastTimeout(active.id, () => [post(ctx, `tickets/${ticket.id}/impute`, { chargedTo: 'Inquilino' })]);
      expect(busy.status).toBe(409);
      expect(busy.body.error).toBe('CONTRACT_BUSY');
      expect((await prisma.baseClient.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).imputedAt).toBeNull();
      await post(ctx, `tickets/${ticket.id}/impute`, { chargedTo: 'Inquilino' }).expect(200);
    });

    it('CP-2671 — el proceso de seguimientos y la entrega (o la prórroga) que se cruzan: el proceso espera, relee y no abre el seguimiento de un contrato cerrado ni con otro fin', async () => {
      const scheduler = app.get(FollowUpsScheduler);
      for (const write of ['handover', 'extension'] as const) {
        const ctx = await context(`e6-seguimiento-${write}`);
        const soon = await create(ctx, { status: ContractStatus.Activo, startDate: '2026-01-01', endDate: '2026-12-15', adjustmentPeriod: AdjustmentPeriod.Anual });
        await holding(
          soon.id,
          async (tx) => {
            await tx.contract.update({
              where: { id: soon.id },
              data:
                write === 'handover'
                  ? { actualEndDate: new Date('2026-11-20'), status: 'Vencido', isActive: false, closedAt: new Date() }
                  : { actualEndDate: new Date('2027-06-30') },
            });
          },
          async (release) => mustWait(release, scheduler.openForAllTenants()),
        );
        const wrong = await prisma.baseClient.contractFollowUp.findMany({ where: { contractId: soon.id, status: 'Abierto' } });
        expect(wrong.filter((f) => write === 'handover' || f.dueDate.toISOString().slice(0, 10) === '2026-12-15')).toEqual([]);
      }
    });

    it('CP-2672 — deshacer una prórroga y la generación que se cruzan: la generación relee el fin tras el bloqueo y no liquida el mes que quedó fuera del plazo', async () => {
      const ctx = await context('e6-undo-generacion');
      const active = await create(ctx, { status: ContractStatus.Activo, startDate: '2026-06-01', endDate: '2026-08-31', adjustmentPeriod: AdjustmentPeriod.Anual });
      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2026-10-20', note: 'Primera' }).expect(201);
      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2027-02-28', note: 'Segunda' }).expect(201);
      // La segunda prórroga se deshace mientras se genera noviembre: el fin vuelve al 20/10 y noviembre queda fuera.
      const res = await holding(
        active.id,
        async (tx) => {
          await tx.contract.update({ where: { id: active.id }, data: { actualEndDate: new Date('2026-10-20') } });
        },
        async (release) => mustWait(release, generate(ctx, 11)),
      );
      expect(res.status).toBe(201);
      expect(await prisma.baseClient.liquidacion.count({ where: { contractId: active.id, period: new Date('2026-11-01') } })).toBe(0);
    });

    it('CP-2673 — un envío programado para un locador eliminado se rechaza al crearlo (400 REPORT_FILTERS_INVALID); para uno vigente se crea', async () => {
      const ctx = await context('e-envio-eliminado');
      const body = (ownerId: string) => ({ reportType: 'ownerStatement', frequency: 'monthly', recipients: ['e-envio-eliminado@entrega.test'], format: 'excel', filters: { ownerId } });
      await post(ctx, 'report-schedules', body(ctx.owner.id)).expect(201);
      await prisma.baseClient.$executeRawUnsafe('UPDATE persons SET "deletedAt" = now(), "isActive" = false WHERE id = $1', ctx.owner.id);
      const res = await post(ctx, 'report-schedules', body(ctx.owner.id)).expect(400);
      expect(res.body.error).toBe('REPORT_FILTERS_INVALID');
      expect(res.body.fields).toEqual(['ownerId']);
    });

    // ─── Orden de bloqueos: contrato → propiedad → personas → liquidación ───

    /** Retiene la fila de la propiedad (como la ocupación de otro contrato) mientras `launch` lanza los pedidos; los suelta juntos. */
    async function holdingProperty<T>(propertyId: string, launch: () => PromiseLike<T>[]): Promise<T[]> {
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`;
          locked();
          await released;
        },
        { timeout: 60_000, maxWait: 30_000 },
      );
      await gotLock;
      try {
        const pending = launch().map((r) => Promise.resolve(r));
        await sleep(900);
        release();
        return await Promise.all(pending);
      } finally {
        release();
        await holder;
      }
    }

    it('CP-2690 — activar un contrato y registrar la entrega de otro de la misma propiedad, con la propiedad retenida, no se interbloquean: los dos terminan en 2xx o 409, nunca 500', async () => {
      const ctx = await context('orden-activar-entregar');
      const first = await create(ctx, { status: ContractStatus.Activo, startDate: '2026-10-01', endDate: '2027-03-31', adjustmentPeriod: AdjustmentPeriod.Anual });
      const second = await create(ctx, { startDate: '2027-04-01', endDate: '2028-03-31', adjustmentPeriod: AdjustmentPeriod.Anual });
      const [handover, activate] = await holdingProperty(ctx.property.id, () => [
        post(ctx, `contracts/${first.id}/handover`, { deliveredAt: '2026-11-15' }),
        post(ctx, `contracts/${second.id}/activate`),
      ]);
      for (const res of [handover, activate]) expect([200, 201, 400, 409]).toContain(res.status);
      expect(handover.status).toBe(201);
      // Con la entrega registrada o no, el estado final es coherente: la propiedad está alquilada si y solo si algún contrato sigue activo.
      const active = await prisma.baseClient.contract.count({ where: { propertyId: ctx.property.id, status: 'Activo' } });
      const op = await prisma.baseClient.propertyOperation.findFirstOrThrow({ where: { propertyId: ctx.property.id, operationType: 'Alquiler' } });
      expect(op.state === 'Alquilado').toBe(active > 0);
    });

    it('CP-2691 — el alta de un contrato activo y la prórroga de otro de la misma propiedad que se pisan, con la propiedad retenida, no se interbloquean: gana uno y el otro responde 4xx', async () => {
      const ctx = await context('orden-alta-prorroga');
      const first = await create(ctx, { status: ContractStatus.Activo, startDate: '2026-01-01', endDate: '2026-12-31', adjustmentPeriod: AdjustmentPeriod.Anual });
      const body = {
        propertyId: ctx.property.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2027-01-01',
        endDate: '2028-01-01',
        rentAmount: '100000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.FixedPercent,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        customAdjustmentPct: '15.00',
        persons: [
          { personId: ctx.owner.id, role: PersonRole.Propietario },
          { personId: ctx.tenant.id, role: PersonRole.Inquilino },
        ],
        guarantees: [],
      };
      const [created, extended] = await holdingProperty(ctx.property.id, () => [
        post(ctx, 'contracts', body),
        post(ctx, `contracts/${first.id}/oral-extension`, { until: '2027-06-30', note: 'De palabra' }),
      ]);
      const statuses = [created.status, extended.status].sort();
      for (const status of statuses) expect(status).not.toBe(500);
      // Se pisan: exactamente uno de los dos se hizo.
      expect([created.status, extended.status].filter((x) => x === 201)).toHaveLength(1);
      expect([created.status, extended.status].filter((x) => x >= 400 && x < 500)).toHaveLength(1);
    });

    it('CP-2692 — la entrega y la rescisión de un alquiler (y de un temporario) dejan la propiedad libre y publicable; deshacer la entrega la vuelve a ocupar con el estado de su operación', async () => {
      const ctx = await context('estado-propiedad');
      const stateOf = async (type: string) =>
        (await prisma.baseClient.propertyOperation.findFirstOrThrow({ where: { propertyId: ctx.property.id, operationType: type as any } }));
      const manual = (opId: string, state: string) => http().patch(`/api/properties/${ctx.property.id}/operations/${opId}/state`).set(ctx.auth).send({ toState: state });

      for (const [contractType, operationType, busy] of [
        [ContractType.Alquiler, 'Alquiler', 'Alquilado'],
        [ContractType.AlquilerTemporario, 'Temporario', 'Ocupado'],
      ] as const) {
        const contract = await create(ctx, { status: ContractStatus.Activo, contractType, startDate: '2026-10-01', endDate: '2027-03-31', adjustmentPeriod: AdjustmentPeriod.Anual });
        expect((await stateOf(operationType)).state).toBe(busy);
        // Con un contrato activo, sacarla de ese estado a mano se rechaza.
        const op = await stateOf(operationType);
        expect((await manual(op.id, 'Disponible')).status).toBeGreaterThanOrEqual(400);

        await post(ctx, `contracts/${contract.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
        expect((await stateOf(operationType)).state).toBe('Disponible');
        // Libre y publicable: desde Disponible se la puede suspender y volver a publicar a mano.
        await manual(op.id, 'Suspendido').expect(200);
        await manual(op.id, 'Disponible').expect(200);

        await post(ctx, `contracts/${contract.id}/handover/undo`).expect(201);
        expect((await stateOf(operationType)).state).toBe(busy);

        // Sin las llaves la propiedad sigue ocupada (ADR-0023); con la entrega registrada queda libre.
        await post(ctx, `contracts/${contract.id}/terminate`, { reason: 'Rescisión de prueba' }).expect(201);
        expect((await stateOf(operationType)).state).toBe(busy);
        await post(ctx, `contracts/${contract.id}/handover`, { deliveredAt: '2026-11-20' }).expect(201);
        expect((await stateOf(operationType)).state).toBe('Disponible');
        await manual(op.id, 'Suspendido').expect(200);
        await manual(op.id, 'Disponible').expect(200);
      }
    });

    it('CP-2695 — deshacer la entrega se rechaza si la liquidación del mes de la entrega quedó prorrateada y ya no se edita (con la liquidación que lo impide); si sigue en borrador vuelve al mes entero', async () => {
      const ctx = await context('f1-mes-emitido');
      const active = await october(ctx);
      await generate(ctx, 11);
      await post(ctx, `contracts/${active.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      const draft = await novDraft(ctx, active.id);
      expect(Number(draft.total)).toBe(50000);

      // Emitida: ya no se edita y quedó por medio mes.
      await prisma.baseClient.liquidacion.update({ where: { id: draft.id }, data: { status: 'Enviada', sentAt: new Date() } });
      const rejected = await post(ctx, `contracts/${active.id}/handover/undo`).expect(409);
      expect(rejected.body.error).toBe('HANDOVER_MONTH_SETTLED');
      expect(rejected.body.settlement).toMatchObject({ id: draft.id, status: 'Enviada' });
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } })).status).toBe('Vencido');

      // Vuelta a borrador (por ejemplo, anulada y regenerada): se deshace y el mes vuelve entero.
      await prisma.baseClient.liquidacion.update({ where: { id: draft.id }, data: { status: 'Borrador', sentAt: null } });
      await post(ctx, `contracts/${active.id}/handover/undo`).expect(201);
      expect(Number((await novDraft(ctx, active.id)).total)).toBe(100000);
    });

    it('CP-2696 — deshacer una prórroga que reactivó un Vencido sin decisión lo restaura a ese mismo estado (activo, sin fecha de cierre), a la vista otra vez en Vencimientos', async () => {
      const ctx = await context('f6-sin-decision');
      const active = await october(ctx, { endDate: '2026-12-31' });
      // Heredado de una importación: vencido, activo y sin fecha de cierre.
      await prisma.baseClient.contract.update({ where: { id: active.id }, data: { status: 'Vencido', isActive: true, closedAt: null } });
      await post(ctx, `contracts/${active.id}/oral-extension`, { until: '2027-06-30', note: 'Sigue de palabra' }).expect(201);
      expect(await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ status: 'Activo', isActive: true });
      await post(ctx, `contracts/${active.id}/oral-extension/undo`).expect(201);
      const row = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: active.id } });
      expect(row).toMatchObject({ status: 'Vencido', isActive: true, closedAt: null });
      expect(row.actualEndDate).toBeNull();
    });
  });
});
