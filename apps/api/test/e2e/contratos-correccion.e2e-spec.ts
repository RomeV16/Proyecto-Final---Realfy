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
  AdjustmentScheduleViewSchema,
  AdjustmentType,
  ContractAdjustmentViewSchema,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyType,
  UserRole,
  adjustmentStatusOf,
} from '@realfy/shared';

/**
 * Corrección de contratos (CP-1970 a CP-1989): el ciclo de ajustes con la forma que lee la web,
 * la edición de un borrador y de un contrato en curso, las partes y garantías, y el resumen de cierre.
 */
describe('Contratos: ajustes, corrección y cierre (e2e)', () => {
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

  async function context(prefix: string) {
    const user = await registerUser(app, {
      email: `${prefix}@correccion.test`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'User',
    });
    const auth = { Authorization: `Bearer ${user.accessToken}` };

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

    let seq = 0;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (
        await http()
          .post('/api/persons')
          .set(auth)
          .send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@correccion.test` })
          .expect(201)
      ).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };

    const property = await mkProperty('Depto de prueba');
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    const tenant = await mkPerson('Inquilino', PersonRole.Inquilino);
    return { auth, property, owner, tenant, mkProperty, mkPerson };
  }

  function contractBody(
    ctx: Awaited<ReturnType<typeof context>>,
    overrides: Record<string, unknown> = {},
  ) {
    return {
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
    };
  }

  async function create(ctx: Awaited<ReturnType<typeof context>>, overrides: Record<string, unknown> = {}) {
    return (await http().post('/api/contracts').set(ctx.auth).send(contractBody(ctx, overrides)).expect(201)).body;
  }

  describe('ciclo de ajustes con la forma que lee la web', () => {
    it('CP-1970 — calcular, ver el detalle, aplicar y ver el historial con los campos de la API', async () => {
      const ctx = await context('ciclo');
      const contract = await create(ctx, { status: ContractStatus.Activo });

      // El cronograma pendiente trae `nextAdjustmentDate`, no `scheduledDate`.
      const before = (await http().get(`/api/contracts/${contract.id}`).set(ctx.auth).expect(200)).body;
      const schedules = before.schedules.map((s: unknown) => AdjustmentScheduleViewSchema.parse(s));
      const pending = schedules.find((s: { status: string }) => s.status === 'Pending');
      expect(pending).toBeDefined();
      expect(pending.nextAdjustmentDate).toEqual(expect.any(String));
      expect(before.schedules[0]).not.toHaveProperty('scheduledDate');

      const calculated = ContractAdjustmentViewSchema.parse(
        (
          await http()
            .post(`/api/contracts/${contract.id}/adjustments/calculate`)
            .set(ctx.auth)
            .send({ scheduleId: pending.id })
            .expect(201)
        ).body,
      );
      expect(calculated.appliedAt).toBeNull();
      expect(adjustmentStatusOf(calculated)).toBe('Calculated');
      expect(Number(calculated.percentage)).toBeCloseTo(15, 2);
      expect(calculated.indexType).toBe(AdjustmentType.FixedPercent);
      // El detalle del cálculo (de dónde sale el porcentaje) viaja con el ajuste.
      expect(calculated.indexValues).toEqual(expect.objectContaining({ observations: expect.any(Array) }));

      // Calculado: está en la ficha, sin aplicar, y la web lo ofrece para aplicar.
      const mid = (await http().get(`/api/contracts/${contract.id}`).set(ctx.auth).expect(200)).body;
      const midAdjustments = mid.adjustments.map((a: unknown) => ContractAdjustmentViewSchema.parse(a));
      expect(midAdjustments.filter((a: { appliedAt: string | null }) => !a.appliedAt)).toHaveLength(1);
      expect(mid.schedules.find((s: { id: string }) => s.id === pending.id).status).toBe('Calculated');

      const applied = (
        await http()
          .post(`/api/contracts/${contract.id}/adjustments/${calculated.id}/apply`)
          .set(ctx.auth)
          .expect(201)
      ).body;
      expect(Number(applied.rentAmount)).toBeCloseTo(115000, 0);

      const after = ContractAdjustmentViewSchema.parse(
        (await http().get(`/api/contracts/${contract.id}`).set(ctx.auth).expect(200)).body.adjustments[0],
      );
      expect(adjustmentStatusOf(after)).toBe('Applied');
      expect(after.appliedAt).toEqual(expect.any(String));
      expect(after.adjustmentDate).toEqual(expect.any(String));
      expect(after.previousAmount).toBe('100000');
    });
  });

  describe('corrección de un borrador', () => {
    it('CP-1971 — se corrigen propiedad, tipo, fechas, alquiler, moneda y ajuste, y el cronograma sigue las fechas', async () => {
      const ctx = await context('borrador');
      const contract = await create(ctx);
      const other = await ctx.mkProperty('Otro depto', 'Av. Santa Fe');

      const res = await http()
        .patch(`/api/contracts/${contract.id}`)
        .set(ctx.auth)
        .send({
          propertyId: other.id,
          startDate: '2026-03-01',
          endDate: '2027-03-01',
          rentAmount: '250000.50',
          rentCurrency: 'USD',
          adjustmentType: AdjustmentType.FixedPercent,
          adjustmentPeriod: AdjustmentPeriod.Semestral,
          customAdjustmentPct: '20.00',
          notes: 'Corregido',
        })
        .expect(200);

      expect(res.body.propertyId).toBe(other.id);
      expect(res.body.startDate).toBe('2026-03-01T00:00:00.000Z');
      expect(res.body.rentAmount).toBe('250000.5');
      expect(res.body.rentCurrency).toBe('USD');
      expect(res.body.notes).toBe('Corregido');

      // El primer período, las reglas y el cronograma acompañan las fechas nuevas.
      const period = await prisma.baseClient.contractPeriod.findFirst({ where: { contractId: contract.id, seq: 1 } });
      expect(period?.startDate.toISOString()).toBe('2026-03-01T00:00:00.000Z');
      expect(period?.endDate.toISOString()).toBe('2027-03-01T00:00:00.000Z');
      expect(period?.initialRent.toString()).toBe('250000.5');
      const terms = await prisma.baseClient.contractTermsVersion.findMany({ where: { contractId: contract.id } });
      expect(terms).toHaveLength(1);
      expect(terms[0].validFrom.toISOString()).toBe('2026-03-01T00:00:00.000Z');
      expect(terms[0].adjustmentPeriod).toBe(AdjustmentPeriod.Semestral);
      const schedules = await prisma.baseClient.adjustmentSchedule.findMany({
        where: { contractId: contract.id },
        orderBy: { periodNumber: 'asc' },
      });
      expect(schedules[0].nextAdjustmentDate.toISOString()).toBe('2026-09-01T00:00:00.000Z');
      const lessors = await prisma.baseClient.contractLessor.findMany({ where: { contractId: contract.id } });
      expect(lessors.every((l) => l.validFrom.toISOString() === '2026-03-01T00:00:00.000Z')).toBe(true);
    });

    it('CP-1972 — una fecha de fin anterior al inicio nuevo se rechaza', async () => {
      const ctx = await context('fechas');
      const contract = await create(ctx);
      const res = await http()
        .patch(`/api/contracts/${contract.id}`)
        .set(ctx.auth)
        .send({ startDate: '2029-01-01' })
        .expect(400);
      expect(res.body.message).toMatch(/endDate/);
    });

    it('CP-1973 — la activación fallida dice qué falta y, corregido el borrador, activa', async () => {
      const ctx = await context('activar');
      const draft = await create(ctx, {
        persons: [{ personId: ctx.owner.id, role: PersonRole.Propietario }],
      });

      const failed = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(400);
      expect(failed.body.error).toBe('CONTRACT_NOT_ACTIVATABLE');
      expect(failed.body.problems).toEqual([expect.objectContaining({ code: 'MISSING_INQUILINO' })]);

      await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: ctx.tenant.id, role: PersonRole.Inquilino })
        .expect(201);

      const activated = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(201);
      expect(activated.body.status).toBe(ContractStatus.Activo);
    });

    it('CP-3450 — (el caso original de CP-1974) la superposición con un activo que tiene fin real se corrige cambiando las fechas del borrador', async () => {
      const ctx = await context('superpone-con-fin');
      const active = await create(ctx, { status: ContractStatus.Activo });
      await prisma.baseClient.contract.update({ where: { id: active.id }, data: { actualEndDate: new Date('2028-01-01T00:00:00.000Z') } });
      const draft = await create(ctx, { startDate: '2026-06-01', endDate: '2027-06-01' });

      const failed = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(400);
      expect(failed.body.problems[0]).toMatchObject({ code: 'OVERLAPPING_CONTRACT', contractId: active.id, availableFrom: '2028-01-02' });

      await http().patch(`/api/contracts/${draft.id}`).set(ctx.auth).send({ startDate: '2028-01-02', endDate: '2029-01-01' }).expect(200);
      await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(201);
    });

    it('CP-1974 — la superposición con otro alquiler activo se corrige cambiando las fechas del borrador y decidiendo el fin del activo', async () => {
      const ctx = await context('superpone');
      const active = await create(ctx, { status: ContractStatus.Activo });
      const draft = await create(ctx, { startDate: '2026-06-01', endDate: '2027-06-01' });

      // El activo no tiene fin real: se lo sigue liquidando y ocupa sin fin (ADR-0023). La activación pide decidir su fin.
      const failed = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(409);
      expect(failed.body).toMatchObject({ error: 'PREVIOUS_CONTRACT_OPEN', previous: { id: active.id }, suggestedEndsOn: '2026-05-31' });

      await http()
        .patch(`/api/contracts/${draft.id}`)
        .set(ctx.auth)
        // El activo termina el 01/01/2028 inclusive: el borrador empieza, como mínimo, el día siguiente.
        .send({ startDate: '2028-01-02', endDate: '2029-01-01' })
        .expect(200);
      expect((await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(409)).body.suggestedEndsOn).toBe('2028-01-01');
      await http()
        .post(`/api/contracts/${draft.id}/activate`)
        .set(ctx.auth)
        .send({ closePrevious: { contractId: active.id, endsOn: '2028-01-01' } })
        .expect(201);
    });
  });

  describe('contrato en curso', () => {
    it('CP-1975 — propiedad, tipo, inicio, alquiler y moneda no se cambian; las notas sí', async () => {
      const ctx = await context('curso');
      const contract = await create(ctx, { status: ContractStatus.Activo });

      for (const patch of [
        { rentAmount: '999999.00' },
        { rentCurrency: 'USD' },
        { startDate: '2026-02-01' },
        { contractType: ContractType.AlquilerTemporario },
      ]) {
        const res = await http().patch(`/api/contracts/${contract.id}`).set(ctx.auth).send(patch).expect(409);
        expect(res.body.error).toBe('CONTRACT_NOT_DRAFT');
        expect(res.body.fields).toEqual([Object.keys(patch)[0]]);
      }

      // Un valor igual al guardado no cuenta como cambio.
      await http().patch(`/api/contracts/${contract.id}`).set(ctx.auth).send({ rentAmount: '100000.00' }).expect(200);
      const ok = await http().patch(`/api/contracts/${contract.id}`).set(ctx.auth).send({ notes: 'Nota' }).expect(200);
      expect(ok.body.notes).toBe('Nota');
    });
  });

  describe('partes y garantías', () => {
    it('CP-1976 — se suman y quitan inquilino y garantes de un borrador, con su auditoría', async () => {
      const ctx = await context('partes');
      const draft = await create(ctx, { persons: [{ personId: ctx.owner.id, role: PersonRole.Propietario }] });
      const guarantor = await ctx.mkPerson('Garante', PersonRole.Garante);

      const added = await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: ctx.tenant.id, role: PersonRole.Inquilino })
        .expect(201);
      await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: ctx.tenant.id, role: PersonRole.Inquilino })
        .expect(409);
      // Quien no tiene el rol no se suma con él.
      await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: ctx.owner.id, role: PersonRole.Garante })
        .expect(400);
      const g = await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: guarantor.id, role: PersonRole.Garante })
        .expect(201);

      const detail = (await http().get(`/api/contracts/${draft.id}`).set(ctx.auth).expect(200)).body;
      expect(detail.persons.map((p: { role: string }) => p.role).sort()).toEqual(['Garante', 'Inquilino']);

      await http().delete(`/api/contracts/${draft.id}/persons/${added.body.id}`).set(ctx.auth).expect(200);
      await http().delete(`/api/contracts/${draft.id}/persons/${g.body.id}`).set(ctx.auth).expect(200);
      await http().delete(`/api/contracts/${draft.id}/persons/${g.body.id}`).set(ctx.auth).expect(404);

      const audit = await prisma.baseClient.auditLog.findMany({
        where: { entity: 'ContractPerson', action: 'DELETE' },
      });
      expect(audit.length).toBeGreaterThanOrEqual(2);
    });

    it('CP-1977 — en un contrato en curso se cambian los garantes pero no el inquilino', async () => {
      const ctx = await context('curso-partes');
      const contract = await create(ctx, { status: ContractStatus.Activo });
      const guarantor = await ctx.mkPerson('Garante', PersonRole.Garante);

      const g = await http()
        .post(`/api/contracts/${contract.id}/persons`)
        .set(ctx.auth)
        .send({ personId: guarantor.id, role: PersonRole.Garante })
        .expect(201);
      const other = await ctx.mkPerson('Otro inquilino', PersonRole.Inquilino);
      const denied = await http()
        .post(`/api/contracts/${contract.id}/persons`)
        .set(ctx.auth)
        .send({ personId: other.id, role: PersonRole.Inquilino })
        .expect(409);
      expect(denied.body.error).toBe('CONTRACT_NOT_DRAFT');

      const tenantRow = (await http().get(`/api/contracts/${contract.id}`).set(ctx.auth).expect(200)).body.persons.find(
        (p: { role: string }) => p.role === 'Inquilino',
      );
      await http().delete(`/api/contracts/${contract.id}/persons/${tenantRow.id}`).set(ctx.auth).expect(409);
      await http().delete(`/api/contracts/${contract.id}/persons/${g.body.id}`).set(ctx.auth).expect(200);
    });

    it('CP-1978 — las garantías de un borrador se agregan, corrigen y quitan; en curso se cancelan', async () => {
      const ctx = await context('garantias');
      const draft = await create(ctx);

      const created = (
        await http()
          .post(`/api/contracts/${draft.id}/guarantees`)
          .set(ctx.auth)
          .send({ type: 'Seguro_de_caucion', amount: '500000.00', currency: 'ARS', issuer: 'Aseguradora SA' })
          .expect(201)
      ).body;
      expect(created.issuer).toBe('Aseguradora SA');

      const patched = (
        await http()
          .patch(`/api/contracts/${draft.id}/guarantees/${created.id}`)
          .set(ctx.auth)
          .send({ amount: '600000.00', issuer: null, policyNumber: 'P-1' })
          .expect(200)
      ).body;
      expect(patched.amount).toBe('600000');
      expect(patched.issuer).toBeNull();
      expect(patched.policyNumber).toBe('P-1');

      await http()
        .patch(`/api/contracts/${draft.id}/guarantees/${created.id}`)
        .set(ctx.auth)
        .send({ amount: '12.345' })
        .expect(400);

      await http().delete(`/api/contracts/${draft.id}/guarantees/${created.id}`).set(ctx.auth).expect(200);
      expect((await http().get(`/api/contracts/${draft.id}`).set(ctx.auth).expect(200)).body.guarantees).toHaveLength(0);

      const live = await create(ctx, {
        status: ContractStatus.Activo,
        startDate: '2030-01-01',
        endDate: '2031-01-01',
        guarantees: [{ type: 'Seguro_de_caucion', amount: '100.00' }],
      });
      const guarantee = live.guarantees[0];
      const blocked = await http().delete(`/api/contracts/${live.id}/guarantees/${guarantee.id}`).set(ctx.auth).expect(409);
      expect(blocked.body.error).toBe('CONTRACT_NOT_DRAFT');
      const cancelled = (
        await http()
          .patch(`/api/contracts/${live.id}/guarantees/${guarantee.id}`)
          .set(ctx.auth)
          .send({ status: 'Cancelada' })
          .expect(200)
      ).body;
      expect(cancelled.status).toBe('Cancelada');
    });

    it('CP-1979 — un contrato cerrado no se edita y Lectura no puede corregir partes', async () => {
      const ctx = await context('cerrado');
      const contract = await create(ctx, { status: ContractStatus.Activo });
      await http().post(`/api/contracts/${contract.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }).expect(201);
      const res = await http()
        .post(`/api/contracts/${contract.id}/guarantees`)
        .set(ctx.auth)
        .send({ type: 'Seguro_de_caucion' })
        .expect(409);
      expect(res.body.error).toBe('CONTRACT_CLOSED');
      await http().post(`/api/contracts/${contract.id}/guarantees`).send({ type: 'Seguro_de_caucion' }).expect(401);
    });

    it('CP-1979 — con rol Lectura las cinco rutas de partes y garantías responden 403', async () => {
      const ctx = await context('lectura');
      const draft = await create(ctx);
      const admin = await prisma.baseClient.user.findFirst({ where: { email: 'lectura@correccion.test' } });
      await createUserDirect(prisma, admin!.tenantId, {
        email: 'solo-lectura@correccion.test',
        password: 'Password123!',
        role: UserRole.Lectura,
      });
      const lectura = await loginUser(app, 'solo-lectura@correccion.test', 'Password123!');
      const as = { Authorization: `Bearer ${lectura.accessToken}` };
      const base = `/api/contracts/${draft.id}`;
      const nobody = '00000000-0000-4000-8000-000000000000';
      await http().post(`${base}/persons`).set(as).send({ personId: ctx.tenant.id, role: PersonRole.Inquilino }).expect(403);
      await http().delete(`${base}/persons/${nobody}`).set(as).expect(403);
      await http().post(`${base}/guarantees`).set(as).send({ type: 'Seguro_de_caucion' }).expect(403);
      await http().patch(`${base}/guarantees/${nobody}`).set(as).send({ issuer: 'x' }).expect(403);
      await http().delete(`${base}/guarantees/${nobody}`).set(as).expect(403);
    });
  });

  describe('resumen de cierre', () => {
    it('CP-1980 — tras rescindir, el resumen ya no dice "contrato abierto" aunque se haya leído antes', async () => {
      const ctx = await context('cierre');
      const contract = await create(ctx, { status: ContractStatus.Activo });

      const open = (await http().get(`/api/ai/contracts/${contract.id}/closure-summary`).set(ctx.auth).expect(200)).body;
      expect(open.closed).toBe(false);

      await http().post(`/api/contracts/${contract.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }).expect(201);

      const closed = (await http().get(`/api/ai/contracts/${contract.id}/closure-summary`).set(ctx.auth).expect(200)).body;
      expect(closed.closed).toBe(true);
      expect(closed.status).toBe(ContractStatus.Rescindido);
    });
  });

  describe('comisión', () => {
    it('CP-2010 — un contrato sin comisión responde 200 sin cuerpo (la web lo lee como "no hay")', async () => {
      const ctx = await context('comision');
      const contract = await create(ctx);
      const res = await http().get(`/api/contracts/${contract.id}/commission`).set(ctx.auth).expect(200);
      expect(res.text).toBe('');
    });
  });

  describe('panel de inicio', () => {
    it('CP-2019 — el número de tickets abiertos del panel es el total de /tickets?open=true, y las agendas traen el total real', async () => {
      const ctx = await context('panel');
      const mkTicket = async (title: string) =>
        (await http().post('/api/tickets').set(ctx.auth).send({ propertyId: ctx.property.id, title }).expect(201)).body;
      const first = await mkTicket('Pérdida de agua');
      await mkTicket('Timbre roto');
      const third = await mkTicket('Ventana trabada');
      await http().post(`/api/tickets/${third.id}/transition`).set(ctx.auth).send({ status: 'Cancelado' }).expect(200);
      await http().post(`/api/tickets/${first.id}/transition`).set(ctx.auth).send({ status: 'Cancelado' }).expect(200);

      // Una propiedad eliminada saca sus tickets abiertos del número y de la lista: el panel y `/tickets?open=true` coinciden.
      const removed = await ctx.mkProperty('Casa eliminada', 'Av. Rivadavia');
      await http().post('/api/tickets').set(ctx.auth).send({ propertyId: removed.id, title: 'Humedad de una propiedad eliminada' }).expect(201);
      // Dato heredado: la baja de la API no deja eliminar una propiedad con tickets abiertos.
      await prisma.baseClient.$executeRawUnsafe('UPDATE properties SET "deletedAt" = now(), "isActive" = false WHERE id = $1', removed.id);
      const stats = (await http().get('/api/dashboard/stats').set(ctx.auth).expect(200)).body;
      const list = (await http().get('/api/tickets?open=true').set(ctx.auth).expect(200)).body;
      expect(stats.tickets.open).toBe(1);
      expect(list.meta.total).toBe(stats.tickets.open);
      expect(stats.agenda.totals.tickets).toBe(stats.tickets.open);
      expect(list.data.map((t: { title: string }) => t.title)).toEqual(['Timbre roto']);
    });

    it('CP-2020 — la ocupación cuenta la cartera de alquiler y no las propiedades de solo venta', async () => {
      const ctx = await context('ocupacion');
      const rental = await create(ctx, { status: ContractStatus.Activo });
      expect(rental.status).toBe(ContractStatus.Activo);
      const saleOnly = await ctx.mkProperty('Casa en venta', 'Av. Cabildo');
      await http()
        .post(`/api/properties/${saleOnly.id}/operations`)
        .set(ctx.auth)
        .send({ operationType: 'Venta', price: 90000, currency: 'USD', state: 'Disponible' })
        .expect(201);

      const stats = (await http().get('/api/dashboard/stats').set(ctx.auth).expect(200)).body;
      expect(stats.totalProperties).toBe(1);
      expect(stats.occupiedUnits).toBe(1);
      expect(stats.occupancyRate).toBe(100);
    });
  });

  describe('vencimientos del panel', () => {
    it('CP-1981 — el filtro de fin del listado cuenta el fin efectivo (prórroga de palabra incluida)', async () => {
      const ctx = await context('fin');
      const plain = await create(ctx, { status: ContractStatus.Activo, startDate: '2026-01-01', endDate: '2026-12-31' });
      const other = await ctx.mkProperty('Otro depto', 'Av. Libertador');
      const extended = await create(ctx, {
        propertyId: other.id,
        status: ContractStatus.Activo,
        startDate: '2026-01-01',
        endDate: '2026-12-31',
      });
      await http()
        .post(`/api/contracts/${extended.id}/oral-extension`)
        .set(ctx.auth)
        .send({ until: '2027-06-30', note: 'Prórroga de palabra' })
        .expect(201);

      const ids = async (qs: string) =>
        (await http().get(`/api/contracts?${qs}`).set(ctx.auth).expect(200)).body.items.map((c: { id: string }) => c.id);

      expect(await ids('endDateFrom=2026-12-01&endDateTo=2026-12-31')).toEqual([plain.id]);
      expect(await ids('endDateFrom=2027-06-01&endDateTo=2027-06-30')).toEqual([extended.id]);
    });
  });

  describe('revisión del PR: bloqueo, estados y piezas derivadas', () => {
    const patch = (ctx: Awaited<ReturnType<typeof context>>, id: string, body: Record<string, unknown>) =>
      http().patch(`/api/contracts/${id}`).set(ctx.auth).send(body);

    it('CP-2036 — un borrador con depósito en cuotas lleva sus fechas y su moneda al cambiar el inicio y la moneda', async () => {
      const ctx = await context('deposito');
      const draft = await create(ctx);
      await http()
        .put(`/api/contracts/${draft.id}/deposit`)
        .set(ctx.auth)
        .send({ amount: '300000.00', currency: 'ARS', heldBy: 'Inmobiliaria', installments: 3, refundRule: 'PesosActualizado' })
        .expect(200);

      await patch(ctx, draft.id, { startDate: '2026-03-15', rentCurrency: 'USD' }).expect(200);

      const deposit = await prisma.baseClient.contractDeposit.findFirst({
        where: { contractId: draft.id },
        include: { installmentRows: { orderBy: { number: 'asc' } } },
      });
      expect(deposit!.currency).toBe('USD');
      expect(deposit!.refundRule).toBe('MismaMoneda');
      expect(deposit!.installmentRows.map((r) => r.dueDate.toISOString().slice(0, 10))).toEqual([
        '2026-03-15',
        '2026-04-15',
        '2026-05-15',
      ]);
      const contract = await prisma.baseClient.contract.findUnique({ where: { id: draft.id } });
      expect(contract!.depositCurrency).toBe('USD');
    });

    it('CP-2037 — cambiar la propiedad de un borrador con reglas de cargos da 409 y no cambia nada', async () => {
      const ctx = await context('reglas');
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
      const other = await ctx.mkProperty('Otro depto', 'Av. Rivadavia');

      const res = await patch(ctx, draft.id, { propertyId: other.id }).expect(409);
      expect(res.body.error).toBe('CONTRACT_HAS_CHARGE_RULES');
      const after = await prisma.baseClient.contract.findUnique({ where: { id: draft.id } });
      expect(after!.propertyId).toBe(ctx.property.id);
    });

    it('CP-2038 — mover el inicio de un borrador a la fecha de otra versión de reglas da 409', async () => {
      const ctx = await context('choque');
      const draft = await create(ctx);
      const first = await prisma.baseClient.contractTermsVersion.findFirst({ where: { contractId: draft.id } });
      await prisma.baseClient.contractTermsVersion.create({
        data: {
          tenantId: first!.tenantId,
          contractId: draft.id,
          validFrom: new Date('2026-06-01'),
          adjustmentType: first!.adjustmentType,
          adjustmentPeriod: first!.adjustmentPeriod,
          dueDay: first!.dueDay,
        },
      });
      const res = await patch(ctx, draft.id, { startDate: '2026-06-01' }).expect(409);
      expect(res.body.error).toBe('TERMS_VERSION_EXISTS');
    });

    it('CP-2041 — un contrato Rescindido o Archivado solo acepta notas: lo demás da 409 CONTRACT_CLOSED', async () => {
      const ctx = await context('cerrados');
      const terminated = await create(ctx, { status: ContractStatus.Activo });
      await http().post(`/api/contracts/${terminated.id}/terminate`).set(ctx.auth).send({ reason: 'Rescisión de prueba' }).expect(201);
      const res = await patch(ctx, terminated.id, { endDate: '2029-01-01' }).expect(409);
      expect(res.body.error).toBe('CONTRACT_CLOSED');
      await patch(ctx, terminated.id, { notes: 'Cierre revisado' }).expect(200);
      // El cronograma de un contrato cerrado no se vuelve a armar.
      expect(
        await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: terminated.id, status: 'Pending' } }),
      ).toBe(0);

      const archived = await create(ctx, { propertyId: (await ctx.mkProperty('Depto C', 'Calle 3')).id });
      await prisma.baseClient.contract.update({ where: { id: archived.id }, data: { status: ContractStatus.Archivado } });
      const res2 = await patch(ctx, archived.id, { rentAmount: '1.00' }).expect(409);
      expect(res2.body.error).toBe('CONTRACT_CLOSED');
    });

    it('CP-2042 — el fin pactado de un contrato en curso no se adelanta antes de hoy', async () => {
      const ctx = await context('fin-bajo');
      const contract = await create(ctx, { status: ContractStatus.Activo });
      const res = await patch(ctx, contract.id, { endDate: '2026-02-01' }).expect(409);
      expect(res.body.error).toBe('END_DATE_TOO_EARLY');
      expect(res.body.minimum).toEqual(expect.any(String));
      const same = await prisma.baseClient.contract.findUnique({ where: { id: contract.id } });
      expect(same!.endDate.toISOString().slice(0, 10)).toBe('2028-01-01');
    });

    it('CP-2043 — al cambiar el fin, el seguimiento de renovación abierto se mueve a la fecha nueva', async () => {
      const ctx = await context('seguimiento');
      const contract = await create(ctx, { status: ContractStatus.Activo });
      const row = await prisma.baseClient.contract.findUnique({ where: { id: contract.id } });
      await prisma.baseClient.contractFollowUp.create({
        data: { tenantId: row!.tenantId, contractId: contract.id, kind: 'Renovacion', dueDate: new Date('2028-01-01') },
      });
      await patch(ctx, contract.id, { endDate: '2028-06-30' }).expect(200);
      const followUps = await prisma.baseClient.contractFollowUp.findMany({ where: { contractId: contract.id } });
      expect(followUps).toHaveLength(1);
      expect(followUps[0].dueDate.toISOString().slice(0, 10)).toBe('2028-06-30');
    });

    it('CP-2044 — la auditoría del PATCH guarda el antes y el después de lo que cambió', async () => {
      const ctx = await context('auditoria');
      const draft = await create(ctx);
      await patch(ctx, draft.id, { notes: 'Nota nueva', rentAmount: '120000.00' }).expect(200);
      const logs = await prisma.baseClient.auditLog.findMany({
        where: { entity: 'Contract', entityId: draft.id, action: 'UPDATE' },
      });
      expect(logs).toHaveLength(1);
      const entry = logs[0].changes as unknown as { before: Record<string, unknown>; after: Record<string, unknown> };
      expect(entry.after).toMatchObject({ notes: 'Nota nueva' });
      expect(entry.before).toMatchObject({ notes: null });
      expect(entry.before).toHaveProperty('rentAmount');
      expect(entry.after).toHaveProperty('rentAmount');
    });

    it('CP-2045 — con rol Lectura el PATCH del contrato responde 403', async () => {
      const ctx = await context('lectura-patch');
      const draft = await create(ctx);
      const admin = await prisma.baseClient.user.findFirst({ where: { email: 'lectura-patch@correccion.test' } });
      await createUserDirect(prisma, admin!.tenantId, {
        email: 'lee@correccion.test',
        password: 'Password123!',
        role: UserRole.Lectura,
      });
      const lectura = await loginUser(app, 'lee@correccion.test', 'Password123!');
      await http()
        .patch(`/api/contracts/${draft.id}`)
        .set({ Authorization: `Bearer ${lectura.accessToken}` })
        .send({ notes: 'x' })
        .expect(403);
    });

    it('CP-2046 — porcentaje fijo o personalizado sin porcentaje lo rechaza el servidor', async () => {
      const ctx = await context('porcentaje');
      const draft = await create(ctx, { adjustmentType: AdjustmentType.IPC, customAdjustmentPct: undefined });
      const res = await patch(ctx, draft.id, { adjustmentType: AdjustmentType.FixedPercent }).expect(400);
      expect(res.body.message).toMatch(/customAdjustmentPct/);
      await patch(ctx, draft.id, { adjustmentType: AdjustmentType.FixedPercent, customAdjustmentPct: '12.50' }).expect(200);
    });

    it('CP-2047 — la modalidad de ajuste de un contrato activo no cambia por PATCH', async () => {
      const ctx = await context('modalidad');
      const contract = await create(ctx, { status: ContractStatus.Activo });
      for (const body of [{ adjustmentType: AdjustmentType.IPC }, { adjustmentPeriod: AdjustmentPeriod.Anual }]) {
        const res = await patch(ctx, contract.id, body).expect(409);
        expect(res.body.error).toBe('CONTRACT_NOT_DRAFT');
      }
    });

    it('CP-2048 — quitar un garante lo saca de los garantes del período vigente', async () => {
      const ctx = await context('garante-periodo');
      const draft = await create(ctx);
      const guarantor = await ctx.mkPerson('Garante', PersonRole.Garante);
      const added = await http()
        .post(`/api/contracts/${draft.id}/persons`)
        .set(ctx.auth)
        .send({ personId: guarantor.id, role: PersonRole.Garante })
        .expect(201);
      const period = await prisma.baseClient.contractPeriod.findFirst({ where: { contractId: draft.id, seq: 1 } });
      await prisma.baseClient.contractPeriod.update({
        where: { id: period!.id },
        data: { guarantorPersonIds: [guarantor.id] },
      });
      await http().delete(`/api/contracts/${draft.id}/persons/${added.body.id}`).set(ctx.auth).expect(200);
      const after = await prisma.baseClient.contractPeriod.findUnique({ where: { id: period!.id } });
      expect(after!.guarantorPersonIds).toEqual([]);
    });

    it('CP-2049 — una garantía no puede terminar antes de empezar', async () => {
      const ctx = await context('garantia-fechas');
      const draft = await create(ctx);
      const g = (
        await http()
          .post(`/api/contracts/${draft.id}/guarantees`)
          .set(ctx.auth)
          .send({ type: 'Seguro_de_caucion', startDate: '2026-01-01', endDate: '2027-01-01' })
          .expect(201)
      ).body;
      await http()
        .patch(`/api/contracts/${draft.id}/guarantees/${g.id}`)
        .set(ctx.auth)
        .send({ endDate: '2025-12-31' })
        .expect(400);
      await http()
        .post(`/api/contracts/${draft.id}/guarantees`)
        .set(ctx.auth)
        .send({ type: 'Seguro_de_caucion', startDate: '2027-01-01', endDate: '2026-01-01' })
        .expect(400);
    });

    it('CP-2050 — una carga masiva de índices con más de 200 filas se rechaza antes de abrir la transacción', async () => {
      const ctx = await context('bulk');
      const rows = Array.from({ length: 201 }, () => ({ indexType: 'IPC', period: '2026-01-01', value: '1.0' }));
      const res = await http().post('/api/index-data/bulk').set(ctx.auth).send(rows).expect(400);
      expect(res.body.error).toBe('BULK_TOO_LARGE');
    });

    it('CP-2051 — un locador que no figura entre los titulares de la propiedad impide activar', async () => {
      const ctx = await context('titular');
      const draft = await create(ctx);
      const stranger = await ctx.mkPerson('Ajeno', PersonRole.Propietario);
      const property = await prisma.baseClient.property.findUnique({ where: { id: ctx.property.id } });
      await prisma.baseClient.propertyOwnership.create({
        data: { tenantId: property!.tenantId, propertyId: ctx.property.id, personId: stranger.id },
      });
      const failed = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).expect(400);
      expect(failed.body.problems).toEqual([expect.objectContaining({ code: 'LESSOR_NOT_TITULAR' })]);
    });

    it('CP-2052 — el panel no suma monedas: los alquileres en dólares van en su propio bloque', async () => {
      const ctx = await context('moneda');
      await create(ctx, { status: ContractStatus.Activo });
      const other = await ctx.mkProperty('Depto USD', 'Av. Alem');
      await create(ctx, { propertyId: other.id, status: ContractStatus.Activo, rentCurrency: 'USD', rentAmount: '800.00' });
      const stats = (await http().get('/api/dashboard/stats').set(ctx.auth).expect(200)).body;
      expect(stats.monthlyRentRoll).toBe(100000);
      expect(stats.byCurrency).toEqual([expect.objectContaining({ currency: 'USD', monthlyRentRoll: 800, activeContracts: 1 })]);
    });

    it('CP-2053 — "Cargar más" de avisos sigue al último visto aunque se marquen leídos mientras tanto', async () => {
      const ctx = await context('avisos');
      const user = await prisma.baseClient.user.findFirst({ where: { email: 'avisos@correccion.test' } });
      for (let i = 0; i < 5; i++) {
        await prisma.baseClient.notification.create({
          data: {
            tenantId: user!.tenantId,
            userId: user!.id,
            type: 'SystemAlert',
            title: `Aviso ${i}`,
            message: 'm',
            createdAt: new Date(Date.UTC(2026, 10, 1, 12, i)),
          },
        });
      }
      const first = (await http().get('/api/notifications?limit=2&isRead=false').set(ctx.auth).expect(200)).body;
      expect(first.items.map((n: { title: string }) => n.title)).toEqual(['Aviso 4', 'Aviso 3']);
      // Se marcan leídos los dos ya vistos: con paginación por página el siguiente salteaba avisos.
      for (const n of first.items) await http().patch(`/api/notifications/${n.id}/read`).set(ctx.auth).expect(200);
      const last = first.items[first.items.length - 1];
      const next = (
        await http()
          .get(`/api/notifications?limit=2&isRead=false&before=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`)
          .set(ctx.auth)
          .expect(200)
      ).body;
      expect(next.items.map((n: { title: string }) => n.title)).toEqual(['Aviso 2', 'Aviso 1']);
    });
  });
});
