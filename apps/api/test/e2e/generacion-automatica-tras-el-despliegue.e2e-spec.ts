import { hostname, userInfo } from 'node:os';
import { INestApplication, type INestApplicationContext } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentsScheduler } from '../../src/modules/index-data/adjustments.scheduler';
import { LiquidacionesScheduler } from '../../src/modules/liquidaciones/liquidaciones.scheduler';
import { LiquidacionesService } from '../../src/modules/liquidaciones/liquidaciones.service';
import { createRentMaintenanceContext, rentMaintenanceCli, runRentMaintenanceCommand } from '../../src/operations/rent-maintenance.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { UserRole, PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod, todayInAR } from '@realfy/shared';

const PASSWORD = 'Password123!';

/**
 * Lo que hace la generación AUTOMÁTICA (el proceso diario de las 07:30) cuando una inmobiliaria
 * tiene meses anteriores al cambio para revisar a mano sin resolver y el proceso de las 07:00 acaba
 * de crear el definitivo de un provisorio. Contratos sintéticos: IPC trimestral, $100.000 desde el
 * 1/9/2026; el provisorio de diciembre es 104.550 y el definitivo 105.060 (diferencia 510 por mes).
 *
 * - A: diciembre se emitió con el provisorio ANTES del cambio (sin base guardada); enero, después.
 * - B: diciembre se emitió con 100.000 antes del cambio, el provisorio se aplicó tarde y quedó un
 *   cargo del mecanismo anterior por 4.550 sin mes («no incluida en la liquidación de 2026-12»);
 *   enero, después del cambio.
 */
