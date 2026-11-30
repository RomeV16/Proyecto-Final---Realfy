import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';

/**
 * Un contrato cerrado ocupa la propiedad hasta la entrega de las llaves (CP-3290 a CP-3299, ADR-0023): un rescindido
 * hasta la posterior entre su fin real y su entrega, y sin fin mientras no hay entrega; un vencido cerrado por la entrega
 * hasta ese día. Ningún camino que ocupa la propiedad (crear activo, activar, PATCH que extiende, prórroga, renovación)
 * deja empezar otro alquiler antes, y ni la entrega tardía ni el cargo por la ocupación posterior pisan días de otro.
 */
describe('Contratos: ocupación hasta la entrega (e2e)', () => {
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
  const REASON = 'Mutuo acuerdo entre las partes';

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@ocupacion.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    let seq = 0;
    const property = (
      await http()
        .post('/api/properties')
        .set(auth)
        .send({ title: 'Depto ocupación', type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: '742', city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
        .expect(201)
    ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@ocupacion.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    return { auth, property, owner, mkPerson };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  /** Un alquiler sobre la propiedad del contexto, con un inquilino propio. */
  async function contract(ctx: Ctx, startDate: string, endDate: string, expected: number, status: ContractStatus = ContractStatus.Activo) {
    const tenant = await ctx.mkPerson('Inquilino', PersonRole.Inquilino);
    return http()
      .post('/api/contracts')
      .set(ctx.auth)
      .send({
        propertyId: ctx.property.id,
        contractType: ContractType.Alquiler,
        status,
        startDate,
        endDate,
        rentAmount: '100000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.FixedPercent,
        adjustmentPeriod: AdjustmentPeriod.Semestral,
        customAdjustmentPct: '10.00',
        persons: [
          { personId: ctx.owner.id, role: PersonRole.Propietario },
          { personId: tenant.id, role: PersonRole.Inquilino },
        ],
        guarantees: [],
      })
      .expect(expected);
  }
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);
  const overlapWith = (id: string) => expect.arrayContaining([expect.objectContaining({ code: 'OVERLAPPING_CONTRACT', contractId: id })]);

  /** C1 del 01/10 por 100.000, rescindido al 20/11 sin llaves, con la entrega registrada el 30/11. */
  async function lateDelivered(ctx: Ctx) {
    const c1 = (await contract(ctx, '2026-10-01', '2028-09-30', 201)).body;
    await post(ctx, `contracts/${c1.id}/terminate`, { terminationDate: '2026-11-20', reason: REASON }).expect(201);
    const handover = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
    expect(handover.body.handover.postTermination).toMatchObject({ from: '2026-11-21', to: '2026-11-30', days: 10, suggestedAmount: '33333.33' });
    return c1;
  }

  describe('un rescindido ocupa hasta la posterior entre su fin real y su entrega', () => {
    it('CP-3290 — los pasos del despliegue: con la entrega el 30/11 y el cargo por la ocupación creado, activar un borrador que empieza el 25/11 se rechaza con el rescindido', async () => {
      const ctx = await context('despliegue');
      const c1 = await lateDelivered(ctx);
      await post(ctx, `contracts/${c1.id}/post-termination-charge`, { amount: '33333.33', reason: 'Ocupó del 21 al 30/11' }).expect(201);
      const c2 = (await contract(ctx, '2026-11-25', '2028-11-24', 201, ContractStatus.Borrador)).body;

      const res = await post(ctx, `contracts/${c2.id}/activate`).expect(400);
      expect(res.body.error).toBe('CONTRACT_NOT_ACTIVATABLE');
      expect(res.body.problems).toEqual(overlapWith(c1.id));
      // El rechazo dice hasta cuándo ocupa: la entrega, no el fin real.
      expect(res.body.problems.find((p: any) => p.contractId === c1.id).endDate.slice(0, 10)).toBe('2026-11-30');
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe('Borrador');
    });

    it('CP-3291 — la simétrica: con la entrega el 30/11, un contrato que empieza el 01/12 se activa sin problema', async () => {
      const ctx = await context('simetrica');
      await lateDelivered(ctx);
      const c2 = (await contract(ctx, '2026-12-01', '2028-11-30', 201, ContractStatus.Borrador)).body;
      expect((await post(ctx, `contracts/${c2.id}/activate`).expect(201)).body.status).toBe('Activo');
    });

    it('CP-3292 — crear un contrato activo que empieza antes de la entrega se rechaza con el rescindido', async () => {
      const ctx = await context('crear-activo');
      const c1 = await lateDelivered(ctx);
      const res = await contract(ctx, '2026-11-25', '2028-11-24', 400);
      expect(res.body.problems).toEqual(overlapWith(c1.id));
    });

    describe('extender un contrato anterior sobre los días del rescindido', () => {
      /**
       * C0, del 01/10/2024 con fin pactado el 30/06/2026 y prorrogado de palabra hasta el 30/09/2026, sigue Activo cuando
       * empieza C1: ocupa hasta la prórroga (un activo con el fin pactado vencido y sin prórroga ocuparía sin fin, CP-3318).
       */
      async function withPrevious(prefix: string) {
        const ctx = await context(prefix);
        const c0 = (await contract(ctx, '2024-10-01', '2026-06-30', 201)).body;
        await post(ctx, `contracts/${c0.id}/oral-extension`, { until: '2026-09-30', note: 'Hablado' }).expect(201);
        const c1 = await lateDelivered(ctx);
        return { ctx, c0, c1 };
      }

      it('CP-3293 — un contrato anterior activo sin fin real ocupa sin fin: el rescindido de la prueba no se crea sin decidir su final, así que el PATCH sobre sus días no se puede armar (el camino del PATCH lo prueba CP-3312)', async () => {
        const ctx = await context('patch');
        const c0 = (await contract(ctx, '2024-10-01', '2026-09-30', 201)).body;
        const res = await contract(ctx, '2026-10-01', '2028-09-30', 409);
        expect(res.body).toMatchObject({ error: 'PREVIOUS_CONTRACT_OPEN', previous: { id: c0.id }, suggestedEndsOn: '2026-09-30' });
      });

      it('CP-3294 — la prórroga de palabra se rechaza', async () => {
        const { ctx, c0, c1 } = await withPrevious('prorroga');
        const res = await post(ctx, `contracts/${c0.id}/oral-extension`, { until: '2026-11-25', note: 'Se quedó unos días' }).expect(400);
        expect(res.body.problems).toEqual(overlapWith(c1.id));
      });

      it('CP-3295 — la renovación de un contrato activo se rechaza (antes no miraba la superposición)', async () => {
        const { ctx, c0, c1 } = await withPrevious('renovacion');
        const res = await post(ctx, `contracts/${c0.id}/renew`, { start: '2026-10-01', end: '2028-09-30', rent: '100000' }).expect(400);
        expect(res.body.problems).toEqual(overlapWith(c1.id));
        const row = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c0.id } });
        expect(row.endDate.toISOString().slice(0, 10)).toBe('2026-06-30');
        expect(row.actualEndDate!.toISOString().slice(0, 10)).toBe('2026-09-30');
      });
    });
  });

  describe('un vencido cerrado por la entrega ocupa hasta ese día', () => {
    it('CP-3297 — con la entrega tardía (después del fin pactado) no se activa otro que empieza antes de ella; el día siguiente, sí', async () => {
      const ctx = await context('vencido');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
      const row = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c1.id } });
      expect(row).toMatchObject({ status: 'Vencido', isActive: false });
      expect(row.actualEndDate!.toISOString().slice(0, 10)).toBe('2026-11-30');

      const res = await contract(ctx, '2026-11-25', '2028-11-24', 400);
      expect(res.body.problems).toEqual(overlapWith(c1.id));
      await contract(ctx, '2026-12-01', '2028-11-30', 201);
    });
  });

  describe('la entrega tardía y el cargo no pisan días de otro contrato', () => {
    it('CP-3298 — registrar una entrega posterior al inicio de otro alquiler ya activo responde 409 con ese contrato y la última fecha posible; ese día, se registra', async () => {
      const ctx = await context('entrega-tardia');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      // Terminado el pactado sin entrega, C1 sigue ocupando sin fin y no se crea otro: el otro es un dato de antes.
      const draft = (await contract(ctx, '2026-11-15', '2028-11-14', 201, ContractStatus.Borrador)).body;
      await prisma.baseClient.contract.update({ where: { id: draft.id }, data: { status: 'Activo', isActive: true } });
      const c2 = draft;

      const res = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(409);
      // El otro ocupa desde su inicio, inclusive: la última fecha posible es el día anterior.
      expect(res.body).toMatchObject({ error: 'HANDOVER_OVERLAPS_CONTRACT', contract: { id: c2.id, startDate: '2026-11-15' }, latestHandover: '2026-11-14' });
      expect((await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c1.id } })).status).toBe('Activo');

      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14' }).expect(201);
    });

    it('CP-3298 — con un rescindido pendiente de entrega no hay otro activo que pisar: la propiedad sigue ocupada y la entrega tardía se registra', async () => {
      const ctx = await context('pendiente');
      const c1 = (await contract(ctx, '2026-10-01', '2028-09-30', 201)).body;
      await post(ctx, `contracts/${c1.id}/terminate`, { terminationDate: '2026-11-20', reason: REASON }).expect(201);
      expect((await contract(ctx, '2026-11-25', '2028-11-24', 400)).body.problems).toEqual(overlapWith(c1.id));
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
    });

    it('CP-3299 — el cargo por la ocupación posterior no se crea si sus días pisan los de otro contrato (dato anterior a esta regla): 409 con ese contrato', async () => {
      const ctx = await context('cargo');
      const c1 = await lateDelivered(ctx);
      const c2 = (await contract(ctx, '2026-12-01', '2028-11-30', 201)).body;
      // Como lo dejaba la regla anterior: un alquiler activo que empieza antes de la entrega.
      await prisma.baseClient.contract.update({ where: { id: c2.id }, data: { startDate: new Date('2026-11-25') } });

      const res = await post(ctx, `contracts/${c1.id}/post-termination-charge`, { amount: '33333.33', reason: 'Ocupó del 21 al 30/11' }).expect(409);
      expect(res.body).toMatchObject({ error: 'POST_TERMINATION_OVERLAPS_CONTRACT', contract: { id: c2.id, startDate: '2026-11-25' } });
      expect(await prisma.baseClient.pendingCharge.count({ where: { contractId: c1.id } })).toBe(0);
    });
  });
});
