import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { ClsService } from 'nestjs-cls';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { LiquidacionesService } from '../../src/modules/liquidaciones/liquidaciones.service';
import { AdjustmentTrueUpService } from '../../src/modules/index-data/adjustment-trueup.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { UserRole, PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod } from '@realfy/shared';

const PASSWORD = 'Password123!';

/**
 * La corrección de un ajuste provisorio, mes por mes, con los casos de la quinta revisión: la
 * cuenta tiene fin (cada definitivo cubre hasta el siguiente cambio de alquiler), se mide contra lo
 * que correspondía al aprobar, respeta la convención del ajuste tardío, reconoce los cargos
 * cancelados y cobrados por adelantado, no se cobra dos veces con generaciones simultáneas, no queda
 * en silencio sin próxima liquidación y reconoce lo cobrado con el mecanismo anterior. Contratos
 * sintéticos: IPC trimestral, $100.000 desde el 1/9/2026; el provisorio de diciembre es 104.550 y el
 * definitivo 105.060.
 */
describe('La corrección de un provisorio, de punta a punta (e2e)', () => {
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

  const P = 104550;
  const D = 105060;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string, lateAdjustmentBilling?: 'SinRetroactivo') {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Ada', lastName: 'Admin' });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of [UserRole.Gerente, UserRole.Liquidaciones]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    if (lateAdjustmentBilling) {
      await http().put('/api/tenants/me/operational-defaults').set(auth(admin.accessToken)).send({ lateAdjustmentBilling }).expect(200);
    }
    return { tenantId: admin.user.tenantId as string, tokens, admin: admin.accessToken as string };
  }

  async function createContract(token: string, extra: Record<string, unknown> = {}) {
    const person = async (firstName: string) => (await post(token, '/persons', { firstName, lastName: 'Sintética' }).expect(201)).body.id;
    const owner = await person('Olga');
    const tenant = await person('Ines');
    await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: `Unidad ${Math.random().toString(36).slice(2, 7)}`, type: PropertyType.Departamento }).expect(201);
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
      ...extra,
    }).expect(201);
    return res.body as { id: string };
  }

  const ipc = (tenantId: string, month: string, value: string, isEstimate = false) =>
    prisma.baseClient.indexData.create({
      data: { tenantId, indexType: 'IPC', period: new Date(`${month}-01T00:00:00.000Z`), value, source: 'INDEC', isEstimate, estimateSource: isEstimate ? 'REM' : null },
    });
  const asTenant = <T>(tenantId: string, fn: () => Promise<T>) =>
    app.get(ClsService).run(async () => {
      app.get(TenantContextService).setTenantId(tenantId);
      return fn();
    });
  const generate = (token: string, month: number, year: number) => post(token, '/liquidaciones/generate', { month, year }).expect(201);
  const detail = async (token: string, id: string) => (await get(token, `/liquidaciones/${id}`).expect(200)).body;
  async function all(token: string, contractId: string) {
    return (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
  }
  async function of(token: string, contractId: string, period: string) {
    const found = (await all(token, contractId)).find((l) => String(l.period).startsWith(period));
    return found ? detail(token, found.id) : undefined;
  }
  const toRevision = (token: string, id: string) => post(token, `/liquidaciones/${id}/transition`, { status: 'Revision' }).expect(200);
  async function send(token: string, id: string) {
    if ((await detail(token, id)).status === 'Borrador') await toRevision(token, id);
    await post(token, `/liquidaciones/${id}/transition`, { status: 'Aprobada' }).expect(200);
    await post(token, `/liquidaciones/${id}/transition`, { status: 'Enviada' }).expect(200);
  }
  async function confirmAmounts(token: string, id: string, extra: Record<string, unknown> = {}, status = 200) {
    const { fingerprint } = (await detail(token, id)).rentCheck;
    return post(token, `/liquidaciones/${id}/rent-lines/confirm`, { reason: 'Decisión de prueba', fingerprint, ...extra }).expect(status);
  }
  /** Emitida antes de aplicarse el ajuste del mes (que la aprobación bloquearía), como en la base real. */
  const emitBeforeAdjustment = (id: string) =>
    rawPrisma().liquidacion.update({ where: { id }, data: { status: 'Enviada', sentAt: new Date() } });
  const editLine = (token: string, id: string, lineId: string, body: object) =>
    http().patch(`/api/liquidaciones/${id}/line-items/${lineId}`).set(auth(token)).send(body);
  const correct = (tenantId: string) => asTenant(tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(tenantId));
  const fixIpcOctober = (tenantId: string) =>
    prisma.baseClient.indexData.updateMany({
      where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
      data: { value: '3.000000', isEstimate: false, estimateSource: null },
    });
  /** Lo cobrado como diferencia de un mes en liquidaciones vigentes (renglones con su mes). */
  async function differencesFor(token: string, contractId: string, period: string) {
    return (await all(token, contractId))
      .filter((l) => l.status !== 'Anulada')
      .flatMap((l) => l.lineItems)
      .filter((l: any) => String(l.forPeriod ?? '').startsWith(period))
      .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
  }
  async function report(token: string, contractId: string, upTo = '2027-12') {
    return (await get(token, `/contracts/${contractId}/adjustments?pendingTrueUp=true&upTo=${upTo}`).expect(200)).body as any[];
  }
  const monthIn = (r: any[], period: string) => r.flatMap((x) => x.months).find((m: any) => m.period === period);

  /** Diciembre con el provisorio (104.550), emitido o no, y la corrección a 105.060 lista para correr. */
  async function provisional(tag: string, opts: { sinRetro?: boolean; extra?: Record<string, unknown> } = {}) {
    const base = await agency(tag, opts.sinRetro ? 'SinRetroactivo' : undefined);
    await ipc(base.tenantId, '2026-09', '2.000000');
    await ipc(base.tenantId, '2026-10', '2.500000', true);
    const contract = await createContract(base.admin, opts.extra);
    await generate(base.admin, 12, 2026);
    const dec = await of(base.admin, contract.id, '2026-12');
    expect(dec.lineItems.find((l: any) => l.type === 'Alquiler').amount).toBe(String(P));
    return { ...base, contract, dec };
  }

  describe('la cuenta tiene fin y respeta las decisiones', () => {
    it('CP-2721 (S1) — una rebaja confirmada en un mes que el provisorio ya no cubre no vuelve como cargo', async () => {
      const w = await provisional('s1');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await send(w.admin, (await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      // El ajuste de marzo, a tiempo: un nuevo alquiler que termina la cobertura del provisorio.
      for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(w.tenantId, month, '2.000000');
      await post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      await generate(w.admin, 3, 2027);
      const mar = await of(w.admin, w.contract.id, '2027-03');
      const rent = mar.lineItems.find((l: any) => l.type === 'Alquiler');
      expect(Number(rent.amount)).toBeGreaterThan(D);
      await editLine(w.admin, mar.id, rent.id, { amount: '100000' }).expect(200);
      await toRevision(w.admin, mar.id);
      await confirmAmounts(w.admin, mar.id);
      await send(w.admin, mar.id);
      await generate(w.admin, 4, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2027-03')).toBe(0);
      // Diciembre sí se corrigió una vez, en enero.
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
    });

    it('CP-2740 — un convenio cargado después con efecto retroactivo no genera diferencias por esta vía', async () => {
      const w = await provisional('conv');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      // Después de emitido diciembre, una bonificación del 10 % pactada desde diciembre.
      await post(w.admin, `/contracts/${w.contract.id}/agreements`, {
        kind: 'Bonificacion',
        effectiveFrom: '2026-12-01T00:00:00.000Z',
        termsPatch: { discountPct: '10' },
      }).expect(201);
      await generate(w.admin, 1, 2027);
      // Diciembre se corrige solo por el índice (510), no se le acredita la bonificación.
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
    });

    it('CP-2722 — una bonificación confirmada en un mes del provisorio no vuelve como cargo', async () => {
      const w = await provisional('s1b');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      await post(w.admin, `/liquidaciones/${jan.id}/line-items`, { type: 'Descuento', description: 'Bonificación por obra', amount: '3000' }).expect(201);
      await toRevision(w.admin, jan.id);
      await confirmAmounts(w.admin, jan.id);
      await send(w.admin, jan.id);
      await generate(w.admin, 2, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2027-01')).toBe(0);
    });

    it('CP-2723 (S2) — sin retroactivo, el ajuste siguiente aplicado tarde no se cobra por esta vía', async () => {
      const w = await provisional('s2', { sinRetro: true });
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await send(w.admin, (await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      await generate(w.admin, 3, 2027);
      await emitBeforeAdjustment((await of(w.admin, w.contract.id, '2027-03')).id);
      // Marzo salió con 105.060; el ajuste de marzo llega tarde y la convención dice que no se cobra.
      for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(w.tenantId, month, '2.000000');
      await post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      await generate(w.admin, 4, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2027-03')).toBe(0);
      const charges = (await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items;
      expect(charges).toEqual([]);
    });

    it('CP-2724 (S3) — sin retroactivo, un mes emitido antes del provisorio no se corrige', async () => {
      const base = await agency('s3', 'SinRetroactivo');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitBeforeAdjustment(dec.id);
      // El provisorio llega tarde (diciembre salió con 100.000) y después el oficial.
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      await fixIpcOctober(base.tenantId);
      await correct(base.tenantId);
      await generate(base.admin, 1, 2027);
      expect(await differencesFor(base.admin, contract.id, '2026-12')).toBe(0);
      expect((await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items).toEqual([]);
    });

    it('CP-2725 (S4) — el cargo del ajuste tardío cancelado deja el mes saldado; cobrado por adelantado, cuenta como cobrado', async () => {
      for (const action of ['cancel', 'mark-paid-upfront'] as const) {
        const base = await agency(`s4-${action}`);
        await ipc(base.tenantId, '2026-09', '2.000000');
        const contract = await createContract(base.admin);
        await generate(base.admin, 12, 2026);
        const dec = await of(base.admin, contract.id, '2026-12');
        await emitBeforeAdjustment(dec.id);
        await ipc(base.tenantId, '2026-10', '2.500000', true);
        await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
        const [charge] = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
        expect(charge).toMatchObject({ kind: 'AjusteRetroactivo', amount: String(P - 100000) });
        await post(base.admin, `/charges/${charge.id}/${action}`).expect(200);
        await fixIpcOctober(base.tenantId);
        await correct(base.tenantId);
        await generate(base.admin, 1, 2027);
        // Cancelado: alguien decidió no cobrar diciembre. Cobrado por adelantado: falta solo lo del definitivo.
        expect(await differencesFor(base.admin, contract.id, '2026-12')).toBe(action === 'cancel' ? 0 : D - P);
      }
    });

    it('CP-2726 (S6) — anular diciembre después de que enero cobró su diferencia se informa con lo cobrado', async () => {
      const w = await provisional('s6');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await generate(w.admin, 1, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
      await http().delete(`/api/liquidaciones/${w.dec.id}`).set(auth(w.admin)).expect(200);
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toMatchObject({ status: 'annulled', charged: '510.00', delta: '0.00' });
    });
  });

  describe('confirmar un provisorio corregido', () => {
    it('CP-2727 — sin la casilla, el importe confirmado es la decisión del mes; con la casilla, la diferencia queda pendiente', async () => {
      for (const collect of [false, true]) {
        const w = await provisional(`box-${collect}`);
        await fixIpcOctober(w.tenantId);
        await correct(w.tenantId);
        await toRevision(w.admin, w.dec.id);
        const check = (await detail(w.admin, w.dec.id)).rentCheck;
        expect(check).toMatchObject({ provisionalCorrection: true, provisionalDifference: String(D - P) + '.00' });
        await confirmAmounts(w.admin, w.dec.id, { collectDifference: collect });
        await send(w.admin, w.dec.id);
        await generate(w.admin, 1, 2027);
        expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(collect ? D - P : 0);
      }
    });

    it('CP-2728 — la casilla solo vale para un provisorio corregido', async () => {
      const base = await agency('box-no');
      const contract = await createContract(base.admin);
      await generate(base.admin, 11, 2026);
      const nov = await of(base.admin, contract.id, '2026-11');
      const rent = nov.lineItems.find((l: any) => l.type === 'Alquiler');
      await editLine(base.admin, nov.id, rent.id, { amount: '90000' }).expect(200);
      const res = await confirmAmounts(base.admin, nov.id, { collectDifference: true }, 400);
      expect(res.body.error).toBe('COLLECT_DIFFERENCE_NOT_APPLICABLE');
    });
  });

  describe('sin próxima liquidación', () => {
    it('CP-2729 (S5) — con el contrato rescindido la diferencia figura pendiente y Admin o Gerente la convierte en un cargo', async () => {
      const w = await provisional('s5');
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await toRevision(w.admin, w.dec.id);
      await confirmAmounts(w.admin, w.dec.id, { collectDifference: true });
      await send(w.admin, w.dec.id);
      await post(w.admin, `/contracts/${w.contract.id}/terminate`).expect(201);
      const r = await report(w.admin, w.contract.id);
      expect(r[0]).toMatchObject({ nextBillable: false });
      expect(monthIn(r, '2026-12')).toMatchObject({ status: 'pending', delta: '510.00' });
      // Ningún mes posterior al fin del contrato aparece en espera.
      expect(r.flatMap((x) => x.months).map((m: any) => m.period)).toEqual(['2026-12']);
      await post(w.tokens[UserRole.Liquidaciones], '/liquidaciones/rent-differences/charge', { contractId: w.contract.id, period: '2026-12', reason: 'Se cobra al egreso' }).expect(403);
      await post(w.tokens[UserRole.Gerente], '/liquidaciones/rent-differences/charge', { contractId: w.contract.id, period: '2026-12', reason: 'Se cobra al egreso' }).expect(200);
      const charges = (await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items;
      expect(charges).toEqual([expect.objectContaining({ kind: 'AjusteRetroactivo', amount: '510', status: 'Pendiente', forPeriod: '2026-12-01T00:00:00.000Z' })]);
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toBeUndefined();
      // El egreso lo trae como cargo pendiente del inquilino.
      const preview = (await post(w.admin, `/contracts/${w.contract.id}/move-out/preview`).expect(200)).body;
      expect(preview.items.some((i: any) => i.amount === '510.00')).toBe(true);
    });
  });

  describe('saldar', () => {
    it('CP-2730 — dos saldos a la vez dan 409, no 500; saldar devuelve el informe completo; Admin lo deshace con motivo', async () => {
      const w = await provisional('settle');
      await send(w.admin, w.dec.id);
      await generate(w.admin, 1, 2027);
      await send(w.admin, (await of(w.admin, w.contract.id, '2027-01')).id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const body = { contractId: w.contract.id, period: '2026-12', reason: 'Acordado con el inquilino' };
      const both = await Promise.all([post(w.admin, '/liquidaciones/rent-differences/settle', body), post(w.tokens[UserRole.Gerente], '/liquidaciones/rent-differences/settle', body)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      const settled = both.find((r) => r.status === 200)!.body;
      // El informe sigue con enero, y diciembre figura saldado con su motivo.
      expect(monthIn(settled, '2027-01')).toMatchObject({ status: 'pending' });
      expect(monthIn(settled, '2026-12')).toMatchObject({ status: 'settled', settlement: expect.objectContaining({ reason: 'Acordado con el inquilino' }) });
      const undo = { contractId: w.contract.id, period: '2026-12', reason: 'Se cargó por error' };
      await post(w.tokens[UserRole.Gerente], '/liquidaciones/rent-differences/unsettle', undo).expect(403);
      const undone = (await post(w.admin, '/liquidaciones/rent-differences/unsettle', undo).expect(200)).body;
      expect(monthIn(undone, '2026-12')).toMatchObject({ status: 'pending', delta: '510.00' });
      await post(w.admin, '/liquidaciones/rent-differences/unsettle', undo).expect(409);
    });
  });

  describe('generaciones simultáneas', () => {
    /** Detiene a cada llamada en el punto dado hasta que llegue la otra (o pase un segundo). */
    function barrier() {
      let arrived = 0;
      let release!: () => void;
      const both = new Promise<void>((r) => (release = r));
      return async () => {
        arrived++;
        if (arrived >= 2) release();
        await Promise.race([both, new Promise((r) => setTimeout(r, 1000))]);
      };
    }

    it('CP-2731 — enero y febrero generados a la vez cobran la diferencia de diciembre una sola vez', async () => {
      const w = await provisional('race-gen');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const service = app.get(LiquidacionesService) as any;
      const original = service.rentDifferenceMonths;
      const wait = barrier();
      const spy = jest.spyOn(service, 'rentDifferenceMonths').mockImplementation(async function (this: unknown, ...args: any[]) {
        const out = await original.apply(service, args);
        await wait();
        return out;
      });
      try {
        await Promise.all([generate(w.admin, 1, 2027), generate(w.admin, 2, 2027)]);
      } finally {
        spy.mockRestore();
      }
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
    });

    it('CP-2732 — saldar mientras se genera: el mes queda saldado o cobrado, nunca las dos cosas', async () => {
      const w = await provisional('race-settle');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const service = app.get(LiquidacionesService) as any;
      const original = service.rentDifferenceMonths;
      const wait = barrier();
      const spy = jest.spyOn(service, 'rentDifferenceMonths').mockImplementation(async function (this: unknown, ...args: any[]) {
        const out = await original.apply(service, args);
        await wait();
        return out;
      });
      let settle: request.Response;
      try {
        [, settle] = await Promise.all([
          generate(w.admin, 1, 2027),
          post(w.admin, '/liquidaciones/rent-differences/settle', { contractId: w.contract.id, period: '2026-12', reason: 'Acordado' }),
        ]);
      } finally {
        spy.mockRestore();
      }
      const charged = await differencesFor(w.admin, w.contract.id, '2026-12');
      const settled = await rawPrisma().rentDifferenceSettlement.count({ where: { contractId: w.contract.id } });
      if (settled > 0) {
        expect(settle!.status).toBe(200);
        expect(charged).toBe(0);
      } else {
        expect(settle!.status).toBe(409);
        expect(charged).toBe(D - P);
      }
    });
  });

  describe('al desplegar sobre datos del mecanismo anterior', () => {
    /** El relleno de la migración (idempotente): lo que corre `prisma migrate deploy`. */
    function backfill() {
      const dir = join(__dirname, '..', '..', 'prisma', 'migrations');
      const folder = readdirSync(dir).find((d) => d.endsWith('_diferencias_cobradas_antes_del_cambio'));
      expect(folder).toBeDefined();
      // Una sentencia por vez (el cliente no acepta varias juntas), en el orden del archivo.
      const sql = readFileSync(join(dir, folder!, 'migration.sql'), 'utf8')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('--'))
        .join('\n');
      return sql
        .split(/;\s*(?:\n|$)/)
        .map((x) => x.trim())
        .filter(Boolean)
        .reduce((p, statement) => p.then(() => rawPrisma().$executeRawUnsafe(statement)), Promise.resolve(0 as number));
    }

    it('CP-2733 — una corrección ya cobrada (diciembre a febrero en marzo) y un cargo tardío viejo no se vuelven a cobrar', async () => {
      const w = await provisional('legacy');
      await send(w.admin, w.dec.id);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await send(w.admin, (await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      // Como quedó en la base antes del cambio: marzo trajo un solo renglón por los tres meses, sin mes,
      // y el definitivo quedó sellado; las liquidaciones de entonces no guardan lo que correspondía.
      const final = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: w.contract.id, trueUpOfId: { not: null } } });
      await rawPrisma().contractAdjustment.update({ where: { id: final.id }, data: { trueUpBilledAt: new Date('2027-03-01T12:00:00.000Z') } });
      await rawPrisma().liquidacion.updateMany({ where: { contractId: w.contract.id }, data: { approvedRentNet: null, approvedAt: null } as any });
      const mar = await rawPrisma().liquidacion.create({
        data: {
          tenantId: w.tenantId,
          contractId: w.contract.id,
          period: new Date('2027-03-01T00:00:00.000Z'),
          dueDate: new Date('2027-03-10T00:00:00.000Z'),
          status: 'Enviada',
          subtotal: String(D + 3 * (D - P)),
          total: String(D + 3 * (D - P)),
          sentAt: new Date('2027-03-02T00:00:00.000Z'),
          lineItems: {
            create: [
              { tenantId: w.tenantId, type: 'Alquiler', description: 'Alquiler', amount: String(D), rentOrigin: 'Rent', sortOrder: 1, commissionable: true, beneficiary: 'Locador' },
              { tenantId: w.tenantId, type: 'AjusteRetroactivo', description: 'Corrección de ajuste provisorio (2026-12 a 2027-02)', amount: String(3 * (D - P)), sourceType: 'ContractAdjustment', sourceId: final.id, sortOrder: 2, commissionable: true, beneficiary: 'Locador' },
            ],
          },
        },
      });
      // Y un cargo de un ajuste tardío del mecanismo anterior, sin mes, en otro contrato de la inmobiliaria.
      const other = await createContract(w.admin);
      const property = (await rawPrisma().contract.findUniqueOrThrow({ where: { id: other.id } })).propertyId;
      await rawPrisma().pendingCharge.create({
        data: {
          tenantId: w.tenantId,
          propertyId: property,
          contractId: other.id,
          chargedTo: 'Inquilino',
          kind: 'AjusteRetroactivo',
          description: 'diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12',
          amount: '4550',
          incurredAt: new Date('2026-12-20T00:00:00.000Z'),
          sourceType: 'ContractAdjustment',
          sourceId: final.id,
        },
      });

      await backfill();
      await backfill(); // idempotente

      const settled = await rawPrisma().rentDifferenceSettlement.findMany({ where: { contractId: w.contract.id }, orderBy: { period: 'asc' } });
      expect(settled.map((s) => [s.period.toISOString().slice(0, 7), s.reason])).toEqual(
        ['2026-12', '2027-01', '2027-02'].map((p) => [p, `cobrada antes del cambio en la liquidación ${mar.id}`]),
      );
      const charge = await rawPrisma().pendingCharge.findFirstOrThrow({ where: { contractId: other.id } });
      expect(charge.forPeriod?.toISOString()).toBe('2026-12-01T00:00:00.000Z');

      // La prueba del mantenimiento lista lo que cobraría la próxima generación: nada para este contrato.
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences.filter((d: any) => d.contractId === w.contract.id)).toEqual([]);
      await generate(w.admin, 4, 2027);
      const apr = await of(w.admin, w.contract.id, '2027-04');
      expect(apr.lineItems.filter((l: any) => l.forPeriod)).toEqual([]);
    });

    it('CP-2734 — la prueba del mantenimiento lista, por contrato y mes, lo que cobraría la próxima generación', async () => {
      const w = await provisional('dry');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences).toEqual([
        expect.objectContaining({ contractId: w.contract.id, billedIn: '2027-01', period: '2026-12', amount: '510.00', expected: String(D) + '.00', base: String(P) + '.00', charged: '0.00' }),
      ]);
      await generate(w.admin, 1, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
    });
  });

  describe('lo que no es una diferencia por resolver', () => {
    it('CP-2735 — el mantenimiento no lista como no conforme un mes del provisorio que resuelve la corrección', async () => {
      const w = await provisional('enc');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.emittedNotConforming.map((x: any) => x.id)).not.toContain(w.dec.id);
    });

    it('CP-2736 — en el centro de carga un crédito al inquilino es una devolución, o lo carga Admin o Gerente con motivo', async () => {
      const base = await agency('credit');
      const contract = await createContract(base.admin);
      const row = (over: object) => ({ contractId: contract.id, chargedTo: 'Inquilino', description: 'Crédito', amount: '-20000', incurredAt: '2026-11-05', ...over });
      expect((await post(base.tokens[UserRole.Liquidaciones], '/charges', row({ kind: 'Otro' })).expect(400)).body.error).toBe('CREDIT_NEEDS_REASON');
      await post(base.tokens[UserRole.Liquidaciones], '/charges', row({ kind: 'Devolucion' })).expect(201);
      expect((await post(base.admin, '/charges', row({ kind: 'Otro' })).expect(400)).body.error).toBe('CREDIT_NEEDS_REASON');
      await post(base.admin, '/charges', row({ kind: 'Otro', creditReason: 'Nota de crédito por un mes sin agua' })).expect(201);
      await post(base.tokens[UserRole.Liquidaciones], '/charges', row({ kind: 'Otro', creditReason: 'No me corresponde' })).expect(403);
    });
  });
});
