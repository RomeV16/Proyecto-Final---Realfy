import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';

/**
 * Un contrato Activo sin fin real ocupa la propiedad sin fin, siempre: el generador lo sigue liquidando hasta que
 * alguien decide su final (CP-3338 a CP-3343, ADR-0023). Para cargar con anticipación al inquilino siguiente, el mismo
 * pedido fija el fin real del anterior (`closePrevious: { contractId, endsOn }`); desde el día siguiente deja de
 * facturarse y de ocupar la propiedad.
 */
describe('Contratos: el activo sin fin real y el contrato siguiente (e2e)', () => {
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
  const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@activo-sin-fin.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    let seq = 0;
    const property = (
      await http()
        .post('/api/properties')
        .set(auth)
        .send({ title: 'Depto activo sin fin', type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: '742', city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
        .expect(201)
    ).body;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@activo-sin-fin.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    return { auth, property, owner, mkPerson };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  async function create(ctx: Ctx, startDate: string, endDate: string, status: ContractStatus, extra: Record<string, unknown> = {}) {
    const tenant = await ctx.mkPerson('Ana', PersonRole.Inquilino);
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
        ...extra,
      })
      .then((res) => res);
  }
  async function expectStatus(pending: Promise<request.Response>, status: number): Promise<request.Response> {
    const res = await pending;
    expect({ status: res.status, body: res.status === status ? undefined : res.body }).toEqual({ status, body: undefined });
    return res;
  }
  const row = (id: string) => prisma.baseClient.contract.findUniqueOrThrow({ where: { id } });
  const liq = (contractId: string, period: string) => prisma.baseClient.liquidacion.findFirst({ where: { contractId, period: new Date(`${period}T00:00:00.000Z`), status: { not: 'Anulada' } } });
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);

  it('CP-3338 — el escenario del revisor: C1 activo hasta el 30/11 sin fin real; cargar C2 desde el 01/12 responde 409 con el fin sugerido; con `closePrevious.endsOn` se crea, diciembre se factura solo a C2 y la entrega de C1 funciona', async () => {
    const ctx = await context('revisor');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2026-11-30', ContractStatus.Activo), 201)).body;

    const blocked = await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Activo), 409);
    expect(blocked.body).toMatchObject({
      error: 'PREVIOUS_CONTRACT_OPEN',
      previous: { id: c1.id, startDate: '2025-12-01', endDate: '2026-11-30', tenants: ['Ana Prueba'] },
      suggestedEndsOn: '2026-11-30',
    });

    const c2 = (await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Activo, { closePrevious: { contractId: c1.id, endsOn: '2026-11-30' } }), 201)).body;
    const fixed = await row(c1.id);
    expect({ status: fixed.status, actualEndDate: iso(fixed.actualEndDate) }).toEqual({ status: 'Activo', actualEndDate: '2026-11-30' });
    const audit = await prisma.baseClient.auditLog.findMany({ where: { entityId: c1.id } });
    expect(audit.some((a) => JSON.stringify(a.changes).includes('"operation":"end-fixed-for-next-contract"'))).toBe(true);

    await post(ctx, 'liquidaciones/generate', { month: 12, year: 2026 }).expect(201);
    expect(await liq(c1.id, '2026-12-01')).toBeNull();
    expect(await liq(c2.id, '2026-12-01')).not.toBeNull();

    await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-30' }).expect(201);
    expect(await row(c1.id)).toMatchObject({ status: 'Vencido', isActive: false });
  });

  it('CP-3339 — el fin del anterior: no antes de su inicio, anterior al inicio del nuevo, con el campo que corresponde y sin liquidaciones que cubran días posteriores (las lista y no las toca)', async () => {
    const ctx = await context('validaciones');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2026-11-30', ContractStatus.Activo), 201)).body;
    const close = (field: Record<string, string>) => ({ closePrevious: { contractId: c1.id, ...field } });
    expect((await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Activo, close({ endsOn: '2026-12-01' })), 400)).body.error).toBe('PREVIOUS_END_NOT_BEFORE_START');
    expect((await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Activo, close({ endsOn: '2025-11-30' })), 400)).body.error).toBe('PREVIOUS_END_BEFORE_START');
    expect((await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Activo, close({ deliveredOn: '2026-11-30' })), 400)).body.error).toBe('CLOSE_PREVIOUS_WRONG_FIELD');

    await post(ctx, 'liquidaciones/generate', { month: 11, year: 2026 }).expect(201);
    const nov = (await liq(c1.id, '2026-11-01'))!;
    const res = await expectStatus(create(ctx, '2026-11-16', '2028-11-15', ContractStatus.Activo, close({ endsOn: '2026-11-15' })), 409);
    expect(res.body).toMatchObject({ error: 'PREVIOUS_HAS_LATER_SETTLEMENTS', settlements: [{ id: nov.id, period: '2026-11-01' }] });
    expect(await row(c1.id)).toMatchObject({ actualEndDate: null });
    expect(Number((await liq(c1.id, '2026-11-01'))!.total)).toBe(Number(nov.total));
    expect(await prisma.baseClient.contract.count({ where: { propertyId: ctx.property.id } })).toBe(1);
  });

  it('CP-3340 — activar un borrador: 409 con el fin sugerido y, con `closePrevious.endsOn`, activa y fija el fin real del anterior', async () => {
    const ctx = await context('activar');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2026-11-30', ContractStatus.Activo), 201)).body;
    const draft = (await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Borrador), 201)).body;
    expect((await post(ctx, `contracts/${draft.id}/activate`).expect(409)).body).toMatchObject({ error: 'PREVIOUS_CONTRACT_OPEN', suggestedEndsOn: '2026-11-30' });
    await post(ctx, `contracts/${draft.id}/activate`, { closePrevious: { contractId: c1.id, endsOn: '2026-11-30' } }).expect(201);
    expect(iso((await row(c1.id)).actualEndDate)).toBe('2026-11-30');
  });

  it('CP-3341 — `closePrevious` al crear un borrador se rechaza (solo cierra al crear un contrato activo)', async () => {
    const ctx = await context('borrador');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2026-11-30', ContractStatus.Activo), 201)).body;
    const res = await expectStatus(create(ctx, '2026-12-01', '2028-11-30', ContractStatus.Borrador, { closePrevious: { contractId: c1.id, endsOn: '2026-11-30' } }), 400);
    expect(res.body.error).toBe('CLOSE_PREVIOUS_ONLY_ACTIVE');
    expect(await row(c1.id)).toMatchObject({ actualEndDate: null });
  });

  it('CP-3342 — extender, prorrogar o renovar un activo con el fin pactado vencido controla los días que agrega desde su último día cubierto, no desde un fin abierto', async () => {
    const ctx = await context('extender');
    const c1 = (await expectStatus(create(ctx, '2025-01-01', '2026-10-31', ContractStatus.Activo), 201)).body;
    // Un dato de antes: otro alquiler activo desde el 01/11 (con la regla de ocupación ya no se crea por la API).
    const c2 = (await expectStatus(create(ctx, '2026-11-01', '2028-10-31', ContractStatus.Borrador), 201)).body;
    await prisma.baseClient.contract.update({ where: { id: c2.id }, data: { status: 'Activo', isActive: true, actualEndDate: new Date('2028-10-31T00:00:00.000Z') } });
    const overlaps = (res: request.Response) => res.body.problems?.some((p: any) => p.code === 'OVERLAPPING_CONTRACT' && p.contractId === c2.id);

    expect(overlaps(await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2027-06-30', note: 'Se queda' }).expect(400))).toBe(true);
    expect(overlaps(await post(ctx, `contracts/${c1.id}/renew`, { start: '2026-11-01', end: '2028-10-31', rent: '120000' }).expect(400))).toBe(true);
    expect(overlaps(await http().patch(`/api/contracts/${c1.id}`).set(ctx.auth).send({ endDate: '2027-06-30' }).expect(400))).toBe(true);
  });
});
