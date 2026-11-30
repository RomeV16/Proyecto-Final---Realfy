import { INestApplication } from '@nestjs/common';
import request from 'supertest';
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
  const emitBeforeAdjustment = (id: string, approvedRentNet?: string) =>
    rawPrisma().liquidacion.update({
      where: { id },
      data: { status: 'Enviada', sentAt: new Date(), ...(approvedRentNet ? { approvedRentNet, approvedAt: new Date() } : {}) } as any,
    });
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

  /**
   * Rescinde como lo deja la rescisión (fecha y fin real, llaves devueltas, cronograma salteado) al último día del último
   * mes emitido: esos meses son futuros respecto de hoy y la rescisión por la API no acepta una fecha futura ni anterior
   * al último período emitido (ADR-0023).
   */
  async function rescindAfterIssued(contractId: string) {
    const last = await rawPrisma().liquidacion.findFirst({ where: { contractId, status: { not: 'Anulada' } }, orderBy: { period: 'desc' } });
    const p = last ? new Date(last.period) : new Date();
    const end = new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth() + 1, 0));
    await rawPrisma().contract.update({
      where: { id: contractId },
      data: { status: 'Rescindido', isActive: false, closedAt: new Date(), actualEndDate: end, terminationDate: end, terminationReason: 'Rescisión de prueba', deliveredAt: end } as any,
    });
    await rawPrisma().adjustmentSchedule.updateMany({ where: { contractId, status: 'Pending' }, data: { status: 'Skipped' } });
  }

  /** Como la aprobó la base antes del cambio, o emitida por fuera del flujo (el ajuste del mes la bloquearía). */
  const emitRaw = (id: string, data: Record<string, unknown> = {}) =>
    rawPrisma().liquidacion.update({ where: { id }, data: { status: 'Enviada', sentAt: new Date(), ...data } as any });
  /** Lo cobrado por un mes: su alquiler neto más todo lo que se cobró con su mes (renglones y cargos pendientes). */
  async function collectedFor(token: string, contractId: string, period: string) {
    const items = await all(token, contractId);
    const own = items.find((l) => String(l.period).startsWith(period));
    const net = own.lineItems
      .filter((l: any) => !l.forPeriod && ['Alquiler', 'Descuento'].includes(l.type) && l.sourceType !== 'ContractAdjustment' && l.sourceType !== 'PendingCharge')
      .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
    const lines = items
      .filter((l) => l.status !== 'Anulada')
      .flatMap((l) => l.lineItems)
      .filter((l: any) => String(l.forPeriod ?? '').startsWith(period))
      .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
    const charges = ((await get(token, `/charges?contractId=${contractId}`).expect(200)).body.items as any[])
      .filter((c) => c.status === 'Pendiente' && String(c.forPeriod ?? '').startsWith(period))
      .reduce((a: number, c: any) => a + Number(c.amount), 0);
    return Math.round((net + lines + charges) * 100) / 100;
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
        await emitBeforeAdjustment(dec.id, '100000');
        await ipc(base.tenantId, '2026-10', '2.500000', true);
        await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
        const [charge] = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
        expect(charge).toMatchObject({ kind: 'AjusteRetroactivo', amount: String(P - 100000) });
        await post(base.admin, `/charges/${charge.id}/${action}`, { reason: 'Acordado con el inquilino' }).expect(200);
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
      await rescindAfterIssued(w.contract.id);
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

  describe('sexta revisión', () => {
    /** Diciembre con 100.000 emitido antes del provisorio (aprobado con esa base), el provisorio tarde y su cargo. */
    async function lateProvisional(tag: string) {
      const base = await agency(tag);
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitRaw(dec.id, { approvedRentNet: '100000', approvedAt: new Date() });
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      return { ...base, contract, dec };
    }
    async function moveOut(token: string, contractId: string) {
      const preview = (await post(token, `/contracts/${contractId}/move-out/preview`).expect(200)).body;
      const draft = (await post(token, `/contracts/${contractId}/move-out`, { date: preview.date, items: preview.items }).expect(201)).body;
      await post(token, `/move-outs/${draft.id}/confirm`, {}).expect(200);
    }

    it('CP-2741 (A1) — lo convertido en cargo y cobrado en el egreso no vuelve a quedar pendiente', async () => {
      const w = await provisional('a1');
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await toRevision(w.admin, w.dec.id);
      await confirmAmounts(w.admin, w.dec.id, { collectDifference: true });
      await send(w.admin, w.dec.id);
      await rescindAfterIssued(w.contract.id);
      await post(w.admin, '/liquidaciones/rent-differences/charge', { contractId: w.contract.id, period: '2026-12', reason: 'Se cobra al egreso' }).expect(200);
      await moveOut(w.admin, w.contract.id);
      const charges = (await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items;
      // El de la diferencia quedó imputado por el egreso (el resto es lo que el inquilino sigue debiendo).
      expect(charges.filter((c: any) => c.forPeriod).map((c: any) => [c.amount, c.status])).toEqual([['510', 'Imputado']]);
      // La cuenta queda en cero: la ficha no ofrece convertirla otra vez.
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toBeUndefined();
    });

    it('CP-2741 (A1) — el cargo tardío de un provisorio cobrado en el egreso cuenta como cobrado', async () => {
      const w = await lateProvisional('a1-late');
      const [late] = (await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items;
      expect(late).toMatchObject({ amount: String(P - 100000), status: 'Pendiente' });
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toMatchObject({ status: 'pending', delta: '510.00' });
      await rescindAfterIssued(w.contract.id);
      await post(w.admin, '/liquidaciones/rent-differences/charge', { contractId: w.contract.id, period: '2026-12', reason: 'Se cobra al egreso' }).expect(200);
      await moveOut(w.admin, w.contract.id);
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toBeUndefined();
    });

    it('CP-2742 (M3) — con la casilla queda pendiente solo la diferencia del provisorio; una rebaja confirmada en el mismo borrador se respeta', async () => {
      const base = await agency('m3');
      await ipc(base.tenantId, '2026-09', '2.000000');
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      const contract = await createContract(base.admin);
      await post(base.admin, `/contracts/${contract.id}/agreements`, { kind: 'Bonificacion', effectiveFrom: '2026-10-01T00:00:00.000Z', termsPatch: { discountPct: '10' } }).expect(201);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      // El oficial es menor que el estimado: 100.000 × 1,02 × 1,02 = 104.040; con el 10 %, un crédito de 459.
      await prisma.baseClient.indexData.updateMany({
        where: { tenantId: base.tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
        data: { value: '2.000000', isEstimate: false, estimateSource: null },
      });
      await correct(base.tenantId);
      const rent = dec.lineItems.find((l: any) => l.type === 'Alquiler');
      await editLine(base.admin, dec.id, rent.id, { amount: '100000' }).expect(200);
      await toRevision(base.admin, dec.id);
      expect((await detail(base.admin, dec.id)).rentCheck).toMatchObject({ provisionalCorrection: true, provisionalDifference: '-459.00' });
      await confirmAmounts(base.admin, dec.id, { collectDifference: true });
      await send(base.admin, dec.id);
      await generate(base.admin, 1, 2027);
      // 100.000 − 10.455 (la bonificación del provisorio) − 459 = 89.086.
      expect(await collectedFor(base.admin, contract.id, '2026-12')).toBe(89086);
    });

    it('CP-2742 (M3) — un convenio que cambió el alquiler no habilita la casilla', async () => {
      const w = await provisional('m3-conv');
      await post(w.admin, `/contracts/${w.contract.id}/agreements`, { kind: 'Rebaja', effectiveFrom: '2026-12-01T00:00:00.000Z', termsPatch: { rentOverride: '90000' } }).expect(201);
      await toRevision(w.admin, w.dec.id);
      expect((await detail(w.admin, w.dec.id)).rentCheck).toMatchObject({ provisionalCorrection: false });
      expect((await confirmAmounts(w.admin, w.dec.id, { collectDifference: true }, 400)).body.error).toBe('COLLECT_DIFFERENCE_NOT_APPLICABLE');
    });

    it.each([
      ['ajuste de marzo aplicado antes de generar abril', 'antes'],
      ['ajuste de marzo aplicado después de generar abril', 'después'],
    ])('CP-2743 (M2) — %s: marzo cobra el alquiler del ajuste', async (_name, order) => {
      const w = await provisional(`m2-${order === 'antes' ? 'a' : 'd'}`);
      await send(w.admin, w.dec.id);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await send(w.admin, (await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      // Marzo sale con el provisorio cuando su ajuste todavía no existe.
      await generate(w.admin, 3, 2027);
      await emitRaw((await of(w.admin, w.contract.id, '2027-03')).id, { approvedRentNet: String(P), approvedAt: new Date() });
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(w.tenantId, month, '2.000000');
      const applyMarch = () => post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      if (order === 'antes') {
        await applyMarch();
        await generate(w.admin, 4, 2027);
      } else {
        await generate(w.admin, 4, 2027);
        await applyMarch();
        await generate(w.admin, 5, 2027);
      }
      const march = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: w.contract.id, adjustmentDate: new Date('2027-03-01T00:00:00.000Z') } });
      expect(await collectedFor(w.admin, w.contract.id, '2027-03')).toBe(Number(march.newAmount));
    });

    it('CP-2746 (M5) — anular el cargo de una diferencia es de Admin o Gerente con motivo, queda como saldo y se puede deshacer', async () => {
      const w = await lateProvisional('m5');
      const [late] = (await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items;
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await post(w.tokens[UserRole.Liquidaciones], `/charges/${late.id}/cancel`, { reason: 'No corresponde' }).expect(403);
      await post(w.admin, `/charges/${late.id}/cancel`, {}).expect(400);
      await post(w.tokens[UserRole.Gerente], `/charges/${late.id}/cancel`, { reason: 'Acordado con el inquilino' }).expect(200);
      expect(monthIn(await report(w.admin, w.contract.id), '2026-12')).toMatchObject({
        status: 'settled',
        settlement: expect.objectContaining({ reason: 'Cargo de la diferencia anulado: Acordado con el inquilino', cancelledChargeId: late.id }),
      });
      await post(w.admin, '/liquidaciones/rent-differences/unsettle', { contractId: w.contract.id, period: '2026-12', reason: 'Se anuló por error' }).expect(200);
      // Deshacerlo reactiva el cargo anulado: el mes queda como antes de anular (pendiente solo la corrección).
      const back = monthIn(await report(w.admin, w.contract.id), '2026-12');
      expect(back).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
      expect(back.history).toEqual([expect.objectContaining({ revokeReason: 'Se anuló por error' })]);
      expect((await get(w.admin, `/charges?contractId=${w.contract.id}`).expect(200)).body.items).toEqual([expect.objectContaining({ id: late.id, status: 'Pendiente' })]);
    });

    it('CP-2747 (B4) — la prueba del mantenimiento no lista un contrato que ya no se genera', async () => {
      const w = await provisional('b4');
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await toRevision(w.admin, w.dec.id);
      await confirmAmounts(w.admin, w.dec.id, { collectDifference: true });
      await send(w.admin, w.dec.id);
      await rescindAfterIssued(w.contract.id);
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences.filter((d: any) => d.contractId === w.contract.id)).toEqual([]);
      expect(Array.isArray(dry.toReview)).toBe(true);
    });

    it('CP-2748 (B5) — el motivo de un crédito se guarda y no se pierde al editar el importe', async () => {
      const base = await agency('b5');
      const contract = await createContract(base.admin);
      const created = (
        await post(base.admin, '/charges', { contractId: contract.id, chargedTo: 'Inquilino', kind: 'Otro', description: 'Mes sin agua', amount: '-20000', incurredAt: '2026-11-05', creditReason: 'Nota de crédito por un mes sin agua' }).expect(201)
      ).body.items[0];
      const edited = await http().patch(`/api/charges/${created.id}`).set(auth(base.admin)).send({ amount: '-15000', notes: 'otra nota' }).expect(200);
      expect(edited.body).toMatchObject({ amount: '-15000', creditReason: 'Nota de crédito por un mes sin agua', notes: 'otra nota' });
    });

    it('CP-2749 (B6) — sin retroactivo, una aprobada antes del cambio y enviada después no cobra la corrección', async () => {
      const base = await agency('b6', 'SinRetroactivo');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      // Aprobada con 100.000 antes del cambio (sin huella ni base), con el provisorio aplicado después.
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { status: 'Aprobada', approvedAt: null, approvedRentNet: null, approvedLinesHash: null } as any });
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      await fixIpcOctober(base.tenantId);
      await correct(base.tenantId);
      await confirmAmounts(base.admin, dec.id);
      await post(base.admin, `/liquidaciones/${dec.id}/transition`, { status: 'Enviada' }).expect(200);
      await generate(base.admin, 1, 2027);
      expect(await differencesFor(base.admin, contract.id, '2026-12')).toBe(0);
    });

    it('CP-2750 (C) — el cargo tardío de un mes no cambia por un convenio cargado después con efecto retroactivo', async () => {
      const base = await agency('c-late');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitRaw(dec.id, { approvedRentNet: '100000', approvedAt: new Date() });
      await post(base.admin, `/contracts/${contract.id}/agreements`, { kind: 'Bonificacion', effectiveFrom: '2026-12-01T00:00:00.000Z', termsPatch: { discountPct: '10' } }).expect(201);
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      const charges = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
      expect(charges.map((c: any) => [c.kind, c.amount])).toEqual([['AjusteRetroactivo', String(P - 100000)]]);
    });
  });

  describe('séptima revisión: los meses aprobados antes del cambio se revisan a mano', () => {
    /** Una liquidación como la dejó la base antes del cambio: emitida, sin base guardada. */
    const legacy = (id: string, data: Record<string, unknown> = {}) =>
      rawPrisma().liquidacion.update({ where: { id }, data: { status: 'Enviada', sentAt: new Date(), approvedRentNet: null, approvedAt: null, ...data } as any });
    async function review(token: string, contractId: string) {
      return (await get(token, `/liquidaciones/rent-differences/review?contractId=${contractId}`).expect(200)).body as any[];
    }

    it('CP-2800 — con datos del mecanismo anterior, la generación no agrega diferencias por meses anteriores; todos quedan para revisar con su sugerencia', async () => {
      // Diciembre con el provisorio y enero rebajado a mano a 100.000, emitidos antes del cambio; la
      // corrección corre y febrero (en borrador) trae el renglón viejo de la corrección de diciembre.
      const w = await provisional('legado');
      await legacy(w.dec.id);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      await rawPrisma().liquidacionLineItem.update({ where: { id: jan.lineItems.find((l: any) => l.type === 'Alquiler').id }, data: { amount: '100000' } });
      await legacy(jan.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const final = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: w.contract.id, trueUpOfId: { not: null } } });
      await generate(w.admin, 2, 2027);
      const feb = await of(w.admin, w.contract.id, '2027-02');
      const old = await rawPrisma().liquidacionLineItem.create({
        data: { tenantId: w.tenantId, liquidacionId: feb.id, type: 'AjusteRetroactivo', description: 'Corrección de ajuste provisorio (2026-12 a 2027-01)', amount: String(2 * (D - P)), commissionable: true, beneficiary: 'Locador', sourceType: 'ContractAdjustment', sourceId: final.id, sortOrder: 9 } as any,
      });
      // Nada automático: ni la prueba del mantenimiento ni la generación traen diferencias de esos meses.
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences.filter((d: any) => d.contractId === w.contract.id)).toEqual([]);
      // (Marzo no se puede prever todavía: le faltan los índices; también figura para revisar.)
      expect(dry.toReview.filter((r: any) => r.contractId === w.contract.id && r.kind === 'LEGACY_MONTH').map((r: any) => [r.kind, r.period])).toEqual([
        ['LEGACY_MONTH', '2026-12'],
        ['LEGACY_MONTH', '2027-01'],
      ]);
      expect((await of(w.admin, w.contract.id, '2027-02')).lineItems.filter((l: any) => l.forPeriod)).toEqual([]);
      await send(w.admin, feb.id);
      for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(w.tenantId, month, '2.000000');
      await post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      await generate(w.admin, 3, 2027);
      expect((await of(w.admin, w.contract.id, '2027-03')).lineItems.filter((l: any) => l.forPeriod || l.sourceType === 'ContractAdjustment')).toEqual([]);
      expect(await rawPrisma().pendingCharge.count({ where: { contractId: w.contract.id } })).toBe(0);
      // A revisar: lo emitido, el provisorio y el definitivo, lo generado y lo de hoy. El renglón viejo
      // de febrero (510 por mes, diciembre y enero) se atribuye a cada mes y se descuenta: la
      // sugerencia es 0 y se puede saldar en 0 (la rebaja de enero no se revierte: se parte de lo generado).
      const r = await review(w.admin, w.contract.id);
      const fromOld = [expect.objectContaining({ kind: 'line', id: old.id, liquidacionId: feb.id, documentPeriod: '2027-02', amount: '510.00' })];
      expect(r).toEqual([
        expect.objectContaining({ period: '2026-12', emitted: String(P) + '.00', provisionalRent: String(P), officialRent: String(D), generatedThen: String(P) + '.00', expectedNow: String(D) + '.00', alreadyCollected: fromOld, possible: [], collectedBefore: '510.00', suggested: '0.00', coveredByOld: true }),
        expect.objectContaining({ period: '2027-01', emitted: '100000.00', generatedThen: String(P) + '.00', expectedNow: String(D) + '.00', alreadyCollected: fromOld, suggested: '0.00', coveredByOld: true }),
      ]);
      // Se saldan en 0 los dos juntos, con un motivo común (Admin o Gerente).
      const covered = { contractId: w.contract.id, periods: ['2026-12', '2027-01'], reason: 'Cobrado en febrero con el renglón viejo' };
      await post(w.tokens[UserRole.Liquidaciones], '/liquidaciones/rent-differences/settle-covered', covered).expect(403);
      expect(await (await post(w.admin, '/liquidaciones/rent-differences/settle-covered', covered).expect(200)).body).toEqual([]);
      expect(await review(w.admin, w.contract.id)).toEqual([]);
      expect(await rawPrisma().rentDifferenceSettlement.count({ where: { contractId: w.contract.id, revokedAt: null } })).toBe(2);
    });

    it('CP-2803 (N2, N3, L1) — un provisorio tardío sobre un mes anterior al cambio no deja cargo; el cargo viejo se cobra por su documento y convertir el mes lo cobra una sola vez', async () => {
      const base = await agency('n2');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await legacy(dec.id);
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      expect((await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items).toEqual([]);
      // El cargo tardío del mecanismo anterior, sin mes.
      const propertyId = (await rawPrisma().contract.findUniqueOrThrow({ where: { id: contract.id } })).propertyId;
      const oldCharge = await rawPrisma().pendingCharge.create({
        data: { tenantId: base.tenantId, propertyId, contractId: contract.id, chargedTo: 'Inquilino', kind: 'AjusteRetroactivo', description: 'diferencia del ajuste del 01/12/2026 no incluida en la liquidación de 2026-12', amount: String(P - 100000), incurredAt: new Date('2026-12-20T00:00:00.000Z'), sourceType: 'ContractAdjustment', sourceId: 'mecanismo-anterior' } as any,
      });
      await fixIpcOctober(base.tenantId);
      await correct(base.tenantId);
      const dry = (await post(base.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences).toEqual([]);
      const r = await review(base.admin, contract.id);
      expect(r).toEqual([
        // El cargo viejo dice su mes: se atribuye a diciembre y se descuenta (5.060 − 4.550 = 510).
        expect.objectContaining({ period: '2026-12', emitted: '100000.00', provisionalRent: String(P), officialRent: String(D), generatedThen: '100000.00', expectedNow: String(D) + '.00', collectedBefore: '4550.00', suggested: '510.00', coveredByOld: false }),
      ]);
      expect(r[0].alreadyCollected).toEqual([expect.objectContaining({ kind: 'charge', id: oldCharge.id, status: 'Pendiente', amount: '4550.00' })]);
      await generate(base.admin, 1, 2027);
      const jan = await of(base.admin, contract.id, '2027-01');
      expect(jan.lineItems.filter((l: any) => l.forPeriod || l.sourceType === 'ContractAdjustment')).toEqual([]);
      // Admin o Gerente lo convierte en cargo: el importe lo decide la persona.
      const body = { contractId: contract.id, period: '2026-12', reason: 'El cargo viejo cubrió el provisorio' };
      await post(base.tokens[UserRole.Liquidaciones], '/liquidaciones/rent-differences/charge', { ...body, amount: '510' }).expect(403);
      expect((await post(base.admin, '/liquidaciones/rent-differences/charge', body).expect(400)).body.error).toBe('AMOUNT_REQUIRED');
      await post(base.admin, '/liquidaciones/rent-differences/charge', { ...body, amount: '510' }).expect(200);
      expect(await review(base.admin, contract.id)).toEqual([]);
      expect((await post(base.admin, '/liquidaciones/rent-differences/charge', { ...body, amount: '510' }).expect(409)).body.error).toBe('NOTHING_TO_CHARGE');
      const charges = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items as any[];
      expect(charges.filter((c) => String(c.forPeriod ?? '').startsWith('2026-12'))).toEqual([expect.objectContaining({ amount: '510', status: 'Pendiente', notes: body.reason })]);
      // La generación siguiente no agrega nada más por diciembre.
      await send(base.admin, jan.id);
      await generate(base.admin, 2, 2027);
      expect((await of(base.admin, contract.id, '2027-02')).lineItems.filter((l: any) => l.sourceType === 'ContractAdjustment')).toEqual([]);
    });

    it('CP-2801 (R1, N1) — sin retroactivo, un provisorio aplicado después de aprobar el mes no entra en lo que le corresponde', async () => {
      const w = await provisional('n1', { sinRetro: true });
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await send(w.admin, (await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      await generate(w.admin, 3, 2027);
      // Marzo se aprueba con el definitivo; después se aplica el provisorio de marzo (con un estimado).
      await emitRaw((await of(w.admin, w.contract.id, '2027-03')).id, { approvedRentNet: String(D), approvedAt: new Date() });
      for (const month of ['2026-11', '2026-12']) await ipc(w.tenantId, month, '2.000000');
      await ipc(w.tenantId, '2027-01', '2.000000', true);
      await post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      const march = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: w.contract.id, adjustmentDate: new Date('2027-03-01T00:00:00.000Z') } });
      expect(march.isProvisional).toBe(true);
      await generate(w.admin, 4, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2027-03')).toBe(0);
    });

    it('CP-2806 (R1) — sin retroactivo, un provisorio corregido aplicado después de aprobar el mes no lo saca del tramo anterior', async () => {
      const w = await provisional('n1b', { sinRetro: true });
      const approveAt = async (id: string) => emitRaw(id, { approvedRentNet: String(P), approvedAt: new Date() });
      await approveAt(w.dec.id);
      // Enero a marzo aprobados con el provisorio de diciembre (marzo, antes de su propio ajuste).
      for (const m of [1, 2, 3]) {
        await generate(w.admin, m, 2027);
        await approveAt((await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      // El provisorio de marzo, tarde; después se corrigen los dos.
      for (const month of ['2026-11', '2026-12']) await ipc(w.tenantId, month, '2.000000');
      await ipc(w.tenantId, '2027-01', '2.000000', true);
      await post(w.admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [w.contract.id] }).expect(201);
      await fixIpcOctober(w.tenantId);
      await prisma.baseClient.indexData.updateMany({ where: { tenantId: w.tenantId, indexType: 'IPC', period: new Date('2027-01-01T00:00:00.000Z') }, data: { isEstimate: false, estimateSource: null } });
      await correct(w.tenantId);
      const finals = await rawPrisma().contractAdjustment.count({ where: { contractId: w.contract.id, trueUpOfId: { not: null } } });
      expect(finals).toBe(2);
      await generate(w.admin, 4, 2027);
      for (const month of ['2026-12', '2027-01', '2027-02', '2027-03']) expect([month, await differencesFor(w.admin, w.contract.id, month)]).toEqual([month, D - P]);
    });

    it('CP-2802 — un saldo vigente por mes: anular otro cargo de un mes saldado da 409, y deshacer el saldo de un cargo anulado lo reactiva', async () => {
      const base = await agency('saldo-unico');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitRaw(dec.id, { approvedRentNet: '100000', approvedAt: new Date() });
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      await fixIpcOctober(base.tenantId);
      await correct(base.tenantId);
      await rescindAfterIssued(contract.id);
      await post(base.admin, '/liquidaciones/rent-differences/charge', { contractId: contract.id, period: '2026-12', reason: 'Al egreso' }).expect(200);
      const charges = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items as any[];
      const late = charges.find((c) => c.amount === String(P - 100000));
      const diff = charges.find((c) => c.amount === String(D - P));
      await post(base.tokens[UserRole.Gerente], `/charges/${late.id}/cancel`, { reason: 'Acordado' }).expect(200);
      expect((await post(base.admin, `/charges/${diff.id}/cancel`, { reason: 'También' }).expect(409)).body.error).toBe('MONTH_ALREADY_SETTLED');
      expect(await rawPrisma().rentDifferenceSettlement.count({ where: { contractId: contract.id, revokedAt: null } })).toBe(1);
      await post(base.admin, '/liquidaciones/rent-differences/unsettle', { contractId: contract.id, period: '2026-12', reason: 'Se anuló por error' }).expect(200);
      const after = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items as any[];
      expect(after.find((c) => c.id === late.id).status).toBe('Pendiente');
      // El mes queda como antes de anular: cobrado por los dos cargos, nada pendiente.
      expect(monthIn(await report(base.admin, contract.id), '2026-12')).toBeUndefined();
    });

    it('CP-2805 — fuera de un tramo, deshacer el saldo de un cargo tardío anulado lo vuelve a cobrar', async () => {
      const base = await agency('fuera-del-tramo');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitRaw(dec.id, { approvedRentNet: '100000', approvedAt: new Date() });
      // El ajuste de diciembre, definitivo y tarde: deja su cargo con el mes; no hay provisorio ni tramo.
      await ipc(base.tenantId, '2026-10', '2.500000');
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      const [late] = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
      expect(late).toMatchObject({ amount: String(P - 100000), forPeriod: '2026-12-01T00:00:00.000Z', status: 'Pendiente' });
      await post(base.tokens[UserRole.Gerente], `/charges/${late.id}/cancel`, { reason: 'Acordado' }).expect(200);
      // Se ve como saldado en la ficha (para poder deshacerlo), con el ajuste que dejó el cargo.
      const settled = await report(base.admin, contract.id);
      expect(settled).toEqual([expect.objectContaining({ provisionalRent: null, officialRent: String(P), months: [expect.objectContaining({ period: '2026-12', status: 'settled', settlement: expect.objectContaining({ cancelledChargeId: late.id }) })] })]);
      await post(base.admin, '/liquidaciones/rent-differences/unsettle', { contractId: contract.id, period: '2026-12', reason: 'Se anuló por error' }).expect(200);
      expect(await report(base.admin, contract.id)).toEqual([]);
      const [back] = (await get(base.admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
      expect(back).toMatchObject({ id: late.id, status: 'Pendiente', amount: String(P - 100000) });
      await generate(base.admin, 1, 2027);
      expect((await of(base.admin, contract.id, '2027-01')).lineItems.some((l: any) => l.amount === String(P - 100000))).toBe(true);
    });
  });

  describe('octava revisión', () => {
    const legacy = (id: string, data: Record<string, unknown> = {}) =>
      rawPrisma().liquidacion.update({ where: { id }, data: { status: 'Enviada', sentAt: new Date(), approvedRentNet: null, approvedAt: null, ...data } as any });
    async function review(token: string, contractId: string) {
      return (await get(token, `/liquidaciones/rent-differences/review?contractId=${contractId}`).expect(200)).body as any[];
    }
    async function moveOut(token: string, contractId: string) {
      const preview = (await post(token, `/contracts/${contractId}/move-out/preview`).expect(200)).body;
      const draft = (await post(token, `/contracts/${contractId}/move-out`, { date: preview.date, items: preview.items }).expect(201)).body;
      await post(token, `/move-outs/${draft.id}/confirm`, {}).expect(200);
    }
    /** Diciembre con 100.000 aprobado después del cambio (con su base), el provisorio tarde y su cargo, y la corrección. */
    async function lateThenCorrected(tag: string) {
      const base = await agency(tag);
      await ipc(base.tenantId, '2026-09', '2.000000');
      const contract = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      const dec = await of(base.admin, contract.id, '2026-12');
      await emitRaw(dec.id, { approvedRentNet: '100000', approvedAt: new Date() });
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      await fixIpcOctober(base.tenantId);
      await correct(base.tenantId);
      return { ...base, contract, dec };
    }

    it('CP-2810 — el renglón viejo de una corrección se atribuye a cada mes que cubrió y se descuenta de la sugerencia; el mes que no tiene nada que revisar no se lista', async () => {
      const w = await provisional('renglon-viejo');
      await legacy(w.dec.id);
      for (const m of [1, 2]) {
        await generate(w.admin, m, 2027);
        await legacy((await of(w.admin, w.contract.id, `2027-0${m}`)).id);
      }
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const final = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: w.contract.id, trueUpOfId: { not: null } } });
      // Marzo, enviado antes del cambio con el definitivo y el renglón viejo de diciembre a febrero (3 × 510).
      await generate(w.admin, 3, 2027);
      const mar = await of(w.admin, w.contract.id, '2027-03');
      await rawPrisma().liquidacionLineItem.create({
        data: { tenantId: w.tenantId, liquidacionId: mar.id, type: 'AjusteRetroactivo', description: 'Corrección de ajuste provisorio (2026-12 a 2027-02)', amount: String(3 * (D - P)), commissionable: true, beneficiary: 'Locador', sourceType: 'ContractAdjustment', sourceId: final.id, sortOrder: 9 } as any,
      });
      await legacy(mar.id);
      const r = await review(w.admin, w.contract.id);
      // Marzo salió con el definitivo y no tiene nada viejo: no se lista. Los otros tres sugieren 0.
      expect(r.map((x) => [x.period, x.suggested, x.coveredByOld, x.alreadyCollected.map((a: any) => [a.documentPeriod, a.amount])])).toEqual([
        ['2026-12', '0.00', true, [['2027-03', '510.00']]],
        ['2027-01', '0.00', true, [['2027-03', '510.00']]],
        ['2027-02', '0.00', true, [['2027-03', '510.00']]],
      ]);
      // Saldar en 0 solo vale para meses cubiertos.
      expect((await post(w.admin, '/liquidaciones/rent-differences/settle-covered', { contractId: w.contract.id, periods: ['2026-12', '2027-03'], reason: 'Cobrado en marzo' }).expect(409)).body.error).toBe('NOT_COVERED');
      await post(w.tokens[UserRole.Gerente], '/liquidaciones/rent-differences/settle-covered', { contractId: w.contract.id, periods: ['2026-12', '2027-01', '2027-02'], reason: 'Cobrado en marzo' }).expect(200);
      expect(await review(w.admin, w.contract.id)).toEqual([]);
      // Si la liquidación del renglón se anula, deja de contar: los meses vuelven a sugerir 510, sin cargarlo.
      await post(w.admin, '/liquidaciones/rent-differences/unsettle', { contractId: w.contract.id, period: '2027-01', reason: 'Revisar' }).expect(200);
      await rawPrisma().liquidacion.update({ where: { id: mar.id }, data: { status: 'Anulada' } });
      expect((await review(w.admin, w.contract.id)).map((x) => [x.period, x.suggested, x.alreadyCollected.length])).toEqual([['2027-01', '510.00', 0]]);
    });

    it('CP-2811 — la prueba del mantenimiento lista la diferencia de la última liquidación de un contrato que termina, como la generación', async () => {
      const w = await provisional('termina');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      // Vence a fin de enero: la generación de enero todavía lo liquida.
      await rawPrisma().contract.update({ where: { id: w.contract.id }, data: { status: 'Vencido', actualEndDate: new Date('2027-01-31T00:00:00.000Z') } as any });
      const dry = (await post(w.admin, '/liquidaciones/maintenance/recalculate-drafts', {}).expect(200)).body;
      expect(dry.nextDifferences.filter((d: any) => d.contractId === w.contract.id)).toEqual([expect.objectContaining({ billedIn: '2027-01', period: '2026-12', amount: '510.00' })]);
      await generate(w.admin, 1, 2027);
      expect(await differencesFor(w.admin, w.contract.id, '2026-12')).toBe(D - P);
    });

    it('CP-2812 (N6) — sin próxima liquidación y con el egreso confirmado, convertir en cargo o deshacer el saldo de un cargo anulado da 409 con qué hacer', async () => {
      const a = await lateThenCorrected('n6-cargo');
      await rescindAfterIssued(a.contract.id);
      await moveOut(a.admin, a.contract.id);
      expect(monthIn(await report(a.admin, a.contract.id), '2026-12')).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
      const refused = await post(a.admin, '/liquidaciones/rent-differences/charge', { contractId: a.contract.id, period: '2026-12', reason: 'Al egreso' }).expect(409);
      expect(refused.body).toMatchObject({ error: 'NO_PLACE_TO_COLLECT', message: expect.stringContaining('dalo por saldado') });
      await post(a.admin, '/liquidaciones/rent-differences/settle', { contractId: a.contract.id, period: '2026-12', reason: 'Cobrado por fuera del sistema' }).expect(200);

      const b = await lateThenCorrected('n6-saldo');
      const [late] = (await get(b.admin, `/charges?contractId=${b.contract.id}`).expect(200)).body.items;
      await post(b.tokens[UserRole.Gerente], `/charges/${late.id}/cancel`, { reason: 'Acordado' }).expect(200);
      await rescindAfterIssued(b.contract.id);
      await moveOut(b.admin, b.contract.id);
      expect((await post(b.admin, '/liquidaciones/rent-differences/unsettle', { contractId: b.contract.id, period: '2026-12', reason: 'Por error' }).expect(409)).body.error).toBe('NO_PLACE_TO_COLLECT');
      // El cargo sigue anulado (el egreso deja aparte su propio saldo como cargo).
      expect(((await get(b.admin, `/charges?contractId=${b.contract.id}`).expect(200)).body.items as any[]).find((c) => c.id === late.id)).toMatchObject({ status: 'Anulado' });
      expect(await rawPrisma().rentDifferenceSettlement.count({ where: { contractId: b.contract.id, revokedAt: null } })).toBe(1);
    });

    it('CP-2813 — aplicar un ajuste o generar avisa cuántos meses anteriores al cambio quedaron para revisar a mano', async () => {
      const base = await agency('aviso');
      await ipc(base.tenantId, '2026-09', '2.000000');
      const one = await createContract(base.admin);
      const two = await createContract(base.admin);
      await generate(base.admin, 12, 2026);
      await legacy((await of(base.admin, one.id, '2026-12')).id);
      await legacy((await of(base.admin, two.id, '2026-12')).id);
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      const batch = (await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [one.id] }).expect(201)).body;
      expect(batch.legacyToReview).toEqual({ count: 1, contracts: [{ contractId: one.id, periods: ['2026-12'] }] });
      // La generación de enero aplica el ajuste vencido del otro: también lo dice.
      const generated = (await generate(base.admin, 1, 2027)).body;
      expect(generated.legacyToReview).toEqual({ count: 1, contracts: [{ contractId: two.id, periods: ['2026-12'] }] });
    });

    it('CP-2821 — la corrección automática que deja meses anteriores al cambio para revisar lo dice y avisa a Admin y Gerente', async () => {
      const w = await provisional('aviso-correccion');
      await legacy(w.dec.id);
      await fixIpcOctober(w.tenantId);
      const run = await correct(w.tenantId);
      expect(run.legacyToReview).toEqual({ count: 1, contracts: [{ contractId: w.contract.id, periods: ['2026-12'] }] });
      const inbox = (await get(w.tokens[UserRole.Gerente], '/notifications').expect(200)).body;
      const items = (inbox.items ?? inbox.data ?? inbox) as any[];
      expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ entityType: 'ContractRentReview', entityId: w.contract.id })]));
    });

    it('CP-2814 — la lista a revisar pide el contrato y la ven los roles de liquidaciones', async () => {
      const base = await agency('roles-revision');
      const contract = await createContract(base.admin);
      for (const role of [UserRole.Ventas, UserRole.Lectura]) {
        await createUserDirect(prisma, base.tenantId, { email: `${role.toLowerCase()}@roles-revision.test`, password: PASSWORD, role });
      }
      const ventas = (await loginUser(app, 'ventas@roles-revision.test', PASSWORD)).accessToken;
      const lectura = (await loginUser(app, 'lectura@roles-revision.test', PASSWORD)).accessToken;
      await get(base.admin, '/liquidaciones/rent-differences/review').expect(400);
      await get(base.admin, '/liquidaciones/rent-differences/review?contractId=nada').expect(400);
      await get(base.admin, '/liquidaciones/rent-differences/review?contractId=00000000-0000-4000-8000-000000000000').expect(404);
      await get(ventas, `/liquidaciones/rent-differences/review?contractId=${contract.id}`).expect(403);
      expect((await get(lectura, `/liquidaciones/rent-differences/review?contractId=${contract.id}`).expect(200)).body).toEqual([]);
      expect((await get(base.tokens[UserRole.Liquidaciones], `/liquidaciones/rent-differences/review?contractId=${contract.id}`).expect(200)).body).toEqual([]);
    });
  });

  describe('el mes de la entrega', () => {
    /** Como deja el contrato la entrega registrada (fin real, Vencido, cerrado ahora). */
    const handover = (contractId: string, day: string) =>
      rawPrisma().contract.update({ where: { id: contractId }, data: { actualEndDate: new Date(`${day}T00:00:00.000Z`), status: 'Vencido', isActive: false, closedAt: new Date() } as any });
    const rentOf = (l: any) => Number(l.lineItems.find((x: any) => x.type === 'Alquiler').amount);

    it('CP-2817 — emitido por el mes entero con el provisorio y la entrega registrada después: queda pendiente solo definitivo − provisorio del mes entero', async () => {
      const w = await provisional('entrega-prov');
      await send(w.admin, w.dec.id);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      expect(rentOf(jan)).toBe(P);
      await send(w.admin, jan.id);
      await handover(w.contract.id, '2027-01-10');
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const r = await report(w.admin, w.contract.id);
      expect(monthIn(r, '2027-01')).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
      expect(monthIn(r, '2026-12')).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
    });

    it('CP-2818 — emitido por el mes entero con el definitivo y la entrega registrada después: no queda nada', async () => {
      const w = await provisional('entrega-def');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      expect(rentOf(jan)).toBe(D);
      await send(w.admin, jan.id);
      await handover(w.contract.id, '2027-01-10');
      expect(monthIn(await report(w.admin, w.contract.id), '2027-01')).toBeUndefined();
    });

    it('CP-2819 — con la entrega registrada antes de emitir, el borrador sale prorrateado y la diferencia es la prorrateada', async () => {
      const w = await provisional('entrega-antes');
      await send(w.admin, w.dec.id);
      await handover(w.contract.id, '2027-01-10');
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      const prorated = rentOf(jan);
      expect(prorated).toBeLessThan(P);
      await send(w.admin, jan.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const month = monthIn(await report(w.admin, w.contract.id), '2027-01');
      expect(month.status).toBe('pending');
      expect(Number(month.delta)).toBeGreaterThan(0);
      expect(Math.abs(Number(month.delta) - ((D - P) * prorated) / P)).toBeLessThan(1);
    });

    it('CP-2820 — un mes anterior al cambio emitido por el mes entero y entregado después sugiere la diferencia del mes entero', async () => {
      const w = await provisional('entrega-legado');
      await rawPrisma().liquidacion.update({ where: { id: w.dec.id }, data: { status: 'Enviada', sentAt: new Date(), approvedRentNet: null, approvedAt: null } as any });
      await handover(w.contract.id, '2026-12-10');
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      const r = (await get(w.admin, `/liquidaciones/rent-differences/review?contractId=${w.contract.id}`).expect(200)).body as any[];
      expect(r).toEqual([expect.objectContaining({ period: '2026-12', generatedThen: String(P) + '.00', expectedNow: String(D) + '.00', suggested: String(D - P) + '.00' })]);
    });
  });

  describe('el mes de la rescisión', () => {
    /** Como deja el contrato la rescisión (fecha y fin real, Rescindido, cerrado ahora). */
    const terminate = (contractId: string, day: string) =>
      rawPrisma().contract.update({
        where: { id: contractId },
        data: { actualEndDate: new Date(`${day}T00:00:00.000Z`), terminationDate: new Date(`${day}T00:00:00.000Z`), terminationReason: 'Mutuo acuerdo', status: 'Rescindido', isActive: false, closedAt: new Date() } as any,
      });
    const rentOf = (l: any) => Number(l.lineItems.find((x: any) => x.type === 'Alquiler').amount);

    it('CP-3011 — emitido por el mes entero con el provisorio, corregido y rescindido a mitad de mes después: queda pendiente solo definitivo − provisorio del mes entero, sin un crédito por los días no ocupados', async () => {
      const w = await provisional('rescision-prov');
      await send(w.admin, w.dec.id);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      expect(rentOf(jan)).toBe(P);
      await send(w.admin, jan.id);
      // La corrección corre con el contrato vigente (la de un rescindido no se aplica) y después se rescinde.
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await terminate(w.contract.id, '2027-01-10');
      const r = await report(w.admin, w.contract.id);
      expect(monthIn(r, '2027-01')).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
      expect(monthIn(r, '2026-12')).toMatchObject({ status: 'pending', delta: String(D - P) + '.00' });
    });

    it('CP-3012 — emitido por el mes entero con el definitivo y rescindido después: no queda nada', async () => {
      const w = await provisional('rescision-def');
      await send(w.admin, w.dec.id);
      await fixIpcOctober(w.tenantId);
      await correct(w.tenantId);
      await generate(w.admin, 1, 2027);
      const jan = await of(w.admin, w.contract.id, '2027-01');
      expect(rentOf(jan)).toBe(D);
      await send(w.admin, jan.id);
      await terminate(w.contract.id, '2027-01-10');
      expect(monthIn(await report(w.admin, w.contract.id), '2027-01')).toBeUndefined();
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
