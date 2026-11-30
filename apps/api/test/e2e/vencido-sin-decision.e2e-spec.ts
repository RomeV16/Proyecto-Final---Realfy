import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser, listeningUrl } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType, UserRole } from '@realfy/shared';

/**
 * Un vencido «sin decisión» (sigue activo, sin fecha de cierre, sin fin real ni entrega) ocupa la propiedad sin fin
 * (CP-3330 a CP-3336, ADR-0023). Crear o activar otro alquiler sobre esa propiedad responde 409 con el contrato anterior y
 * la fecha de entrega sugerida; la misma petición con `closePrevious` registra la entrega del anterior, con el mismo
 * código que «Registrar entrega», y después crea o activa el nuevo, en una sola transacción.
 */
describe('Contratos: el vencido sin decisión y el contrato siguiente (e2e)', () => {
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

  // Un servidor que escucha una sola vez: CP-3334 lanza dos altas a la vez (ver `listeningUrl`).
  let url: string;
  beforeAll(async () => {
    url = await listeningUrl(app);
  });
  const http = () => request(url);
  const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@sin-decision.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    let seq = 0;
    const property = (
      await http()
        .post('/api/properties')
        .set(auth)
        .send({ title: 'Depto sin decisión', type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: '742', city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
        .expect(201)
    ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@sin-decision.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    return { auth, property, owner, mkPerson, tenantId: user.user.tenantId as string };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  function body(ctx: Ctx, tenantId: string, startDate: string, endDate: string, status: ContractStatus, extra: Record<string, unknown> = {}) {
    return {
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
        { personId: tenantId, role: PersonRole.Inquilino },
      ],
      guarantees: [],
      ...extra,
    };
  }
  async function create(ctx: Ctx, startDate: string, endDate: string, status: ContractStatus, extra: Record<string, unknown> = {}, auth = ctx.auth) {
    const tenant = await ctx.mkPerson('Inquilina', PersonRole.Inquilino);
    return http().post('/api/contracts').set(auth).send(body(ctx, tenant.id, startDate, endDate, status, extra)).then((res) => res);
  }
  /** El vencido «sin decisión»: activo del 01/09/2025 al 31/08/2026, pasado a Vencido como lo deja una importación. */
  async function undecided(ctx: Ctx) {
    const tenant = await ctx.mkPerson('Ana', PersonRole.Inquilino);
    const c = (await http().post('/api/contracts').set(ctx.auth).send(body(ctx, tenant.id, '2025-09-01', '2026-08-31', ContractStatus.Activo)).expect(201)).body;
    await prisma.baseClient.contract.update({ where: { id: c.id }, data: { status: 'Vencido', isActive: true, closedAt: null } });
    return c;
  }
  /** Espera el estado de la respuesta y la devuelve (con el cuerpo a la vista si no coincide). */
  async function expectStatus(pending: Promise<request.Response>, status: number): Promise<request.Response> {
    const res = await pending;
    expect({ status: res.status, body: res.status === status ? undefined : res.body }).toEqual({ status, body: undefined });
    return res;
  }
  const row = (id: string) => prisma.baseClient.contract.findUniqueOrThrow({ where: { id } });

  it('CP-3330 — crear un activo sobre una propiedad con un vencido sin decisión responde 409 con el anterior, su inquilino y la entrega sugerida (el menor entre su fin pactado y el día anterior al nuevo)', async () => {
    const ctx = await context('alta-409');
    const prev = await undecided(ctx);
    const res = await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo), 409);
    expect(res.body).toMatchObject({
      error: 'PREVIOUS_CONTRACT_UNDECIDED',
      previous: { id: prev.id, startDate: '2025-09-01', endDate: '2026-08-31', tenants: ['Ana Prueba'] },
      suggestedDeliveredOn: '2026-08-31',
    });
    // Empezando antes del fin pactado, la sugerida es el día anterior al nuevo.
    expect((await expectStatus(create(ctx, '2026-08-01', '2028-07-31', ContractStatus.Activo), 409)).body.suggestedDeliveredOn).toBe('2026-07-31');
    expect(await prisma.baseClient.contract.count({ where: { propertyId: ctx.property.id } })).toBe(1);
  });

  it('CP-3331 — con `closePrevious` registra la entrega del anterior (como «Registrar entrega») y crea el nuevo en la misma transacción', async () => {
    const ctx = await context('alta-cierra');
    const prev = await undecided(ctx);
    const res = await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, { closePrevious: { contractId: prev.id, deliveredOn: '2026-11-10' } }), 201);
    expect(res.body.status).toBe('Activo');
    const closed = await row(prev.id);
    expect(closed).toMatchObject({ status: 'Vencido', isActive: false });
    expect(closed.closedAt).not.toBeNull();
    expect({ deliveredAt: iso(closed.deliveredAt), actualEndDate: iso(closed.actualEndDate) }).toEqual({ deliveredAt: '2026-11-10', actualEndDate: '2026-11-10' });
    const audit = await prisma.baseClient.auditLog.findMany({ where: { entityId: prev.id } });
    expect(audit.some((a) => (a.changes as any)?.metadata?.operation === 'handover' || JSON.stringify(a.changes).includes('"operation":"handover"'))).toBe(true);
  });

  it('CP-3332 — activar un borrador: 409 con la sugerencia y, con `closePrevious`, activa y deja el anterior entregado', async () => {
    const ctx = await context('activar');
    const prev = await undecided(ctx);
    const draft = (await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Borrador), 201)).body;
    const blocked = await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).send({}).expect(409);
    expect(blocked.body).toMatchObject({ error: 'PREVIOUS_CONTRACT_UNDECIDED', previous: { id: prev.id }, suggestedDeliveredOn: '2026-08-31' });
    await http().post(`/api/contracts/${draft.id}/activate`).set(ctx.auth).send({ closePrevious: { contractId: prev.id, deliveredOn: '2026-08-31' } }).expect(201);
    expect((await row(draft.id)).status).toBe('Activo');
    expect(iso((await row(prev.id)).deliveredAt)).toBe('2026-08-31');
  });

  it('CP-3333 — la entrega del anterior tiene que ser anterior al inicio del nuevo y no futura, del vencido de esa propiedad, y solo la registra quien puede registrar una entrega', async () => {
    const ctx = await context('validaciones');
    const prev = await undecided(ctx);
    const close = (deliveredOn: string, contractId = prev.id) => ({ closePrevious: { contractId, deliveredOn } });
    expect((await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, close('2026-11-15')), 400)).body.error).toBe('PREVIOUS_DELIVERY_NOT_BEFORE_START');
    expect((await expectStatus(create(ctx, '2099-11-15', '2100-11-14', ContractStatus.Activo, close('2099-01-01')), 400)).body.error).toBe('HANDOVER_IN_FUTURE');
    expect((await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, close('2026-11-10', '00000000-0000-4000-8000-000000000000')), 409)).body.error).toBe('PREVIOUS_CONTRACT_MISMATCH');
    await createUserDirect(prisma, ctx.tenantId, { email: 'ventas@sin-decision.test', password: 'Password123!', role: UserRole.Ventas });
    const ventas = { Authorization: `Bearer ${(await loginUser(app, 'ventas@sin-decision.test', 'Password123!')).accessToken}` };
    expect((await expectStatus(create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, close('2026-11-10'), ventas), 403)).body.error).toBe('CLOSE_PREVIOUS_FORBIDDEN');
    // Nada quedó a medias: el anterior sigue sin decisión y no hay otro contrato.
    expect(await row(prev.id)).toMatchObject({ status: 'Vencido', isActive: true, closedAt: null, deliveredAt: null });
    expect(await prisma.baseClient.contract.count({ where: { propertyId: ctx.property.id } })).toBe(1);
  });

  it('CP-3334 — dos altas simultáneas que cierran el mismo anterior: una se crea y la otra no; la entrega se registra una sola vez', async () => {
    const ctx = await context('carrera');
    const prev = await undecided(ctx);
    const close = { closePrevious: { contractId: prev.id, deliveredOn: '2026-11-10' } };
    // Las dos terminan antes de seguir (aunque una falle), así nada de esta prueba queda en curso para la siguiente.
    const settled = await Promise.allSettled([
      create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, close),
      create(ctx, '2026-11-15', '2028-11-14', ContractStatus.Activo, close),
    ]);
    const [a, b] = settled.map((s) => {
      if (s.status === 'rejected') throw s.reason;
      return s.value;
    });
    expect([a.status, b.status].filter((s) => s === 201)).toHaveLength(1);
    expect([400, 409]).toContain([a.status, b.status].find((s) => s !== 201));
    expect(await prisma.baseClient.contract.count({ where: { propertyId: ctx.property.id, status: 'Activo' } })).toBe(1);
    const handovers = (await prisma.baseClient.auditLog.findMany({ where: { entityId: prev.id } })).filter((a) => JSON.stringify(a.changes).includes('"operation":"handover"'));
    expect(handovers).toHaveLength(1);
  });

  it('CP-3335 — la prórroga y la renovación del propio vencido sin decisión no chocan consigo mismo', async () => {
    const ctx = await context('propio');
    const prev = await undecided(ctx);
    await http().post(`/api/contracts/${prev.id}/oral-extension`).set(ctx.auth).send({ until: '2027-02-28', note: 'Sigue' }).expect(201);
    expect((await row(prev.id)).status).toBe('Activo');
    const ctx2 = await context('propio-2');
    const other = await undecided(ctx2);
    await http().post(`/api/contracts/${other.id}/renew`).set(ctx2.auth).send({ start: '2026-09-01', end: '2028-08-31', rent: '120000' }).expect(201);
    expect((await row(other.id)).status).toBe('Activo');
  });
});