describe('La generación automática con meses a revisar a mano pendientes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  /** El contexto propio del comando de operación, como lo crea `node dist/main mantenimiento-alquileres`. */
  let cli: INestApplicationContext;
  /** El mismo, con escritura: el que abre `--aplicar`. */
  let cliApply: INestApplicationContext;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    cli = await createRentMaintenanceContext({ readOnly: true, logger: false });
    cliApply = await createRentMaintenanceContext({ readOnly: false, logger: false });
  });

  afterAll(async () => {
    await cli.close();
    await cliApply.close();
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const P = 104550;
  const D = 105060;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);
  let unit = 0;

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Ada', lastName: 'Admin' });
    const login = async (role: UserRole) => {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      return (await loginUser(app, email, PASSWORD)).accessToken as string;
    };
    const gerente = await login(UserRole.Gerente);
    const ventas = await login(UserRole.Ventas);
    const liquidaciones = await login(UserRole.Liquidaciones);
    await rawPrisma().tenant.update({ where: { id: admin.user.tenantId }, data: { name: `Inmobiliaria ${tag}` } });
    return { tenantId: admin.user.tenantId as string, admin: admin.accessToken as string, gerente, ventas, liquidaciones };
  }

  async function createContract(token: string) {
    const person = async (firstName: string) => (await post(token, '/persons', { firstName, lastName: 'Sintética' }).expect(201)).body.id;
    const owner = await person('Olga');
    const tenant = await person('Ines');
    await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    unit += 1;
    const property = await post(token, '/properties', { title: `Unidad ${unit}`, type: PropertyType.Departamento }).expect(201);
    const res = await post(token, '/contracts', {
      propertyId: property.body.id,
      contractType: ContractType.Alquiler,
      status: ContractStatus.Activo,
      startDate: '2026-09-01T00:00:00.000Z',
      endDate: '2028-08-31T00:00:00.000Z',
      rentAmount: '100000.00',
      rentCurrency: 'ARS',
      adjustmentType: AdjustmentType.IPC,
      adjustmentPeriod: AdjustmentPeriod.Trimestral,
      guarantees: [],
      persons: [
        { personId: owner, role: PersonRole.Propietario },
        { personId: tenant, role: PersonRole.Inquilino },
      ],
    }).expect(201);
    return res.body as { id: string };
  }

  const ipc = (tenantId: string, month: string, value: string, isEstimate = false) =>
    prisma.baseClient.indexData.create({
      data: { tenantId, indexType: 'IPC', period: new Date(`${month}-01T00:00:00.000Z`), value, source: 'INDEC', isEstimate, estimateSource: isEstimate ? 'REM' : null },
    });
  const officialOctober = (tenantId: string) =>
    prisma.baseClient.indexData.updateMany({
      where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
      data: { value: '3.000000', isEstimate: false, estimateSource: null },
    });
  const generate = (token: string, month: number, year: number) => post(token, '/liquidaciones/generate', { month, year }).expect(201);
  const detail = async (token: string, id: string) => (await get(token, `/liquidaciones/${id}`).expect(200)).body;
  async function of(token: string, contractId: string, period: string) {
    const items = (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
    const found = items.find((l) => String(l.period).startsWith(period));
    return found ? detail(token, found.id) : undefined;
  }
  async function send(token: string, id: string) {
    if ((await detail(token, id)).status === 'Borrador') await post(token, `/liquidaciones/${id}/transition`, { status: 'Revision' }).expect(200);
    await post(token, `/liquidaciones/${id}/transition`, { status: 'Aprobada' }).expect(200);
    await post(token, `/liquidaciones/${id}/transition`, { status: 'Enviada' }).expect(200);
  }
  /** Como la dejó la base antes del cambio: emitida y sin la base guardada. */
  const legacy = (id: string) =>
    rawPrisma().liquidacion.update({ where: { id }, data: { status: 'Enviada', sentAt: new Date(), approvedRentNet: null, approvedAt: null } as any });
  /** Los renglones que no son el alquiler del mes: diferencias (con su mes) y cargos. */
  const extras = (liq: any) =>
    (liq.lineItems as any[])
      .filter((l) => l.forPeriod || l.sourceType === 'ContractAdjustment' || l.sourceType === 'PendingCharge')
      .map((l) => [l.sourceType, l.forPeriod ? String(l.forPeriod).slice(0, 7) : null, Number(l.amount)]);
  const review = async (token: string, contractId: string) =>
    (await get(token, `/liquidaciones/rent-differences/review?contractId=${contractId}`).expect(200)).body as any[];
  /** La generación automática de las 07:30 en una fecha dada (a 10 días o menos del mes siguiente). */
  const automaticGeneration = (today: string) => app.get(LiquidacionesScheduler).generateForAllTenants(new Date(`${today}T00:00:00.000Z`));

  /** Con `rescinded`, además un contrato rescindido el 31/12 con el borrador de enero ya generado. */
  async function scenarioA(opts: { rescinded?: boolean } = {}) {
    const a = await agency('auto-a');
    await ipc(a.tenantId, '2026-09', '2.000000');
    await ipc(a.tenantId, '2026-10', '2.500000', true);
    const contract = await createContract(a.admin);
    const other = opts.rescinded ? await createContract(a.admin) : null;
    await generate(a.admin, 12, 2026);
    const dec = await of(a.admin, contract.id, '2026-12');
    expect(dec.lineItems.find((l: any) => l.type === 'Alquiler').amount).toBe(String(P));
    await legacy(dec.id);
    await generate(a.admin, 1, 2027);
    await send(a.admin, (await of(a.admin, contract.id, '2027-01')).id);
    let rescindedDraft: any = null;
    if (other) {
      rescindedDraft = await of(a.admin, other.id, '2027-01');
      const end = new Date('2026-12-31T00:00:00.000Z');
      await rawPrisma().contract.update({
        where: { id: other.id },
        data: { status: 'Rescindido', isActive: false, closedAt: new Date(), actualEndDate: end, terminationDate: end, terminationReason: 'Rescisión de prueba', deliveredAt: end } as any,
      });
      await rawPrisma().adjustmentSchedule.updateMany({ where: { contractId: other.id, status: 'Pending' }, data: { status: 'Skipped' } });
    }
    return { ...a, contract, other, rescindedDraft, dec };
  }

  async function scenarioB() {
    const b = await agency('auto-b');
    await ipc(b.tenantId, '2026-09', '2.000000');
    const contract = await createContract(b.admin);
    await generate(b.admin, 12, 2026);
    const dec = await of(b.admin, contract.id, '2026-12');
    await legacy(dec.id);
    await ipc(b.tenantId, '2026-10', '2.500000', true);
    await post(b.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
    await generate(b.admin, 1, 2027);
    await send(b.admin, (await of(b.admin, contract.id, '2027-01')).id);
    const propertyId = (await rawPrisma().contract.findUniqueOrThrow({ where: { id: contract.id } })).propertyId;
    const oldCharge = await rawPrisma().pendingCharge.create({
      data: { tenantId: b.tenantId, propertyId, contractId: contract.id, chargedTo: 'Inquilino', kind: 'AjusteRetroactivo', description: 'diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12', amount: String(P - 100000), incurredAt: new Date('2026-12-20T00:00:00.000Z'), sourceType: 'ContractAdjustment', sourceId: 'mecanismo-anterior' } as any,
    });
    return { ...b, contract, oldCharge, dec };
  }

  /** Los dos escenarios con los definitivos ya creados por el proceso de las 07:00. */
  async function afterDailyRun(opts: { rescinded?: boolean } = {}) {
    const a = await scenarioA(opts);
    const b = await scenarioB();
    await officialOctober(a.tenantId);
    await officialOctober(b.tenantId);
    const daily = await app.get(AdjustmentsScheduler).run();
    return { a, b, daily };
  }
  const inbox = async (token: string) => {
    const body = (await get(token, '/notifications').expect(200)).body;
    return ((body.items ?? body.data ?? body) as any[]).filter((n) => n.entityType === 'LegacyRentReviewPending');
  };
  /** Abre un contexto del comando como lo abre `node dist/main mantenimiento-alquileres`. */
  const openCli = (opts: { readOnly: boolean }) => createRentMaintenanceContext({ ...opts, logger: false });
  /** El nombre de la base del e2e (la que `--base` tiene que nombrar para aplicar). */
  const dbName = () => new URL(process.env.DATABASE_URL!).pathname.slice(1);
  async function commandOn(ctx: INestApplicationContext, ...argv: string[]) {
    let out = '';
    const code = await runRentMaintenanceCommand(ctx, argv, (text) => {
      out += text;
    });
    return { code, out };
  }
  /** Corre el comando de operación con esas opciones y devuelve su código de salida y lo que imprimió. */
  async function command(...argv: string[]) {
    let out = '';
    const code = await runRentMaintenanceCommand(argv.includes('--aplicar') ? cliApply : cli, argv, (text) => {
      out += text;
    });
    return { code, out };
  }
  /** Una huella de lo que el mantenimiento podría escribir: renglones, huellas de borradores y auditoría. */
  async function writes() {
    const [lines, liqs, audits] = await Promise.all([
      rawPrisma().liquidacionLineItem.findMany({ select: { id: true, amount: true }, orderBy: { id: 'asc' } }),
      rawPrisma().liquidacion.findMany({ select: { id: true, expectedRentHash: true, total: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      rawPrisma().auditLog.count(),
    ]);
    return JSON.stringify({ lines, liqs, audits });
  }

  it('CP-3210 — con un definitivo recién creado, la generación automática cobra solo los meses posteriores al cambio; los anteriores quedan para la revisión, que no cambia nada de lo generado', async () => {
    const a = await scenarioA();
    const b = await scenarioB();

    // 07:00: el índice oficial de octubre ya salió y el proceso diario crea los dos definitivos.
    await officialOctober(a.tenantId);
    await officialOctober(b.tenantId);
    const daily = await app.get(AdjustmentsScheduler).run();
    expect(daily.trueUps.map((t) => [t.contractId, t.officialRent])).toEqual(
      expect.arrayContaining([
        [a.contract.id, String(D)],
        [b.contract.id, String(D)],
      ]),
    );

    // 07:30 del 25/01/2027: la generación automática de febrero, con diciembre sin revisar en los dos.
    const run = await automaticGeneration('2027-01-25');
    expect(run).toMatchObject({ tenantsProcessed: 2, tenantsFailed: 0, created: 2 });
    const febA = await of(a.admin, a.contract.id, '2027-02');
    const febB = await of(b.admin, b.contract.id, '2027-02');
    // Enero (aprobado después del cambio): la diferencia del definitivo, 510, una vez. Diciembre: nada.
    expect(extras(febA)).toEqual([['ContractAdjustment', '2027-01', D - P]]);
    // En B además entra el cargo viejo de 4.550 por su propio documento, como antes del cambio.
    expect(extras(febB)).toEqual(expect.arrayContaining([['ContractAdjustment', '2027-01', D - P], ['PendingCharge', null, P - 100000]]));
    expect(extras(febB)).toHaveLength(2);
    expect([febA.status, febB.status]).toEqual(['Borrador', 'Borrador']);

    // La revisión: diciembre sugiere 510 en los dos (en B ya descuenta el cargo viejo).
    const [decA] = await review(a.admin, a.contract.id);
    const [decB] = await review(b.admin, b.contract.id);
    expect(decA).toMatchObject({ period: '2026-12', emitted: `${P}.00`, generatedThen: `${P}.00`, expectedNow: `${D}.00`, collectedBefore: '0.00', suggested: '510.00' });
    expect(decB).toMatchObject({ period: '2026-12', emitted: '100000.00', generatedThen: '100000.00', expectedNow: `${D}.00`, collectedBefore: `${P - 100000}.00`, suggested: '510.00' });

    // Se resuelve: A lo convierte en un cargo de 510; B lo da por saldado. Lo generado no cambia.
    await post(a.gerente, '/liquidaciones/rent-differences/charge', { contractId: a.contract.id, period: '2026-12', amount: '510', reason: 'Revisado con la inmobiliaria' }).expect(200);
    await post(b.gerente, '/liquidaciones/rent-differences/settle', { contractId: b.contract.id, period: '2026-12', reason: 'Revisado con la inmobiliaria' }).expect(200);
    expect(extras(await detail(a.admin, febA.id))).toEqual(extras(febA));
    expect(extras(await detail(b.admin, febB.id))).toEqual(extras(febB));

    // Marzo, también automático: A cobra el cargo de diciembre una vez y no repite enero; B, nada.
    for (const t of [a.tenantId, b.tenantId]) for (const m of ['2026-11', '2026-12', '2027-01']) await ipc(t, m, '2.000000');
    await send(a.admin, febA.id);
    await send(b.admin, febB.id);
    await automaticGeneration('2027-02-22');
    expect(extras(await of(a.admin, a.contract.id, '2027-03'))).toEqual([['PendingCharge', '2026-12', 510]]);
    expect(extras(await of(b.admin, b.contract.id, '2027-03'))).toEqual([]);
  });

  it('CP-3211 — el proceso diario cuenta los meses sin resolver, avisa a Admin y Gerente una vez por día y la pantalla de generar los lista', async () => {
    const { a, b, daily } = await afterDailyRun();
    expect(daily.legacyPending).toMatchObject({ count: 2, contracts: 2 });
    expect(daily.legacyPending.tenants).toEqual(
      expect.arrayContaining([
        { tenantId: a.tenantId, count: 1, contracts: [{ contractId: a.contract.id, property: expect.stringMatching(/^Unidad /), periods: ['2026-12'] }], computedAt: expect.any(String) },
        { tenantId: b.tenantId, count: 1, contracts: [{ contractId: b.contract.id, property: expect.stringMatching(/^Unidad /), periods: ['2026-12'] }], computedAt: expect.any(String) },
      ]),
    );
    // La pantalla de generar: lo mismo, de la inmobiliaria propia; los roles de liquidaciones lo ven, Ventas no.
    const pending = (await get(a.admin, '/liquidaciones/rent-differences/pending-review').expect(200)).body;
    expect(pending).toEqual({ count: 1, contracts: [{ contractId: a.contract.id, property: expect.stringMatching(/^Unidad /), periods: ['2026-12'] }], computedAt: expect.any(String) });
    await get(a.ventas, '/liquidaciones/rent-differences/pending-review').expect(403);

    // El aviso llega a Admin y Gerente, una vez: otra corrida el mismo día no lo repite.
    const today = todayInAR().toISOString().slice(0, 10);
    const [notice] = await inbox(a.gerente);
    expect(notice).toMatchObject({ type: 'SystemAlert', message: expect.stringMatching(/^Quedan 1 mes anterior al cambio sin resolver en 1 contrato:/), entityId: today });
    expect(await inbox(a.admin)).toHaveLength(1);
    await app.get(AdjustmentsScheduler).run();
    expect(await inbox(a.gerente)).toHaveLength(1);

    // A lo resuelve; al día siguiente solo B recibe el aviso.
    await post(a.gerente, '/liquidaciones/rent-differences/settle', { contractId: a.contract.id, period: '2026-12', reason: 'Revisado con la inmobiliaria' }).expect(200);
    expect((await get(a.admin, '/liquidaciones/rent-differences/pending-review').expect(200)).body).toMatchObject({ count: 0, contracts: [] });
    const tomorrow = new Date(todayInAR().getTime() + 24 * 60 * 60 * 1000);
    const next = await app.get(AdjustmentsScheduler).run(tomorrow);
    expect(next.legacyPending).toMatchObject({ count: 1, contracts: 1, tenants: [expect.objectContaining({ tenantId: b.tenantId })] });
    expect(await inbox(a.gerente)).toHaveLength(1);
    expect((await inbox(b.gerente)).map((n) => n.entityId).sort((x: string, y: string) => x.localeCompare(y))).toEqual([today, tomorrow.toISOString().slice(0, 10)]);
  });

  it('CP-3212 — la prueba del mantenimiento dice por qué omitió cada borrador y, en cada mes a revisar, cuándo se emitió y cuándo se aplicaron sus ajustes', async () => {
    const { a, b } = await afterDailyRun({ rescinded: true });
    const dry = (await post(a.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
    expect(dry.skippedDrafts).toEqual([
      { id: a.rescindedDraft.id, contractId: a.other!.id, period: '2027-01', reason: 'NOT_BILLED', detail: expect.stringContaining('ya no liquida ese mes') },
    ]);
    expect(dry.results).toEqual(expect.arrayContaining([{ id: a.rescindedDraft.id, result: 'skipped', reason: 'NOT_BILLED' }]));
    expect(dry.skipped).toBe(1);

    const [decA] = dry.toReview.filter((x: any) => x.kind === 'LEGACY_MONTH');
    const sentA = (await rawPrisma().liquidacion.findUniqueOrThrow({ where: { id: a.dec.id } })).sentAt!;
    const adjA = await rawPrisma().contractAdjustment.findMany({ where: { contractId: a.contract.id } });
    expect(decA).toMatchObject({
      contractId: a.contract.id,
      period: '2026-12',
      issuedAt: sentA.toISOString(),
      issuedAtSource: 'sentAt',
      provisionalAppliedAt: adjA.find((x) => x.isProvisional)!.appliedAt!.toISOString(),
      officialAppliedAt: adjA.find((x) => x.trueUpOfId)!.appliedAt!.toISOString(),
      lateAdjustments: [],
    });
    // En B el provisorio se aplicó después de emitir diciembre: figura como ajuste tardío, con su fecha.
    const [decB] = (await post(b.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body.toReview;
    const provisionalB = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: b.contract.id, isProvisional: true } });
    expect(decB.lateAdjustments).toEqual([expect.objectContaining({ id: provisionalB.id, appliedAt: provisionalB.appliedAt!.toISOString() })]);
    expect(new Date(decB.issuedAt).getTime()).toBeLessThan(provisionalB.appliedAt!.getTime());
  });

  it('CP-3215 — el comando de operación corre la prueba en todas las inmobiliarias activas, sin credenciales y sin escribir nada', async () => {
    const { a, b } = await afterDailyRun({ rescinded: true });
    const before = await writes();
    const { code, out } = await command();
    expect(code).toBe(0);
    expect(await writes()).toBe(before);
    expect(out).toContain('PRUEBA (no escribió nada)');
    expect(out).toContain(`== Inmobiliaria «Inmobiliaria auto-a» (${a.tenantId})`);
    expect(out).toContain(`== Inmobiliaria «Inmobiliaria auto-b» (${b.tenantId})`);
    // Por contrato y mes, con la dirección de la propiedad y de dónde sale cada importe.
    expect(out).toMatch(new RegExp(`- contrato ${a.contract.id} · Unidad \\d+ · mes 2027-01 · se cobraría en 2027-02 · importe 510\\.00 \\(corresponde ${D}\\.00 − base ${P}\\.00 − ya cobrado 0\\.00\\)`));
    expect(out).toMatch(
      new RegExp(`- LEGACY_MONTH · contrato ${b.contract.id} · Unidad \\d+ · mes 2026-12 · Enviada · emitida el \\d{4}-\\d{2}-\\d{2} · emitido 100000\\.00 · corresponde ${D}\\.00 \\(se generaba 100000\\.00\\) · ya cobrado ${P - 100000}\\.00 · sugerido 510\\.00`),
    );
    expect(out).toContain(`omitido ${a.rescindedDraft.id} · contrato ${a.other!.id}`);
    expect(out).toContain('NOT_BILLED');
    expect(out).toContain('nextDifferences: 2, total 1020.00');
    expect(out).toContain('LEGACY_MONTH: 2 en 2 contratos, total sugerido 1020.00');
    // Sin datos de las personas.
    for (const personal of ['Ines', 'Olga', 'Sintética', '@auto-']) expect(out).not.toContain(personal);
  });

  it('CP-3216 — el comando usa el mismo mantenimiento que el endpoint: una inmobiliaria, en JSON, igual que la respuesta de la API', async () => {
    const { a } = await afterDailyRun();
    const viaApi = (await post(a.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
    const { code, out } = await command('--inmobiliaria', a.tenantId, '--json');
    expect(code).toBe(0);
    const report = JSON.parse(out);
    expect(report.tenants).toHaveLength(1);
    expect(report.tenants[0].tenant).toEqual({ id: a.tenantId, name: 'Inmobiliaria auto-a', isActive: true });
    expect(report.tenants[0].result).toEqual(viaApi);
    expect(report.tenants[0].properties).toEqual({ [a.contract.id]: expect.stringMatching(/^Unidad /) });
    expect(report.totals).toMatchObject({ tenants: 1, nextDifferences: { count: 1, amount: '510.00' }, legacyMonths: { count: 1, contracts: 1, suggested: '510.00' } });
  });

  it('CP-3217 — aplicar exige --aplicar y deja la auditoría de siempre, con el origen; la lista de inmobiliarias y los errores de uso', async () => {
    const { a, b } = await afterDailyRun();
    const audits = () => rawPrisma().auditLog.count({ where: { changes: { path: ['operation'], equals: 'liquidacion.maintenance.recalculate-drafts' } } });
    await command();
    expect(await audits()).toBe(0);
    const applied = await command('--aplicar', '--base', dbName());
    expect(applied.code).toBe(0);
    expect(applied.out).toContain('APLICADO (recalculó los borradores)');
    expect(await audits()).toBe(2);
    // La auditoría dice que vino del comando de operación, desde qué equipo y con qué usuario del sistema.
    const row = await rawPrisma().auditLog.findFirstOrThrow({ where: { changes: { path: ['operation'], equals: 'liquidacion.maintenance.recalculate-drafts' } } });
    expect((row.changes as any).origin).toEqual({ via: 'comando de operación mantenimiento-alquileres', host: hostname(), user: userInfo().username });
    // Idempotente: otra vez no cambia nada.
    const again = JSON.parse((await command('--aplicar', '--base', dbName(), '--json')).out);
    expect(again.tenants.map((t: any) => t.result.refreshed)).toEqual([0, 0]);

    const list = await command('--listar');
    expect(list.code).toBe(0);
    expect(list.out.trim().split('\n')).toEqual(expect.arrayContaining([`${a.tenantId}\tactiva\tInmobiliaria auto-a`, `${b.tenantId}\tactiva\tInmobiliaria auto-b`]));
    expect(await command('--inmobiliaria', '00000000-0000-4000-8000-000000000000')).toMatchObject({ code: 2, out: expect.stringContaining('No existe la inmobiliaria') });
    expect(await command('--borrar')).toMatchObject({ code: 2, out: expect.stringContaining('Opción desconocida: --borrar') });
    expect(await command('--inmobiliaria')).toMatchObject({ code: 2 });
    expect((await command('--ayuda')).out).toContain('Por defecto es una PRUEBA');
  });

  describe('el cargo del mecanismo anterior que descontó la revisión de un mes', () => {
    /** B con el definitivo: diciembre emitido con 100.000, cargo viejo de 4.550 sin mes; sugiere 510. */
    async function caseB() {
      const b = await scenarioB();
      await officialOctober(b.tenantId);
      await app.get(AdjustmentsScheduler).run();
      const [dec] = await review(b.admin, b.contract.id);
      expect(dec).toMatchObject({ period: '2026-12', collectedBefore: `${P - 100000}.00`, suggested: '510.00' });
      return b;
    }
    const cancel = (token: string, id: string, body: object = {}) => post(token, `/charges/${id}/cancel`, body);
    const reason = { reason: 'La inmobiliaria no lo reconoce' };
    /** Lo que el inquilino termina pagando por diciembre: lo emitido más los cargos vigentes de ese mes y los viejos. */
    async function decemberTotal(b: { contract: { id: string }; dec: { id: string } }) {
      const charges = await rawPrisma().pendingCharge.findMany({ where: { contractId: b.contract.id, status: { not: 'Anulado' } } });
      return 100000 + charges.reduce((sum, c) => sum + Number(c.amount), 0);
    }

    it('CP-3230 — anularlo es de Admin o Gerente con motivo; con el mes ya saldado responde 409 y, deshecho el saldo, el mes vuelve con la sugerencia sin descontarlo', async () => {
      const b = await caseB();
      expect((await cancel(b.liquidaciones, b.oldCharge.id, reason).expect(403)).body.error).toBe('OLD_CHARGE_CANCEL_NEEDS_MANAGER');
      await cancel(b.admin, b.oldCharge.id).expect(400);
      await post(b.gerente, '/liquidaciones/rent-differences/settle', { contractId: b.contract.id, period: '2026-12', reason: 'Revisado con la inmobiliaria' }).expect(200);
      // Saldado contando el cargo viejo: anularlo ahora perdería 4.550 sin aviso.
      const refused = (await cancel(b.gerente, b.oldCharge.id, reason).expect(409)).body;
      expect(refused).toMatchObject({ error: 'OLD_CHARGE_MONTH_RESOLVED', periods: ['2026-12'], message: expect.stringContaining('deshacé') });
      expect((await rawPrisma().pendingCharge.findUniqueOrThrow({ where: { id: b.oldCharge.id } })).status).toBe('Pendiente');
      // El orden correcto: deshacer el saldo, anular el cargo viejo y resolver otra vez.
      await post(b.admin, '/liquidaciones/rent-differences/unsettle', { contractId: b.contract.id, period: '2026-12', reason: 'Falta anular el cargo viejo' }).expect(200);
      await cancel(b.gerente, b.oldCharge.id, reason).expect(200);
      const [dec] = await review(b.admin, b.contract.id);
      expect(dec).toMatchObject({ period: '2026-12', collectedBefore: '0.00', suggested: `${D - 100000}.00` });
      const audit = await rawPrisma().auditLog.findFirstOrThrow({ where: { entityId: b.oldCharge.id, changes: { path: ['operation'], equals: 'pending-charge-cancel-old-mechanism' } } });
      expect(audit.changes).toMatchObject({ reason: reason.reason, periods: ['2026-12'] });
      await post(b.gerente, '/liquidaciones/rent-differences/charge', { contractId: b.contract.id, period: '2026-12', amount: String(D - 100000), reason: 'Sin el cargo viejo' }).expect(200);
      expect(await decemberTotal(b)).toBe(D);
    });

    it('CP-3231 — con el mes convertido en cargo responde 409; anular ese cargo devuelve el mes a la lista (sin saldarlo) y la cuenta termina exacta', async () => {
      const b = await caseB();
      await post(b.gerente, '/liquidaciones/rent-differences/charge', { contractId: b.contract.id, period: '2026-12', amount: '510', reason: 'Revisado con la inmobiliaria' }).expect(200);
      expect(await review(b.admin, b.contract.id)).toEqual([]);
      expect((await cancel(b.admin, b.oldCharge.id, reason).expect(409)).body).toMatchObject({ error: 'OLD_CHARGE_MONTH_RESOLVED', periods: ['2026-12'] });
      // Anular el cargo de la diferencia de un mes anterior al cambio deshace la conversión: no lo deja saldado.
      const difference = await rawPrisma().pendingCharge.findFirstOrThrow({ where: { contractId: b.contract.id, forPeriod: new Date('2026-12-01T00:00:00.000Z') } });
      await cancel(b.liquidaciones, difference.id, { reason: 'Se rehace' }).expect(403);
      await cancel(b.gerente, difference.id, { reason: 'Se rehace' }).expect(200);
      expect(await rawPrisma().rentDifferenceSettlement.count({ where: { contractId: b.contract.id, revokedAt: null } })).toBe(0);
      expect(await review(b.admin, b.contract.id)).toEqual([expect.objectContaining({ period: '2026-12', suggested: '510.00' })]);
      await cancel(b.gerente, b.oldCharge.id, reason).expect(200);
      expect(await review(b.admin, b.contract.id)).toEqual([expect.objectContaining({ period: '2026-12', collectedBefore: '0.00', suggested: `${D - 100000}.00` })]);
      await post(b.gerente, '/liquidaciones/rent-differences/charge', { contractId: b.contract.id, period: '2026-12', amount: String(D - 100000), reason: 'Sin el cargo viejo' }).expect(200);
      expect(await decemberTotal(b)).toBe(D);
    });

    it('CP-3232 — sin resolver el mes, el cargo viejo se anula y la sugerencia deja de descontarlo; un cargo viejo sin mes atribuible también pide motivo', async () => {
      const b = await caseB();
      await cancel(b.gerente, b.oldCharge.id, reason).expect(200);
      expect(await review(b.admin, b.contract.id)).toEqual([expect.objectContaining({ period: '2026-12', suggested: `${D - 100000}.00` })]);
      const propertyId = (await rawPrisma().contract.findUniqueOrThrow({ where: { id: b.contract.id } })).propertyId;
      const loose = await rawPrisma().pendingCharge.create({
        data: { tenantId: b.tenantId, propertyId, contractId: b.contract.id, chargedTo: 'Inquilino', kind: 'AjusteRetroactivo', description: 'Ajuste retroactivo', amount: '100', incurredAt: new Date('2026-12-20T00:00:00.000Z'), sourceType: 'ContractAdjustment', sourceId: 'mecanismo-anterior' } as any,
      });
      await post(b.gerente, '/liquidaciones/rent-differences/settle', { contractId: b.contract.id, period: '2026-12', reason: 'Revisado' }).expect(200);
      // Sin mes en la descripción podría ser de cualquier mes a revisar: con uno resuelto, también 409.
      expect((await cancel(b.admin, loose.id, reason).expect(409)).body).toMatchObject({ error: 'OLD_CHARGE_MONTH_RESOLVED', periods: ['2026-12'] });
      await cancel(b.liquidaciones, loose.id, reason).expect(403);
    });
  });

  describe('el comando de operación: solo lectura y a qué base se conecta', () => {
    /** Una huella de TODAS las tablas: cualquier escritura la cambia. */
    async function fingerprint() {
      const tables: { tablename: string }[] = await rawPrisma().$queryRawUnsafe(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
      const out: Record<string, string> = {};
      for (const { tablename } of tables) {
        const [row]: { h: string }[] = await rawPrisma().$queryRawUnsafe(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${tablename}" t`);
        out[tablename] = row.h;
      }
      return out;
    }
    /** Los ganchos de arranque de todo lo que arma el contexto del comando. */
    function bootHooks(ctx: INestApplicationContext) {
      const hooks = new Set<string>();
      for (const module of ctx.get(ModulesContainer).values()) {
        const instances = [module.instance, ...[...module.providers.values()].map((w) => w.instance)];
        for (const instance of instances) {
          if (!instance || typeof instance !== 'object') continue;
          for (const hook of ['onModuleInit', 'onApplicationBootstrap']) {
            if (typeof (instance as any)[hook] === 'function') hooks.add(`${instance.constructor.name}.${hook}`);
          }
        }
      }
      return [...hooks].sort((x, y) => x.localeCompare(y));
    }

    it('CP-3234 — en prueba no escribe nada desde antes de crear su contexto: ni la reparación de coherencia del arranque; la sesión es de solo lectura', async () => {
      const { a } = await afterDailyRun({ rescinded: true });
      // Una persona eliminada con una credencial del portal activa (una versión sin la cascada): la reparación del arranque la tocaría.
      const person = (await post(a.admin, '/persons', { firstName: 'Baja', lastName: 'Vieja' }).expect(201)).body;
      await rawPrisma().person.update({ where: { id: person.id }, data: { deletedAt: new Date() } });
      await rawPrisma().portalCredential.create({
        data: { tenantId: a.tenantId, personId: person.id, loginEmail: 'baja@vieja.test', passwordHash: 'x', isActive: true },
      });
      const before = await fingerprint();
      const ctx = await openCli({ readOnly: true });
      const result = await commandOn(ctx).finally(() => ctx.close());
      expect(result.code).toBe(0);
      expect(await fingerprint()).toEqual(before);
      // Lo que corre al armar el contexto: conectar la base y registrar quién hace la cuenta de las diferencias.
      expect(bootHooks(ctx)).toEqual(['LiquidacionesService.onModuleInit', 'PrismaService.onModuleInit']);
      // Y cualquier escritura falla: la sesión es de solo lectura.
      const again = await openCli({ readOnly: true });
      try {
        await expect(again.get(PrismaService).baseClient.$executeRawUnsafe('UPDATE tenants SET name = name')).rejects.toThrow(/read-only transaction/);
      } finally {
        await again.close();
      }
    });

    it('CP-3235 — dice a qué base se conectó y qué versión ve; aplicar exige --base con el nombre de esa base', async () => {
      await afterDailyRun();
      const { code, out } = await command();
      expect(code).toBe(0);
      // Sin depender de cómo se llamen el usuario, la clave, la base o el servidor de cada entorno (en el CI el
      // usuario y la clave son «realfy» y la base «realfy_e2e»): la línea «Base:» tiene exactamente la forma
      // servidor:puerto/base, y en toda la salida no aparece el par usuario:clave@ ni usuario@.
      const url = new URL(process.env.DATABASE_URL!);
      const [user, password] = [decodeURIComponent(url.username), decodeURIComponent(url.password)];
      const server = `${url.hostname}:${url.port || '5432'}`;
      expect(out.split('\n').filter((l) => l.startsWith('Base: '))).toEqual([`Base: ${server}/${dbName()} · sesión de solo lectura`]);
      expect(out).not.toContain(`${user}:${password}@`);
      expect(out).not.toContain(`${user}@`);
      // La clave sola, salvo que sea parte del nombre de la base o del servidor (ahí alcanza la línea exacta de arriba).
      if (password && !dbName().includes(password) && !server.includes(password)) expect(out).not.toContain(password);
      expect(out).toMatch(/Ve: 2 inmobiliarias \(2 activas\) y 2 contratos/);
      expect(out).toMatch(/Versión: última migración del código \d{14}_\w+ · última aplicada en la base \d{14}_\w+/);
      expect(await command('--aplicar')).toMatchObject({ code: 2, out: expect.stringContaining('--base') });
      expect(await command('--aplicar', '--base', 'otra_base')).toMatchObject({ code: 2, out: expect.stringContaining(`conectada es ${dbName()}`) });
      const applied = await command('--aplicar', '--base', dbName());
      expect(applied.code).toBe(0);
      expect(applied.out.split('\n').filter((l) => l.startsWith('Base: '))).toEqual([`Base: ${server}/${dbName()} · sesión con escritura`]);
    });

    it('CP-3236 — sin DATABASE_URL no lee ningún .env: falla con un mensaje claro', async () => {
      const saved = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      let out = '';
      try {
        expect(await rentMaintenanceCli(['--listar'], (text) => (out += text))).toBe(2);
      } finally {
        process.env.DATABASE_URL = saved;
      }
      expect(out).toContain('Falta DATABASE_URL');
    });
  });

  describe('el costo de la lista de meses pendientes', () => {
    /** Contratos con meses emitidos antes del cambio que ningún ajuste toca (empiezan en noviembre: su primer ajuste es en febrero). */
    async function bystanders(token: string, n: number) {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        unit += 1;
        const person = async (firstName: string) => (await post(token, '/persons', { firstName, lastName: 'Sintética' }).expect(201)).body.id;
        const owner = await person('Olga');
        const tenant = await person('Ines');
        await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
        const property = await post(token, '/properties', { title: `Unidad ${unit}`, type: PropertyType.Departamento }).expect(201);
        const res = await post(token, '/contracts', {
          propertyId: property.body.id, contractType: ContractType.Alquiler, status: ContractStatus.Activo,
          startDate: '2026-11-01T00:00:00.000Z', endDate: '2028-10-31T00:00:00.000Z', rentAmount: '90000.00', rentCurrency: 'ARS',
          adjustmentType: AdjustmentType.IPC, adjustmentPeriod: AdjustmentPeriod.Trimestral, guarantees: [],
          persons: [{ personId: owner, role: PersonRole.Propietario }, { personId: tenant, role: PersonRole.Inquilino }],
        }).expect(201);
        ids.push(res.body.id);
      }
      return ids;
    }
    async function reviewedContracts(token: string, path: string) {
      const spy = jest.spyOn(app.get(LiquidacionesService) as any, 'legacyReview');
      try {
        const body = (await get(token, path).expect(200)).body;
        return { body, examined: spy.mock.calls.length };
      } finally {
        spy.mockRestore();
      }
    }

    it('CP-3237 — la pantalla de generar sirve el conteo que guardó el proceso diario, con su fecha, y recalcular a pedido no recorre los contratos que no tienen nada que revisar', async () => {
      const a = await scenarioA();
      await officialOctober(a.tenantId);
      const extra = await bystanders(a.admin, 4);
      // Diciembre de los otros cuatro, emitido antes del cambio sin que ningún ajuste lo toque.
      for (const id of extra) {
        const dec = await of(a.admin, id, '2026-12');
        if (dec) await legacy(dec.id);
        else {
          await generate(a.admin, 12, 2026);
          await legacy((await of(a.admin, id, '2026-12')).id);
        }
      }
      await app.get(AdjustmentsScheduler).run();
      // Lo guardado por el proceso diario: no recorre nada.
      const stored = await reviewedContracts(a.admin, '/liquidaciones/rent-differences/pending-review');
      expect(stored.examined).toBe(0);
      expect(stored.body).toMatchObject({ count: 1, contracts: [expect.objectContaining({ contractId: a.contract.id, periods: ['2026-12'] })], computedAt: expect.any(String) });
      // A pedido recalcula, y solo mira el contrato que puede tener algo que revisar.
      const fresh = await reviewedContracts(a.admin, '/liquidaciones/rent-differences/pending-review?refresh=true');
      expect(fresh.body).toMatchObject({ count: 1 });
      expect(fresh.examined).toBe(1);
      // Resolver un mes actualiza lo guardado sin esperar al día siguiente.
      await post(a.gerente, '/liquidaciones/rent-differences/settle', { contractId: a.contract.id, period: '2026-12', reason: 'Revisado' }).expect(200);
      expect((await get(a.admin, '/liquidaciones/rent-differences/pending-review').expect(200)).body).toMatchObject({ count: 0, contracts: [] });
    });

    const pendingNow = async (token: string) => (await get(token, '/liquidaciones/rent-differences/pending-review').expect(200)).body;

    it('CP-3237 — anular desde el centro de carga la conversión de un mes anterior al cambio, o un cargo viejo, no deja lo guardado en 0', async () => {
      const b = await scenarioB();
      await officialOctober(b.tenantId);
      await app.get(AdjustmentsScheduler).run();
      expect(await pendingNow(b.admin)).toMatchObject({ count: 1 });
      await post(b.gerente, '/liquidaciones/rent-differences/charge', { contractId: b.contract.id, period: '2026-12', amount: '510', reason: 'Revisado' }).expect(200);
      expect(await pendingNow(b.admin)).toMatchObject({ count: 0, contracts: [] });
      // El centro de carga anula la conversión: diciembre vuelve a la lista, y lo guardado tiene que decirlo.
      const difference = await rawPrisma().pendingCharge.findFirstOrThrow({ where: { contractId: b.contract.id, forPeriod: new Date('2026-12-01T00:00:00.000Z') } });
      await post(b.gerente, `/charges/${difference.id}/cancel`, { reason: 'Se rehace' }).expect(200);
      // El centro de carga solo marca el contrato como viejo en lo guardado; la lectura lo vuelve a contar y limpia la marca.
      const marked = (await rawPrisma().tenant.findUniqueOrThrow({ where: { id: b.tenantId } })).legacyReviewPending as any;
      expect(marked).toMatchObject({ count: 0, staleContracts: [b.contract.id], staleSince: expect.any(String) });
      expect(await pendingNow(b.admin)).toMatchObject({ count: 1, contracts: [expect.objectContaining({ contractId: b.contract.id, periods: ['2026-12'] })] });
      expect(((await rawPrisma().tenant.findUniqueOrThrow({ where: { id: b.tenantId } })).legacyReviewPending as any).staleContracts).toBeUndefined();
      // Saldado en 0 por lo que cubría el cargo viejo y anulado después ese cargo (con el saldo deshecho antes): vuelve a contar.
      await post(b.gerente, `/charges/${b.oldCharge.id}/cancel`, { reason: 'No lo reconoce' }).expect(200);
      expect(await pendingNow(b.admin)).toMatchObject({ count: 1 });
    });

    it('CP-3237 — un ajuste aplicado tarde durante el día (por lote) que deja un mes a revisar no deja lo guardado en 0', async () => {
      const b = await agency('tarde');
      await ipc(b.tenantId, '2026-09', '2.000000');
      const contract = await createContract(b.admin);
      await generate(b.admin, 12, 2026);
      await legacy((await of(b.admin, contract.id, '2026-12')).id);
      // El proceso de la mañana: nada que revisar todavía (falta el índice de octubre).
      await app.get(AdjustmentsScheduler).run();
      expect(await pendingNow(b.admin)).toMatchObject({ count: 0 });
      // Durante el día sale el estimado y se aplica el ajuste de diciembre, tarde: diciembre queda para revisar.
      await ipc(b.tenantId, '2026-10', '2.500000', true);
      await post(b.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      expect(await pendingNow(b.admin)).toMatchObject({ count: 1, contracts: [expect.objectContaining({ contractId: contract.id, periods: ['2026-12'] })] });
    });
  });
});
