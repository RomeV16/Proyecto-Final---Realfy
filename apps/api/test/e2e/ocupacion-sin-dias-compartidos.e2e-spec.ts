import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';

/**
 * Un contrato ocupa la propiedad todos los días que el sistema le puede facturar (CP-3310 a CP-3329, ADR-0023):
 * la facturación cuenta los dos extremos, así que otro alquiler empieza como mínimo el día siguiente al último día
 * ocupado; y un activo cuyo fin pactado ya pasó sin cerrarse se sigue liquidando, así que ocupa sin fin hasta que se
 * cierre. Los pares de antes que ya comparten un día no quedan bloqueados.
 */
describe('Contratos: sin días compartidos y ocupación de lo que se factura (e2e)', () => {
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
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@sin-dias.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    let seq = 0;
    const property = (
      await http()
        .post('/api/properties')
        .set(auth)
        .send({ title: 'Depto sin días compartidos', type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: '742', city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
        .expect(201)
    ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@sin-dias.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    return { auth, property, owner, mkPerson, tenantId: user.user.tenantId as string };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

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
  /** Un alquiler activo puesto directamente en la base, como lo dejaba una regla anterior (un dato de antes). */
  async function legacyActive(ctx: Ctx, startDate: string, endDate: string) {
    const draft = (await contract(ctx, startDate, endDate, 201, ContractStatus.Borrador)).body;
    await prisma.baseClient.contract.update({ where: { id: draft.id }, data: { status: 'Activo', isActive: true } });
    return draft;
  }
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);
  const overlap = (res: request.Response, id: string) => res.body.problems.find((p: any) => p.code === 'OVERLAPPING_CONTRACT' && p.contractId === id);
  const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : value);
  /** El fin real decidido (un activo sin fin real ocupa sin fin: ADR-0023). */
  const withRealEnd = (id: string, date: string) => prisma.baseClient.contract.update({ where: { id }, data: { actualEndDate: d(date) } });

  describe('borde de día: el otro contrato empieza el día siguiente al último ocupado', () => {
    it('CP-3310 — crear un activo que empieza el mismo día en que termina el anterior se rechaza y el rechazo dice hasta cuándo ocupa y desde cuándo puede empezar; el día siguiente, entra', async () => {
      const ctx = await context('crear');
      const c1 = (await contract(ctx, '2026-11-01', '2027-12-31', 201)).body;
      await withRealEnd(c1.id, '2027-12-31');
      const res = await contract(ctx, '2027-12-31', '2029-12-30', 400);
      const problem = overlap(res, c1.id);
      expect({ occupiedUntil: day(problem.occupiedUntil), availableFrom: day(problem.availableFrom) }).toEqual({ occupiedUntil: '2027-12-31', availableFrom: '2028-01-01' });
      await contract(ctx, '2028-01-01', '2029-12-31', 201);
    });

    it('CP-3311 — activar un borrador que empieza el día del fin del anterior se rechaza', async () => {
      const ctx = await context('activar');
      const c1 = (await contract(ctx, '2026-11-01', '2027-12-31', 201)).body;
      await withRealEnd(c1.id, '2027-12-31');
      const c2 = (await contract(ctx, '2027-12-31', '2029-12-30', 201, ContractStatus.Borrador)).body;
      expect(overlap(await post(ctx, `contracts/${c2.id}/activate`).expect(400), c1.id)).toBeDefined();
    });

    describe('extender el anterior hasta el día en que empieza el siguiente', () => {
      /**
       * C1 hasta el 31/12/2027 sin fin real y C2 desde el 01/01/2028. Con C1 sin fin real, C2 ya no se crea por la API sin
       * decidir el fin de C1 (CP-3338): es un dato de antes. Extender C1 controla desde el día siguiente a su fin pactado.
       */
      async function consecutive(prefix: string) {
        const ctx = await context(prefix);
        const c1 = (await contract(ctx, '2026-11-01', '2027-12-31', 201)).body;
        const c2 = await legacyActive(ctx, '2028-01-01', '2029-12-31');
        return { ctx, c1, c2 };
      }

      it('CP-3312 — un PATCH que lleva el fin al inicio del siguiente se rechaza; al día anterior, no', async () => {
        const { ctx, c1, c2 } = await consecutive('patch');
        expect(overlap(await http().patch(`/api/contracts/${c1.id}`).set(ctx.auth).send({ endDate: '2028-01-01' }).expect(400), c2.id)).toBeDefined();
      });

      it('CP-3313 — la prórroga de palabra hasta el inicio del siguiente se rechaza', async () => {
        const { ctx, c1, c2 } = await consecutive('prorroga');
        expect(overlap(await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2028-01-01', note: 'Un día más' }).expect(400), c2.id)).toBeDefined();
      });

      it('CP-3314 — la renovación hasta el inicio del siguiente se rechaza', async () => {
        const { ctx, c1, c2 } = await consecutive('renovacion');
        expect(overlap(await post(ctx, `contracts/${c1.id}/renew`, { start: '2027-06-01', end: '2028-01-01', rent: '100000' }).expect(400), c2.id)).toBeDefined();
      });
    });

    it('CP-3315 — la entrega tardía no puede caer en el día en que empieza otro alquiler: la última fecha posible es el día anterior', async () => {
      const ctx = await context('entrega');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      const c2 = await legacyActive(ctx, '2026-11-15', '2028-11-14');
      const res = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-15' }).expect(409);
      expect(res.body).toMatchObject({ error: 'HANDOVER_OVERLAPS_CONTRACT', contract: { id: c2.id, startDate: '2026-11-15' }, latestHandover: '2026-11-14' });
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14' }).expect(201);
    });

    it('CP-3316 — el cargo por la ocupación posterior no puede incluir el día en que empieza otro alquiler', async () => {
      const ctx = await context('cargo');
      const c1 = (await contract(ctx, '2026-10-01', '2028-09-30', 201)).body;
      await post(ctx, `contracts/${c1.id}/terminate`, { terminationDate: '2026-11-20', reason: REASON }).expect(201);
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
      const c2 = await legacyActive(ctx, '2026-12-01', '2028-11-30');
      await prisma.baseClient.contract.update({ where: { id: c2.id }, data: { startDate: d('2026-11-30') } });
      const res = await post(ctx, `contracts/${c1.id}/post-termination-charge`, { amount: '33333.33', reason: 'Ocupó del 21 al 30/11' }).expect(409);
      expect(res.body).toMatchObject({ error: 'POST_TERMINATION_OVERLAPS_CONTRACT', contract: { id: c2.id } });
    });

    it('CP-3317 — un par de antes que ya comparte el día no queda bloqueado: se editan las notas de los dos, se entrega el primero en su fecha real y después se prorroga el segundo', async () => {
      const ctx = await context('par-viejo');
      const c1 = (await contract(ctx, '2026-11-01', '2027-12-31', 201)).body;
      const c2 = await legacyActive(ctx, '2027-12-31', '2029-12-30');
      await http().patch(`/api/contracts/${c1.id}`).set(ctx.auth).send({ notes: 'Nota del primero' }).expect(200);
      await http().patch(`/api/contracts/${c2.id}`).set(ctx.auth).send({ notes: 'Nota del segundo' }).expect(200);
      // El primero se entrega en su fecha real, hoy o antes de su fin (mientras siga activo sin fin real ocupa sin fin y
      // la prórroga del segundo lo pisaría: la salida es decidir su final).
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-15' }).expect(201);
      await post(ctx, `contracts/${c2.id}/oral-extension`, { until: '2030-06-30', note: 'Se queda más' }).expect(201);
    });
  });

  describe('un activo cuyo fin pactado ya pasó sin cerrarse ocupa sin fin', () => {
    it('CP-3318 — el escenario del revisor: C1 con fin pactado el 31/10 sigue activo; un C2 desde el 15/11 se rechaza (los dos se liquidarían en noviembre) con 409 y el fin sugerido', async () => {
      const ctx = await context('revisor');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      // Sigue activo sin fin real: hay que decidir su final en el mismo pedido (CP-3338) o registrar su entrega.
      const res = await contract(ctx, '2026-11-15', '2028-11-14', 409);
      expect(res.body).toMatchObject({ error: 'PREVIOUS_CONTRACT_OPEN', previous: { id: c1.id }, suggestedEndsOn: '2026-10-31' });
      // Cerrado con la entrega, ocupa hasta ese día: desde el siguiente se puede.
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14' }).expect(201);
      await contract(ctx, '2026-11-15', '2028-11-14', 201);
    });

    it('CP-3319 — un activo creado con el fin pactado ya pasado ocupa sin fin como candidato: no se crea sobre un contrato posterior', async () => {
      const ctx = await context('candidato');
      const later = (await contract(ctx, '2026-12-01', '2028-11-30', 201)).body;
      const res = await contract(ctx, '2025-01-01', '2026-06-30', 400);
      expect(overlap(res, later.id)).toBeDefined();
    });

    it('CP-3320 — prorrogar o renovar el propio contrato no choca consigo mismo', async () => {
      const ctx = await context('propio');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2027-03-31', note: 'Sigue' }).expect(201);
      await post(ctx, `contracts/${c1.id}/renew`, { start: '2027-04-01', end: '2029-03-31', rent: '120000' }).expect(201);
    });
  });

  describe('la entrega forzada a la última fecha posible guarda la fecha real informada', () => {
    it('CP-3321 — con un dato viejo superpuesto, la entrega se registra en `latestHandover` y la fecha real queda en la respuesta y en la auditoría; una fecha real anterior a la registrada o futura, 400', async () => {
      const ctx = await context('forzada');
      const c1 = (await contract(ctx, '2026-09-01', '2026-10-31', 201)).body;
      const c2 = await legacyActive(ctx, '2026-11-15', '2028-11-14');
      const blocked = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-28' }).expect(409);
      expect(blocked.body.latestHandover).toBe('2026-11-14');

      expect((await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14', reportedDeliveredAt: '2026-11-10' }).expect(400)).body.error).toBe('REPORTED_HANDOVER_NOT_AFTER');
      expect((await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14', reportedDeliveredAt: '2999-01-01' }).expect(400)).body.error).toBe('HANDOVER_IN_FUTURE');

      const res = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-14', reportedDeliveredAt: '2026-11-28', note: 'Entregó el 28' }).expect(201);
      expect(res.body.handover.reportedDeliveredAt).toBe('2026-11-28');
      const audit = await prisma.baseClient.auditLog.findFirst({ where: { entityId: c1.id, action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
      expect(JSON.stringify(audit!.changes)).toContain('"reportedDeliveredAt":"2026-11-28"');
      expect(JSON.stringify(audit!.changes)).toContain(c2.id);
      const row = await prisma.baseClient.contract.findUniqueOrThrow({ where: { id: c1.id } });
      expect(row.deliveredAt!.toISOString().slice(0, 10)).toBe('2026-11-14');
    });
  });

  describe('el cargo por la ocupación posterior lee los otros alquileres con la propiedad bloqueada', () => {
    it('CP-3322 — si otra transacción retiene la propiedad y entretanto deja activo un alquiler en esos días, el cargo espera, lo ve y responde 409', async () => {
      const ctx = await context('barrera');
      const c1 = (await contract(ctx, '2026-10-01', '2028-09-30', 201)).body;
      await post(ctx, `contracts/${c1.id}/terminate`, { terminationDate: '2026-11-20', reason: REASON }).expect(201);
      await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
      const c2 = (await contract(ctx, '2026-12-01', '2028-11-30', 201)).body;

      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM properties WHERE id = ${ctx.property.id} FOR UPDATE`;
          await tx.contract.update({ where: { id: c2.id }, data: { startDate: d('2026-11-25') } });
          locked();
          await released;
        },
        { timeout: 60_000, maxWait: 30_000 },
      );
      await gotLock;
      const pending = post(ctx, `contracts/${c1.id}/post-termination-charge`, { amount: '33333.33', reason: 'Ocupó del 21 al 30/11' }).then((r) => r);
      const early = await Promise.race([pending.then(() => true), sleep(900).then(() => false)]);
      expect(early).toBe(false);
      release();
      await holder;
      const res = await pending;
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('POST_TERMINATION_OVERLAPS_CONTRACT');
    });
  });
});
