import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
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
 * Segunda revisión de la corrección de contratos (CP-2352 a CP-2376 y CP-2700 a CP-2704): el PATCH solo archiva, la prórroga solo por su
 * acción, el bloqueo del contrato como primer paso de cada escritura (con el cruce forzado: una transacción abierta
 * retiene el `FOR UPDATE`, el pedido lanzado tiene que ESPERAR) y las piezas derivadas del borrador.
 */
describe('Contratos: segunda revisión (e2e)', () => {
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

  async function context(prefix: string) {
    const user = await registerUser(app, {
      email: `${prefix}@revision.test`,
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
          .send({
            title,
            type: PropertyType.Departamento,
            street,
            number: '500',
            city: 'Buenos Aires',
            province: 'CABA',
            area: 60,
            rooms: 2,
            bedrooms: 1,
            bathrooms: 1,
            price: 200000,
            currency: 'ARS',
          })
          .expect(201)
      ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (
        await http()
          .post('/api/persons')
          .set(auth)
          .send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@revision.test` })
          .expect(201)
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

  const patch = (ctx: Ctx, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/contracts/${id}`).set(ctx.auth).send(body);

  async function asRole(ctx: Ctx, role: UserRole, email: string) {
    await createUserDirect(prisma, ctx.tenantId, { email, password: 'Password123!', role });
    const login = await loginUser(app, email, 'Password123!');
    return { Authorization: `Bearer ${login.accessToken}` };
  }

  /**
   * Retiene el `FOR UPDATE` de la fila del contrato desde otra conexión mientras corre `during`: un pedido que no
   * toma el bloqueo como primer paso termina antes de que se libere, y la prueba falla.
   */
  async function holdingLock<T>(contractId: string, during: (release: () => void) => Promise<T>): Promise<T> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const gotLock = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.baseClient.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${contractId} FOR UPDATE`;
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

  /** Lanza los pedidos, comprueba que NINGUNO terminó mientras el bloqueo seguía retenido, libera y espera los resultados. */
  async function mustWait(release: () => void, ...pending: Array<PromiseLike<request.Response>>) {
    const started = pending.map((p) => Promise.resolve(p).then((r) => ({ settled: true, r })));
    const early = await Promise.race([Promise.race(started), sleep(900).then(() => ({ settled: false, r: null }))]);
    expect(early.settled).toBe(false);
    release();
    return Promise.all(started.map((s) => s.then((x) => x.r as request.Response)));
  }

  // ─── N1 / N2: el PATCH no es un atajo ───

  describe('estado y prórroga solo por su acción', () => {
    it('CP-2701 — el PATCH solo archiva: rescindir va por terminate, Renovado y Vencido no se fijan a mano', async () => {
      const ctx = await context('estado');
      const active = await create(ctx, { status: ContractStatus.Activo });
      for (const [status, error] of [
        ['Rescindido', 'USE_TERMINATE'],
        ['Renovado', 'STATUS_CHANGE_NOT_ALLOWED'],
        ['Vencido', 'STATUS_CHANGE_NOT_ALLOWED'],
      ] as const) {
        const res = await patch(ctx, active.id, { status }).expect(409);
        expect(res.body.error).toBe(error);
      }
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.status).toBe('Activo');

      // Un borrador sí se archiva, y queda inactivo y con fecha de cierre.
      const draft = await create(ctx, { propertyId: (await ctx.mkProperty('Depto B', 'Calle B')).id });
      await patch(ctx, draft.id, { status: 'Archivado' }).expect(200);
      const archived = await prisma.baseClient.contract.findUnique({ where: { id: draft.id } });
      expect(archived).toMatchObject({ status: 'Archivado', isActive: false });
      expect(archived!.closedAt).not.toBeNull();
    });

    it('CP-2352 — rescindir es solo de gerencia y deja el contrato coherente: inactivo, sin cronograma pendiente, propiedad libre', async () => {
      const ctx = await context('rescindir');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas-rescindir@revision.test');
      await http().post(`/api/contracts/${active.id}/terminate`).set(ventas).expect(403);

      // Con las llaves devueltas en el mismo pedido la propiedad queda libre (sin ellas sigue ocupada: ADR-0023).
      await http().post(`/api/contracts/${active.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba', terminationDate: '2026-11-15', deliveredAt: '2026-11-15' }).expect(201);
      const row = await prisma.baseClient.contract.findUnique({ where: { id: active.id } });
      expect(row).toMatchObject({ status: 'Rescindido', isActive: false });
      expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: active.id, status: 'Pending' } })).toBe(0);
      const op = await prisma.baseClient.propertyOperation.findFirst({ where: { propertyId: ctx.property.id, operationType: 'Alquiler' } });
      expect(op!.state).not.toBe('Alquilado');
    });

    it('CP-2353 — actualEndDate no se carga por PATCH (ni Ventas ni gerencia) y la prórroga es solo de gerencia', async () => {
      const ctx = await context('prorroga');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const ventas = await asRole(ctx, UserRole.Ventas, 'ventas-prorroga@revision.test');

      for (const auth of [ventas, ctx.auth]) {
        const res = await http().patch(`/api/contracts/${active.id}`).set(auth).send({ actualEndDate: '2028-06-01' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('USE_DEDICATED_ENDPOINT');
      }
      await http().post(`/api/contracts/${active.id}/oral-extension`).set(ventas).send({ until: '2028-06-01', note: 'x' }).expect(403);
      await http().post(`/api/contracts/${active.id}/oral-extension`).set(ctx.auth).send({ until: '2028-06-01', note: 'Hablado' }).expect(201);
    });

    it('CP-2354 — la prórroga de un contrato vencido controla la superposición con otro alquiler de la propiedad', async () => {
      const ctx = await context('vencido');
      const old = await create(ctx, { status: ContractStatus.Activo, startDate: '2025-01-01', endDate: '2026-01-01' });
      // Un contrato vencido (dato heredado de una importación: ningún proceso lo pone) libera la propiedad y se activa otro contrato.
      await prisma.baseClient.contract.update({ where: { id: old.id }, data: { status: 'Vencido', isActive: false } });
      await prisma.baseClient.propertyOperation.updateMany({ where: { propertyId: ctx.property.id }, data: { state: 'Disponible' } });
      await create(ctx, { status: ContractStatus.Activo, startDate: '2026-02-01', endDate: '2028-02-01' });

      const res = await http()
        .post(`/api/contracts/${old.id}/oral-extension`)
        .set(ctx.auth)
        .send({ until: '2027-06-01', note: 'Hablado' })
        .expect(400);
      expect(res.body.error).toBe('CONTRACT_NOT_ACTIVATABLE');
      expect((await prisma.baseClient.contract.findUnique({ where: { id: old.id } }))!.status).toBe('Vencido');
    });

    it('CP-2355 — un contrato en curso no cambia su referencia externa por PATCH', async () => {
      const ctx = await context('extref');
      const active = await create(ctx, { status: ContractStatus.Activo, externalRef: 'EXT-A' });
      const res = await patch(ctx, active.id, { externalRef: 'EXT-B' }).expect(409);
      expect(res.body.error).toBe('CONTRACT_NOT_DRAFT');
      const draft = await create(ctx, { propertyId: (await ctx.mkProperty('Depto B', 'Calle B')).id });
      await patch(ctx, draft.id, { externalRef: 'EXT-C' }).expect(200);
    });
  });

  // ─── N4 / N11: bloqueo forzado ───

  describe('bloqueo del contrato como primer paso (cruce forzado)', () => {
    it('CP-2356 — el PATCH espera a quien retiene el bloqueo y recién entonces escribe', async () => {
      const ctx = await context('espera');
      const draft = await create(ctx);
      const [res] = await holdingLock(draft.id, async (release) =>
        mustWait(release, patch(ctx, draft.id, { notes: 'Escrita tras la espera' })),
      );
      expect(res.status).toBe(200);
      expect((await prisma.baseClient.contract.findUnique({ where: { id: draft.id } }))!.notes).toBe('Escrita tras la espera');
    });

    it('CP-2357 — dos PATCH que se cruzan dejan contrato, período y reglas con el mismo inicio', async () => {
      const ctx = await context('cruce');
      const draft = await create(ctx);
      const results = await holdingLock(draft.id, async (release) =>
        mustWait(release, patch(ctx, draft.id, { startDate: '2026-02-01' }), patch(ctx, draft.id, { startDate: '2026-04-01' })),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const contract = await prisma.baseClient.contract.findUnique({ where: { id: draft.id } });
      const period = await prisma.baseClient.contractPeriod.findFirst({ where: { contractId: draft.id, seq: 1 } });
      const terms = await prisma.baseClient.contractTermsVersion.findMany({ where: { contractId: draft.id } });
      expect(period!.startDate.toISOString()).toBe(contract!.startDate.toISOString());
      expect(terms).toHaveLength(1);
      expect(terms[0].validFrom.toISOString()).toBe(contract!.startDate.toISOString());
    });

    it('CP-2358 — un PATCH de propiedad y la activación que se cruzan: gana uno y el otro lo ve (409), sin dejar dos propiedades alquiladas', async () => {
      const ctx = await context('activar-cruce');
      const draft = await create(ctx);
      const other = await ctx.mkProperty('Depto B', 'Av. Santa Fe');
      const [moved, activated] = await holdingLock(draft.id, async (release) =>
        mustWait(release, patch(ctx, draft.id, { propertyId: other.id }), http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth)),
      );
      expect([200, 409]).toContain(moved.status);
      expect([200, 201]).toContain(activated.status);
      const contract = await prisma.baseClient.contract.findUnique({ where: { id: draft.id } });
      expect(contract!.status).toBe(ContractStatus.Activo);
      const rented = await prisma.baseClient.propertyOperation.findMany({ where: { operationType: 'Alquiler', state: 'Alquilado' } });
      expect(rented.map((o) => o.propertyId)).toEqual([contract!.propertyId]);
      if (moved.status === 409) expect(moved.body.error).toBe('CONTRACT_NOT_DRAFT');
    });

    it('CP-2359 — un PATCH de reglas y un convenio que se cruzan: el convenio no pierde su versión', async () => {
      const ctx = await context('convenio-cruce');
      const draft = await create(ctx, { adjustmentType: AdjustmentType.IPC, customAdjustmentPct: undefined });
      const [changed, agreement] = await holdingLock(draft.id, async (release) =>
        mustWait(
          release,
          patch(ctx, draft.id, { adjustmentType: AdjustmentType.ICL }),
          http()
            .post(`/api/contracts/${draft.id}/agreements`)
            .set(ctx.auth)
            .send({ kind: 'CambioRegla', effectiveFrom: '2026-06-01T00:00:00.000Z', termsPatch: { adjustmentType: 'UVA' } }),
        ),
      );
      expect(agreement.status).toBe(201);
      expect([200, 409]).toContain(changed.status);
      const later = await prisma.baseClient.contractTermsVersion.findFirst({ where: { contractId: draft.id, validFrom: new Date('2026-06-01') } });
      expect(later!.adjustmentType).toBe('UVA');
    });

    it('CP-2702 — rescindir y una prórroga que se cruzan: el contrato queda Rescindido, inactivo y sin cronograma rehecho', async () => {
      const ctx = await context('rescindir-cruce');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const [ended, extended] = await holdingLock(active.id, async (release) =>
        mustWait(
          release,
          http().post(`/api/contracts/${active.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }),
          http().post(`/api/contracts/${active.id}/oral-extension`).set(ctx.auth).send({ until: '2028-09-01', note: 'Hablado' }),
        ),
      );
      expect(ended.status).toBe(201);
      expect([201, 409]).toContain(extended.status);
      const row = await prisma.baseClient.contract.findUnique({ where: { id: active.id } });
      expect(row).toMatchObject({ status: 'Rescindido', isActive: false });
      expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: active.id, status: 'Pending' } })).toBe(0);
      // Gane quien gane, el fin real es la fecha de la rescisión: la prórroga no lo corre después de rescindir.
      expect(row!.terminationDate).not.toBeNull();
      expect(row!.actualEndDate).toEqual(row!.terminationDate);
    });

    it('CP-2703 — el depósito y el PATCH de inicio y moneda que se cruzan terminan sin interbloqueo y coherentes', async () => {
      const ctx = await context('deposito-cruce');
      const draft = await create(ctx);
      const deposit = { amount: '300000.00', currency: 'ARS', heldBy: 'Inmobiliaria', installments: 3, refundRule: 'PesosActualizado' };
      await http().put(`/api/contracts/${draft.id}/deposit`).set(ctx.auth).send(deposit).expect(200);
      const [moved, saved] = await holdingLock(draft.id, async (release) =>
        mustWait(
          release,
          patch(ctx, draft.id, { startDate: '2026-03-15', rentCurrency: 'USD' }),
          http().put(`/api/contracts/${draft.id}/deposit`).set(ctx.auth).send({ ...deposit, installments: 2 }),
        ),
      );
      expect(moved.status).toBe(200);
      expect([200]).toContain(saved.status);
      const row = await prisma.baseClient.contractDeposit.findFirst({
        where: { contractId: draft.id },
        include: { installmentRows: true },
      });
      expect(row!.installmentRows).toHaveLength(row!.installments);
    });

    it('CP-2704 — acortar el fin y aplicar un ajuste que se cruzan nunca dan 500', async () => {
      const ctx = await context('ajuste-cruce');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const schedule = (await prisma.baseClient.adjustmentSchedule.findFirst({ where: { contractId: active.id, status: 'Pending' }, orderBy: { periodNumber: 'asc' } }))!;
      const calculated = (await http().post(`/api/contracts/${active.id}/adjustments/calculate`).set(ctx.auth).send({ scheduleId: schedule.id }).expect(201)).body;
      const [shortened, applied] = await holdingLock(active.id, async (release) =>
        mustWait(
          release,
          patch(ctx, active.id, { endDate: '2027-12-31' }),
          http().post(`/api/contracts/${active.id}/adjustments/${calculated.id}/apply`).set(ctx.auth),
        ),
      );
      expect(shortened.status).not.toBe(500);
      expect(applied.status).not.toBe(500);
      expect([200, 409]).toContain(shortened.status);
      expect([200, 201, 409]).toContain(applied.status);
    });

    it('CP-2363 — convenios, locadores y depósito de un contrato cerrado se rechazan con 409 CONTRACT_CLOSED', async () => {
      const ctx = await context('cerrado');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await http().post(`/api/contracts/${active.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }).expect(201);
      const extra = await ctx.mkPerson('Otro', PersonRole.Propietario);

      const lessor = await http().post(`/api/contracts/${active.id}/lessors`).set(ctx.auth).send({ personId: extra.id, capacity: 'Propietario', payoutPct: '10.00' });
      expect(lessor.status).toBe(409);
      expect(lessor.body.error).toBe('CONTRACT_CLOSED');
      const agreement = await http()
        .post(`/api/contracts/${active.id}/agreements`)
        .set(ctx.auth)
        .send({ kind: 'CambioRegla', effectiveFrom: '2026-06-01T00:00:00.000Z', termsPatch: { dueDay: 12 } });
      expect(agreement.status).toBe(409);
      expect(agreement.body.error).toBe('CONTRACT_CLOSED');
      const deposit = await http()
        .put(`/api/contracts/${active.id}/deposit`)
        .set(ctx.auth)
        .send({ amount: '1000.00', currency: 'ARS', heldBy: 'Inmobiliaria', installments: 1, refundRule: 'MismaMoneda' });
      expect(deposit.status).toBe(409);
      expect(deposit.body.error).toBe('CONTRACT_CLOSED');
    });
  });

  // ─── N5 / N6: acortar el fin ───

  describe('acortar el fin', () => {
    it('CP-2364 — con liquidaciones en borrador posteriores al fin nuevo responde 409 con la lista', async () => {
      const ctx = await context('borradores');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await prisma.baseClient.liquidacion.create({
        data: {
          tenantId: ctx.tenantId,
          contractId: active.id,
          period: new Date('2026-12-01'),
          dueDate: new Date('2026-12-10'),
          subtotal: '100000',
          total: '100000',
        },
      });
      const res = await patch(ctx, active.id, { endDate: '2026-11-30' }).expect(409);
      expect(res.body.error).toBe('CONTRACT_HAS_DRAFT_SETTLEMENTS');
      expect(res.body.settlements).toHaveLength(1);
      expect((await prisma.baseClient.contract.findUnique({ where: { id: active.id } }))!.endDate.toISOString().slice(0, 10)).toBe('2028-01-01');
    });

    it('CP-2365 — el piso de la fecha de fin es hoy, el último período liquidado y el último ajuste', async () => {
      const ctx = await context('pisos');
      const active = await create(ctx, { status: ContractStatus.Activo });
      // Hoy: una fecha pasada no se acepta.
      const today = await patch(ctx, active.id, { endDate: '2026-02-01' }).expect(409);
      expect(today.body.error).toBe('END_DATE_TOO_EARLY');

      // Último período liquidado (emitido): fin del mes de esa liquidación.
      await prisma.baseClient.liquidacion.create({
        data: {
          tenantId: ctx.tenantId,
          contractId: active.id,
          period: new Date('2027-03-01'),
          dueDate: new Date('2027-03-10'),
          subtotal: '100000',
          total: '100000',
          status: 'Enviada',
        },
      });
      const billed = await patch(ctx, active.id, { endDate: '2027-03-15' }).expect(409);
      expect(billed.body.error).toBe('END_DATE_TOO_EARLY');
      expect(billed.body.minimum).toBe('2027-03-31');

      // Último ajuste calculado.
      await prisma.baseClient.contractAdjustment.create({
        data: {
          tenantId: ctx.tenantId,
          contractId: active.id,
          periodNumber: 99,
          adjustmentDate: new Date('2027-08-01'),
          previousAmount: '100000',
          newAmount: '110000',
          percentage: '10',
          currency: 'ARS',
          indexType: 'FixedPercent',
          calculatedAt: new Date('2026-06-01'),
        },
      });
      const adjusted = await patch(ctx, active.id, { endDate: '2027-06-30' }).expect(409);
      expect(adjusted.body.minimum).toBe('2027-08-01');
      await patch(ctx, active.id, { endDate: '2027-09-30' }).expect(200);
    });

    it('CP-2366 — al mover el fin se mueve el seguimiento abierto, sea de renovación o de devolución', async () => {
      const ctx = await context('seguimientos');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await prisma.baseClient.contractFollowUp.create({
        data: { tenantId: ctx.tenantId, contractId: active.id, kind: 'Devolucion', dueDate: new Date('2028-01-01') },
      });
      await patch(ctx, active.id, { endDate: '2028-06-30' }).expect(200);
      const rows = await prisma.baseClient.contractFollowUp.findMany({ where: { contractId: active.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].dueDate.toISOString().slice(0, 10)).toBe('2028-06-30');
    });
  });

  // ─── N7 / N8: piezas del borrador ───

  describe('piezas derivadas del borrador', () => {
    it('CP-2367 — la moneda nueva solo acompaña al depósito y la comisión que estaban en la moneda anterior', async () => {
      const ctx = await context('moneda');
      const apart = await create(ctx);
      await http()
        .put(`/api/contracts/${apart.id}/deposit`)
        .set(ctx.auth)
        .send({ amount: '500.00', currency: 'USD', heldBy: 'Inmobiliaria', installments: 1, refundRule: 'MismaMoneda' })
        .expect(200);
      await patch(ctx, apart.id, { rentCurrency: 'USD' }).expect(200);
      const kept = await prisma.baseClient.contractDeposit.findFirst({ where: { contractId: apart.id } });
      expect(kept!.currency).toBe('USD');

      const other = await create(ctx, { propertyId: (await ctx.mkProperty('Depto B', 'Calle B')).id });
      await http()
        .put(`/api/contracts/${other.id}/deposit`)
        .set(ctx.auth)
        .send({ amount: '300000.00', currency: 'ARS', heldBy: 'Inmobiliaria', installments: 1, refundRule: 'PesosActualizado' })
        .expect(200);
      await patch(ctx, other.id, { rentCurrency: 'USD' }).expect(200);
      const moved = await prisma.baseClient.contractDeposit.findFirst({ where: { contractId: other.id } });
      expect(moved).toMatchObject({ currency: 'USD', refundRule: 'MismaMoneda' });
    });

    it('CP-2368 — con honorarios del contrato cargados no se cambian alquiler, inicio ni fin (409 CONTRACT_HAS_MOVEMENTS)', async () => {
      const ctx = await context('honorarios');
      const draft = await create(ctx);
      await prisma.baseClient.fee.create({
        data: {
          tenantId: ctx.tenantId,
          kind: 'AltaAlquiler',
          contractId: draft.id,
          payerPersonId: ctx.tenant.id,
          payerRole: 'Inquilino',
          basis: 'TotalContrato',
          pct: '5',
          baseAmount: '2400000',
          netAmount: '120000',
          total: '120000',
          currency: 'ARS',
          installments: 1,
        },
      });
      for (const body of [{ rentAmount: '110000.00' }, { startDate: '2026-02-01' }, { endDate: '2028-06-01' }]) {
        const res = await patch(ctx, draft.id, body).expect(409);
        expect(res.body.error).toBe('CONTRACT_HAS_MOVEMENTS');
      }
      await patch(ctx, draft.id, { notes: 'Las notas no cambian honorarios' }).expect(200);
    });

    it('CP-2369 — las reglas de cargos que arrancaban con el contrato siguen al inicio nuevo', async () => {
      const ctx = await context('reglas-inicio');
      const draft = await create(ctx);
      const service = (
        await http()
          .post('/api/services')
          .set(ctx.auth)
          .send({ propertyId: ctx.property.id, serviceType: 'Electricidad', providerName: 'Ente', amount: 10000, dueDay: 10 })
          .expect(201)
      ).body;
      await http()
        .post(`/api/contracts/${draft.id}/charge-rules`)
        .set(ctx.auth)
        .send({ serviceId: service.id, payer: 'Inmobiliaria', validFrom: '2026-01-01' })
        .expect(201);
      await patch(ctx, draft.id, { startDate: '2025-11-01' }).expect(200);
      const rule = await prisma.baseClient.contractChargeRule.findFirst({ where: { contractId: draft.id } });
      expect(rule!.validFrom.toISOString().slice(0, 10)).toBe('2025-11-01');
    });
  });

  // ─── N3: el importador ───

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
          properties: [
            { externalRef: 'U-1', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'Cordoba', owners: [{ personExternalRef: 'P-LOC', sharePct: 100 }] },
          ],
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

    it('CP-2370 — un contrato cerrado no se reabre ni cambia por un lote; uno en curso no cambia modalidad ni reescribe el historial', async () => {
      const ctx = await context('importador');
      await batch(ctx, row()).expect(201);

      // Modalidad de ajuste: no se cambia en un contrato en curso.
      const mode = await batch(ctx, row({ terms: { adjustmentType: 'ICL', adjustmentPeriod: 'Trimestral', dueDay: 10 } })).expect(201);
      expect(errorOf(mode).code).toBe('CONTRACT_NOT_DRAFT');

      // Las entradas previas del historial no cambian.
      const rewritten = await batch(
        ctx,
        row({ adjustmentsHistory: [{ periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 130000 }], rentAmount: 130000 }),
      ).expect(201);
      expect(errorOf(rewritten).code).toBe('CONTRACT_NOT_DRAFT');

      // Una entrada nueva fechada antes del último ajuste aplicado se rechaza; una posterior entra.
      const early = await batch(
        ctx,
        row({
          adjustmentsHistory: [
            { periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 110000 },
            { periodNumber: 2, appliedAt: '2026-03-01', previousAmount: 110000, newAmount: 121000 },
          ],
          rentAmount: 121000,
        }),
      ).expect(201);
      expect(errorOf(early)).toBeDefined();
      const later = await batch(
        ctx,
        row({
          adjustmentsHistory: [
            { periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 110000 },
            { periodNumber: 2, appliedAt: '2026-07-01', previousAmount: 110000, newAmount: 121000 },
          ],
          rentAmount: 121000,
        }),
      ).expect(201);
      expect(errorOf(later)).toBeUndefined();

      // Rescindido: no se reabre como Activo.
      const contract = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
      await http().post(`/api/contracts/${contract.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }).expect(201);
      const reopened = await batch(ctx, row({ status: 'Activo', rentAmount: 121000, adjustmentsHistory: [
        { periodNumber: 1, appliedAt: '2026-04-01', previousAmount: 100000, newAmount: 110000 },
        { periodNumber: 2, appliedAt: '2026-07-01', previousAmount: 110000, newAmount: 121000 },
      ] })).expect(201);
      expect(errorOf(reopened).code).toBe('CONTRACT_NOT_DRAFT');
      expect((await prisma.baseClient.contract.findUnique({ where: { id: contract.id } }))!.status).toBe('Rescindido');
    });
  });

  // ─── notificaciones de vencimiento ───
});
