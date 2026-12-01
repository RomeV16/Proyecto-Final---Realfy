import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { FollowUpsScheduler } from '../../src/modules/follow-ups/follow-ups.scheduler';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType, todayInAR } from '@realfy/shared';

/**
 * Ninguna operación deja dos contratos facturando u ocupando el mismo día (CP-3346 a CP-3349 y CP-3450 a CP-3455,
 * ADR-0023): la rescisión del anterior, deshacer su prórroga, el paso a Vencido al pasar el fin real, los ajustes
 * posteriores al fin fijado, reactivar un vencido, deshacer una entrega y el importador en modo actualización.
 */
describe('Contratos: ninguna operación agranda la ocupación encima de otro (e2e)', () => {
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
  const REASON = 'Mutuo acuerdo entre las partes';

  async function context(prefix: string) {
    const user = await registerUser(app, { email: `${prefix}@operaciones.test`, password: 'Password123!', firstName: 'Admin', lastName: 'User' });
    const auth = { Authorization: `Bearer ${user.accessToken}` };
    let seq = 0;
    const mkProperty = async (title: string) =>
      (
        await http()
          .post('/api/properties')
          .set(auth)
          .send({ title, type: PropertyType.Departamento, street: 'Av. Siempre Viva', number: String(700 + ++seq), city: 'Córdoba', province: 'Córdoba', area: 60, rooms: 2, bedrooms: 1, bathrooms: 1, price: 200000, currency: 'ARS' })
          .expect(201)
      ).body;
    const property = await mkProperty('Depto operaciones');
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@operaciones.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    const owner = await mkPerson('Locador', PersonRole.Propietario);
    return { auth, property, owner, mkPerson, mkProperty };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  async function create(ctx: Ctx, startDate: string, endDate: string, extra: Record<string, unknown> = {}, propertyId = ctx.property.id) {
    const tenant = await ctx.mkPerson('Ana', PersonRole.Inquilino);
    return http()
      .post('/api/contracts')
      .set(ctx.auth)
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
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
  const post = (ctx: Ctx, path: string, body: Record<string, unknown> = {}) => http().post(`/api/${path}`).set(ctx.auth).send(body);
  const row = (id: string) => prisma.baseClient.contract.findUniqueOrThrow({ where: { id } });

  /**
   * C1 del 01/11/2025 al 31/12/2026 (ajuste anual: el primero, el 01/11/2026, cae después de su fin) con el fin fijado el
   * 31/10/2026 al cargar C2 desde el 01/11/2026.
   */
  async function fixedPair(ctx: Ctx, nextStart = '2026-11-01') {
    const c1 = (await expectStatus(create(ctx, '2025-11-01', '2026-12-31', ANNUAL), 201)).body;
    const c2 = (await expectStatus(create(ctx, nextStart, '2028-10-31', { closePrevious: { contractId: c1.id, endsOn: '2026-10-31' } }), 201)).body;
    expect(iso((await row(c1.id)).actualEndDate)).toBe('2026-10-31');
    return { c1, c2 };
  }
  const ANNUAL = { adjustmentPeriod: AdjustmentPeriod.Anual };
  const runDaily = () => app.get(FollowUpsScheduler).openForAllTenants(todayInAR());
  const liquidacionOf = (contractId: string, period: string) =>
    prisma.baseClient.liquidacion.findFirst({ where: { contractId, period: new Date(`${period}-01T00:00:00.000Z`), status: { not: 'Anulada' } } });

  it('CP-3346 — rescindir el anterior con una fecha posterior a su fin fijado responde 409 con el siguiente y la última fecha posible, con o sin llaves; en su fin fijado y con las llaves, se rescinde', async () => {
    const ctx = await context('rescision');
    const { c1, c2 } = await fixedPair(ctx);
    const noKeys = await post(ctx, `contracts/${c1.id}/terminate`, { reason: REASON }).expect(409);
    expect(noKeys.body).toMatchObject({ error: 'TERMINATION_OVERLAPS_CONTRACT', contract: { id: c2.id, startDate: '2026-11-01' }, latestDate: '2026-10-31' });
    const lateKeys = await post(ctx, `contracts/${c1.id}/terminate`, { reason: REASON, deliveredAt: '2026-11-15' }).expect(409);
    expect(lateKeys.body).toMatchObject({ error: 'TERMINATION_OVERLAPS_CONTRACT', contract: { id: c2.id } });
    // Sin las llaves quedaría pendiente de entrega (ocupa sin fin) encima de C2: también en su fin fijado.
    expect((await post(ctx, `contracts/${c1.id}/terminate`, { reason: REASON, terminationDate: '2026-10-31' }).expect(409)).body.error).toBe('TERMINATION_OVERLAPS_CONTRACT');
    expect(await row(c1.id)).toMatchObject({ status: 'Activo' });

    await post(ctx, `contracts/${c1.id}/terminate`, { reason: REASON, terminationDate: '2026-10-31', deliveredAt: '2026-10-31' }).expect(201);
    const done = await row(c1.id);
    expect({ status: done.status, actualEndDate: iso(done.actualEndDate), deliveredAt: iso(done.deliveredAt) }).toEqual({ status: 'Rescindido', actualEndDate: '2026-10-31', deliveredAt: '2026-10-31' });
  });

  it('CP-3347 — deshacer la prórroga del anterior con un contrato posterior deja su fin real en el fin pactado, nunca sin fin; si eso también pisa al posterior, 409', async () => {
    const ctx = await context('deshacer-prorroga');
    const c1 = (await expectStatus(create(ctx, '2025-11-01', '2026-10-31'), 201)).body;
    await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2026-11-15', note: 'Unos días más' }).expect(201);
    await expectStatus(create(ctx, '2026-11-16', '2028-11-15'), 201);
    await post(ctx, `contracts/${c1.id}/oral-extension/undo`).expect(201);
    const undone = await row(c1.id);
    expect({ status: undone.status, actualEndDate: iso(undone.actualEndDate) }).toEqual({ status: 'Activo', actualEndDate: '2026-10-31' });

    // Un dato de antes: el posterior empieza dentro del plazo pactado.
    const ctx2 = await context('deshacer-prorroga-pisa');
    const d1 = (await expectStatus(create(ctx2, '2025-11-01', '2026-10-31'), 201)).body;
    await post(ctx2, `contracts/${d1.id}/oral-extension`, { until: '2026-11-15', note: 'Unos días más' }).expect(201);
    const d2 = (await expectStatus(create(ctx2, '2026-11-16', '2028-11-15'), 201)).body;
    await prisma.baseClient.contract.update({ where: { id: d2.id }, data: { startDate: new Date('2026-10-20T00:00:00.000Z') } });
    const res = await post(ctx2, `contracts/${d1.id}/oral-extension/undo`).expect(409);
    expect(res.body.error).toBe('EXTENSION_UNDO_OVERLAPS_CONTRACT');
    expect(iso((await row(d1.id)).actualEndDate)).toBe('2026-11-15');
  });

  it('CP-3348 — al pasar su fin real, el proceso diario pasa al activo a Vencido decidido (sin facturar ni ocupar más allá); una prórroga vigente no cambia; la entrega posterior al siguiente se registra en el fin fijado con la fecha real informada; ya no se rescinde', async () => {
    const ctx = await context('proceso');
    const { c1, c2 } = await fixedPair(ctx);
    const other = await ctx.mkProperty('Depto con prórroga vigente');
    const vigente = (await expectStatus(create(ctx, '2025-01-01', '2026-10-31', {}, other.id), 201)).body;
    await post(ctx, `contracts/${vigente.id}/oral-extension`, { until: '2027-03-31', note: 'Sigue' }).expect(201);

    await runDaily();

    expect(await row(c1.id)).toMatchObject({ status: 'Vencido', isActive: false, closedAt: null, deliveredAt: null });
    expect(iso((await row(c1.id)).actualEndDate)).toBe('2026-10-31');
    expect(await row(vigente.id)).toMatchObject({ status: 'Activo', isActive: true });
    // Sin facturar más: la generación de noviembre no le crea nada a C1.
    await post(ctx, 'liquidaciones/generate', { month: 11, year: 2026 }).expect(201);
    expect(await prisma.baseClient.liquidacion.count({ where: { contractId: c1.id, period: new Date('2026-11-01T00:00:00.000Z') } })).toBe(0);
    // Ya no se rescinde.
    expect((await post(ctx, `contracts/${c1.id}/terminate`, { reason: REASON }).expect(409)).body.error).toBe('CONTRACT_NOT_ACTIVE');

    const late = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-11-10' }).expect(409);
    expect(late.body).toMatchObject({ error: 'HANDOVER_OVERLAPS_CONTRACT', contract: { id: c2.id }, latestHandover: '2026-10-31' });
    const res = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-10-31', reportedDeliveredAt: '2026-11-10' }).expect(201);
    expect(res.body.handover.reportedDeliveredAt).toBe('2026-11-10');
    const delivered = await row(c1.id);
    expect({ status: delivered.status, deliveredAt: iso(delivered.deliveredAt), actualEndDate: iso(delivered.actualEndDate) }).toEqual({ status: 'Vencido', deliveredAt: '2026-10-31', actualEndDate: '2026-10-31' });
    expect(delivered.closedAt).not.toBeNull();
  });

  it('CP-3349 — al fijar el fin del anterior se quitan los ajustes calculados y programados posteriores a ese día', async () => {
    const ctx = await context('ajustes');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2027-11-30'), 201)).body;
    const schedule = await prisma.baseClient.adjustmentSchedule.findFirstOrThrow({ where: { contractId: c1.id, nextAdjustmentDate: new Date('2026-12-01T00:00:00.000Z') } });
    await post(ctx, `contracts/${c1.id}/adjustments/calculate`, { scheduleId: schedule.id }).expect(201);
    expect(await prisma.baseClient.contractAdjustment.count({ where: { contractId: c1.id, appliedAt: null, adjustmentDate: { gt: new Date('2026-11-30T00:00:00.000Z') } } })).toBe(1);

    await expectStatus(create(ctx, '2026-12-01', '2028-11-30', { closePrevious: { contractId: c1.id, endsOn: '2026-11-30' } }), 201);
    expect(await prisma.baseClient.contractAdjustment.count({ where: { contractId: c1.id, appliedAt: null, adjustmentDate: { gt: new Date('2026-11-30T00:00:00.000Z') } } })).toBe(0);
    expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: c1.id, nextAdjustmentDate: { gt: new Date('2026-11-30T00:00:00.000Z') } } })).toBe(0);
  });

  it('CP-3451 — reactivar un vencido (prórroga o renovación) sobre un contrato posterior responde 400 con ese contrato', async () => {
    const ctx = await context('reactivar');
    const { c1, c2 } = await fixedPair(ctx);
    await runDaily();
    expect((await row(c1.id)).status).toBe('Vencido');
    const overlaps = (res: request.Response) => res.body.problems?.some((p: any) => p.code === 'OVERLAPPING_CONTRACT' && p.contractId === c2.id);
    expect(overlaps(await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2027-06-30', note: 'Vuelve' }).expect(400))).toBe(true);
    expect(overlaps(await post(ctx, `contracts/${c1.id}/renew`, { start: '2026-11-01', end: '2028-10-31', rent: '120000' }).expect(400))).toBe(true);
  });

  it('CP-3452 — deshacer la entrega de un activo que ya tiene un contrato posterior responde 400 OVERLAPPING_CONTRACT con ese contrato (volvería a ocupar sin fin)', async () => {
    const ctx = await context('deshacer-entrega');
    const c1 = (await expectStatus(create(ctx, '2025-10-01', '2026-10-31'), 201)).body;
    await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-10-31' }).expect(201);
    const c2 = (await expectStatus(create(ctx, '2026-11-01', '2028-10-31'), 201)).body;
    const res = await post(ctx, `contracts/${c1.id}/handover/undo`).expect(400);
    expect(res.body.problems).toEqual([expect.objectContaining({ code: 'OVERLAPPING_CONTRACT', contractId: c2.id })]);
    expect((await row(c1.id)).status).toBe('Vencido');
  });

  it('CP-3456 — el proceso diario solo pasa a Vencido al activo con el fin real pasado que tiene un contrato posterior ya vigente: una prórroga vencida sin posterior, o con el posterior todavía por empezar, sigue Activa', async () => {
    const ctx = await context('alcance');
    const vencida = (await expectStatus(create(ctx, '2025-11-01', '2026-08-31', ANNUAL), 201)).body;
    await post(ctx, `contracts/${vencida.id}/oral-extension`, { until: '2026-09-30', note: 'Un mes' }).expect(201);
    const other = await ctx.mkProperty('Depto con el siguiente por empezar');
    const first = (await expectStatus(create(ctx, '2025-11-01', '2026-12-31', ANNUAL, other.id), 201)).body;
    // El siguiente empieza dentro de 45 días, siempre después de hoy (una fecha fija deja de estar «por empezar»).
    const hoy = todayInAR();
    const dia = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
    const desde = dia(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() + 45);
    const hasta = dia(hoy.getUTCFullYear() + 2, hoy.getUTCMonth(), hoy.getUTCDate() + 44);
    await expectStatus(create(ctx, desde, hasta, { closePrevious: { contractId: first.id, endsOn: '2026-10-31' } }, other.id), 201);

    const summary = await runDaily();

    expect(summary.expired).toBe(0);
    for (const id of [vencida.id, first.id]) expect(await row(id)).toMatchObject({ status: 'Activo', isActive: true });
    // La prórroga vencida conserva todas sus operaciones: se puede deshacer.
    await post(ctx, `contracts/${vencida.id}/oral-extension/undo`).expect(201);
  });

  it('CP-3457 — el ajuste de un mes ya facturado que espera el índice no se saltea: el contrato sigue Activo hasta que se calcula, la generación recalcula octubre y recién entonces pasa a Vencido', async () => {
    const ctx = await context('ajuste-pendiente');
    const c1 = (await expectStatus(create(ctx, '2026-07-01', '2028-06-30', { adjustmentType: AdjustmentType.IPC, adjustmentPeriod: AdjustmentPeriod.Trimestral, customAdjustmentPct: undefined }), 201)).body;
    await expectStatus(create(ctx, '2026-11-01', '2028-10-31', { closePrevious: { contractId: c1.id, endsOn: '2026-10-31' } }), 201);
    const { tenantId } = await row(c1.id);
    const ipc = (month: string, value: string) =>
      prisma.baseClient.indexData.create({ data: { tenantId, indexType: 'IPC', period: new Date(`${month}-01T00:00:00.000Z`), value, source: 'INDEC' } });
    const october = () => prisma.baseClient.adjustmentSchedule.findFirstOrThrow({ where: { contractId: c1.id, nextAdjustmentDate: new Date('2026-10-01T00:00:00.000Z') } });
    // Fijar el fin no quita el ajuste del 01/10: su mes se factura.
    expect((await october()).status).toBe('Pending');
    await ipc('2026-07', '2.000000');
    await post(ctx, 'liquidaciones/generate', { month: 10, year: 2026 }).expect(201);
    expect(Number((await liquidacionOf(c1.id, '2026-10'))!.total)).toBe(100000);

    await runDaily();
    expect(await row(c1.id)).toMatchObject({ status: 'Activo', isActive: true });
    expect((await october()).status).toBe('Pending');

    await ipc('2026-08', '3.000000');
    await post(ctx, 'liquidaciones/generate', { month: 10, year: 2026 }).expect(201);
    expect((await october()).status).toBe('Applied');
    let total = 0;
    for (let i = 0; i < 20 && total !== 105060; i++) {
      total = Number((await liquidacionOf(c1.id, '2026-10'))!.total);
      if (total !== 105060) await new Promise((r) => setTimeout(r, 250));
    }
    expect(total).toBe(105060);

    await runDaily();
    expect(await row(c1.id)).toMatchObject({ status: 'Vencido', isActive: false, closedAt: null });
    expect(await prisma.baseClient.adjustmentSchedule.count({ where: { contractId: c1.id, status: 'Pending' } })).toBe(0);
  });

  it('CP-3458 — fijar el fin del anterior conserva el ajuste calculado de un mes que todavía se factura', async () => {
    const ctx = await context('ajuste-que-se-factura');
    const c1 = (await expectStatus(create(ctx, '2025-12-01', '2027-11-30'), 201)).body;
    const june = await prisma.baseClient.adjustmentSchedule.findFirstOrThrow({ where: { contractId: c1.id, nextAdjustmentDate: new Date('2026-06-01T00:00:00.000Z') } });
    await post(ctx, `contracts/${c1.id}/adjustments/calculate`, { scheduleId: june.id }).expect(201);
    await expectStatus(create(ctx, '2026-12-01', '2028-11-30', { closePrevious: { contractId: c1.id, endsOn: '2026-11-30' } }), 201);
    expect(await prisma.baseClient.contractAdjustment.count({ where: { contractId: c1.id, adjustmentDate: new Date('2026-06-01T00:00:00.000Z') } })).toBe(1);
    expect((await prisma.baseClient.adjustmentSchedule.findUniqueOrThrow({ where: { id: june.id } })).status).not.toBe('Skipped');
  });

  it('CP-3460 — la entrega anterior al fin real de un contrato ya Vencido por su fin real prorratea el último mes (100.000 → 48.387,10) y se deshace', async () => {
    const ctx = await context('entrega-anterior');
    const { c1 } = await fixedPair(ctx);
    await post(ctx, 'liquidaciones/generate', { month: 10, year: 2026 }).expect(201);
    expect(Number((await liquidacionOf(c1.id, '2026-10'))!.total)).toBe(100000);
    await runDaily();
    expect((await row(c1.id)).status).toBe('Vencido');

    const res = await post(ctx, `contracts/${c1.id}/handover`, { deliveredAt: '2026-10-15' }).expect(201);
    expect(res.body.handover.recalculatedPeriods).toEqual(['2026-10']);
    expect(Number((await liquidacionOf(c1.id, '2026-10'))!.total)).toBe(48387.1);
    const delivered = await row(c1.id);
    expect({ actualEndDate: iso(delivered.actualEndDate), deliveredAt: iso(delivered.deliveredAt), closed: delivered.closedAt !== null }).toEqual({ actualEndDate: '2026-10-15', deliveredAt: '2026-10-15', closed: true });

    await post(ctx, `contracts/${c1.id}/handover/undo`).expect(201);
    const undone = await row(c1.id);
    expect({ status: undone.status, isActive: undone.isActive, closedAt: undone.closedAt, deliveredAt: undone.deliveredAt, actualEndDate: iso(undone.actualEndDate) }).toEqual({ status: 'Vencido', isActive: false, closedAt: null, deliveredAt: null, actualEndDate: '2026-10-31' });
    expect(Number((await liquidacionOf(c1.id, '2026-10'))!.total)).toBe(100000);
  });

  it('CP-3461 — la prórroga cargada por error de un contrato ya Vencido por su fin real se deshace: vuelve al fin pactado y sigue Vencido', async () => {
    const ctx = await context('deshacer-prorroga-vencido');
    const c1 = (await expectStatus(create(ctx, '2025-11-01', '2026-09-30', ANNUAL), 201)).body;
    await post(ctx, `contracts/${c1.id}/oral-extension`, { until: '2026-10-31', note: 'Por error' }).expect(201);
    await expectStatus(create(ctx, '2026-11-01', '2028-10-31'), 201);
    await runDaily();
    expect((await row(c1.id)).status).toBe('Vencido');

    await post(ctx, `contracts/${c1.id}/oral-extension/undo`).expect(201);
    const undone = await row(c1.id);
    expect({ status: undone.status, isActive: undone.isActive, closedAt: undone.closedAt, actualEndDate: iso(undone.actualEndDate) }).toEqual({ status: 'Vencido', isActive: false, closedAt: null, actualEndDate: '2026-09-30' });
  });

  it('CP-3462 — al pasar a Vencido por su fin real se cierran sus seguimientos abiertos (sin resultado, como la rescisión) y la auditoría los guarda', async () => {
    const ctx = await context('seguimientos');
    const { c1 } = await fixedPair(ctx);
    const { tenantId } = await row(c1.id);
    const followUp = await prisma.baseClient.contractFollowUp.create({ data: { tenantId, contractId: c1.id, kind: 'Devolucion', dueDate: new Date('2026-10-31T00:00:00.000Z') } });
    await runDaily();
    expect(await prisma.baseClient.contractFollowUp.findUniqueOrThrow({ where: { id: followUp.id } })).toMatchObject({ status: 'Cerrado', outcome: 'Pendiente' });
    expect(await prisma.baseClient.contractFollowUp.count({ where: { contractId: c1.id, status: 'Abierto' } })).toBe(0);
    const audit = await prisma.baseClient.auditLog.findFirstOrThrow({ where: { entity: 'Contract', entityId: c1.id, changes: { path: ['operation'], equals: 'expired-at-real-end' } } });
    expect((audit.changes as any).followUpIds).toContain(followUp.id);
  });
});
