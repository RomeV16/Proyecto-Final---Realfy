import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ClsService } from 'nestjs-cls';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { LiquidacionesService } from '../../src/modules/liquidaciones/liquidaciones.service';
import { AdjustmentTrueUpService } from '../../src/modules/index-data/adjustment-trueup.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { UserRole, PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod, todayInAR } from '@realfy/shared';

const PASSWORD = 'Password123!';
/** Un vencimiento que siempre está por venir: el de una emitida que la prueba no quiere vencida (ni con multa). */
const enTreintaDias = () => new Date(todayInAR().getTime() + 30 * 86_400_000);
const NOT_CONFORMING = 'RENT_LINES_NOT_CONFORMING';

/**
 * El alquiler de un borrador frente a lo que corresponde por contrato (DEF-426): se compara el
 * conjunto de renglones de alquiler y bonificación del borrador con el que armaría hoy el
 * generador, y uno distinto no se aprueba ni se envía sin restablecerlo o confirmarlo. Contratos
 * sintéticos: IPC trimestral, $100.000 desde el 1/9/2026 (el primer ajuste vence el 1/12).
 */
describe('El alquiler del borrador frente al contrato (e2e)', () => {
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
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Ada', lastName: 'Admin' });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of [UserRole.Gerente, UserRole.Lectura]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId: admin.user.tenantId as string, tokens, admin: admin.accessToken as string };
  }

  async function createContract(token: string, extra: Record<string, unknown> = {}) {
    const person = async (firstName: string) => (await post(token, '/persons', { firstName, lastName: 'Sintética' }).expect(201)).body.id;
    const owner = await person('Olga');
    const tenant = await person('Ines');
    await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', {
      title: `Unidad ${Math.random().toString(36).slice(2, 7)}`,
      type: PropertyType.Departamento,
    }).expect(201);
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
      data: {
        tenantId,
        indexType: 'IPC',
        period: new Date(`${month}-01T00:00:00.000Z`),
        value,
        source: 'INDEC',
        isEstimate,
        estimateSource: isEstimate ? 'REM' : null,
      },
    });
  /** Corre una operación del servicio dentro del contexto de la inmobiliaria, como el proceso diario. */
  const asTenant = <T>(tenantId: string, fn: () => Promise<T>) =>
    app.get(ClsService).run(async () => {
      app.get(TenantContextService).setTenantId(tenantId);
      return fn();
    });

  const generate = (token: string, month: number, year: number) => post(token, '/liquidaciones/generate', { month, year }).expect(201);
  const detail = async (token: string, id: string) => (await get(token, `/liquidaciones/${id}`).expect(200)).body;

  async function liquidacionOf(token: string, contractId: string, period: string) {
    const items = (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
    const found = items.find((l) => String(l.period).startsWith(period));
    return found ? detail(token, found.id) : undefined;
  }

  const toRevision = (token: string, id: string) => post(token, `/liquidaciones/${id}/transition`, { status: 'Revision' }).expect(200);
  const approve = (token: string, id: string) => post(token, `/liquidaciones/${id}/transition`, { status: 'Aprobada' });
  const addLine = (token: string, id: string, type: string, amount: string, description = `${type} a mano`) =>
    post(token, `/liquidaciones/${id}/line-items`, { type, description, amount });
  const editLine = (token: string, id: string, lineId: string, body: object) =>
    http().patch(`/api/liquidaciones/${id}/line-items/${lineId}`).set(auth(token)).send(body);
  const removeLine = (token: string, id: string, lineId: string) =>
    http().delete(`/api/liquidaciones/${id}/line-items/${lineId}`).set(auth(token));
  const restore = (token: string, id: string) => post(token, `/liquidaciones/${id}/rent-lines/restore`);
  /** Confirma los importes con la huella que muestra el detalle; devuelve el detalle que responde. */
  async function confirmAmounts(token: string, id: string, reason = 'Diferencia pactada con el locador', collectDifference?: boolean) {
    const { fingerprint } = (await detail(token, id)).rentCheck;
    const body = { reason, fingerprint, ...(collectDifference === undefined ? {} : { collectDifference }) };
    return (await post(token, `/liquidaciones/${id}/rent-lines/confirm`, body).expect(200)).body;
  }
  const cents = (value: unknown) => Math.round(Number(value) * 100);
  const rentAmounts = (liq: any) => liq.lineItems.filter((l: any) => l.type === 'Alquiler').map((l: any) => l.amount);

  async function expectApproved(token: string, id: string, total: string) {
    const res = await approve(token, id).expect(200);
    expect(res.body.status).toBe('Aprobada');
    expect(cents(res.body.total)).toBe(cents(total));
  }

  async function expectBlocked(token: string, id: string, total: string) {
    const res = await approve(token, id).expect(409);
    expect(res.body.error).toBe(NOT_CONFORMING);
    const after = await detail(token, id);
    expect(after.status).toBe('Revision');
    expect(cents(after.total)).toBe(cents(total));
    return res.body;
  }

  /** Noviembre (sin ajuste en el mes) de un contrato de $100.000, en revisión. */
  async function november(tag: string, extra: Record<string, unknown> = {}) {
    const base = await agency(tag);
    const contract = await createContract(base.admin, extra);
    await generate(base.admin, 11, 2026);
    const nov = await liquidacionOf(base.admin, contract.id, '2026-11');
    await toRevision(base.admin, nov.id);
    return { ...base, contract, nov, rent: nov.lineItems.find((l: any) => l.type === 'Alquiler') };
  }

  /** Diciembre generado sin el IPC de octubre: queda con $100.000 hasta que se aplica el ajuste. */
  async function decemberBeforeAdjustment(tag: string) {
    const base = await agency(tag);
    await ipc(base.tenantId, '2026-09', '2.000000');
    const contract = await createContract(base.admin);
    await generate(base.admin, 12, 2026);
    const dec = await liquidacionOf(base.admin, contract.id, '2026-12');
    const applyDecember = async () => {
      await ipc(base.tenantId, '2026-10', '3.000000');
      await post(base.admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
    };
    return { ...base, contract, dec, applyDecember };
  }

  describe('qué cuenta como alquiler', () => {
    it('CP-1780 — un borrador sin tocar coincide con el contrato y se aprueba', async () => {
      const { admin, contract, nov } = await november('ac-plain');
      expect(nov.rentCheck).toMatchObject({ conforming: true, approvable: true, surplus: [], missing: [], currentTotal: '100000.00' });
      expect(nov.rentCheck.expected).toEqual([expect.objectContaining({ type: 'Alquiler', period: '2026-11', amount: '100000.00' })]);
      const listed = (await get(admin, `/liquidaciones?contractId=${contract.id}`).expect(200)).body.items[0];
      expect(listed.rentCheck).toMatchObject({ conforming: true });
      await expectApproved(admin, nov.id, '100000');
      expect((await detail(admin, nov.id)).rentCheck).toBeNull();
    });

    it('CP-1781 — un alquiler agregado a mano además del generado bloquea; restablecer lo quita y se aprueba', async () => {
      const { admin, tokens, contract, nov } = await november('ac-added');
      await addLine(admin, nov.id, 'Alquiler', '7000').expect(201);
      const shown = await detail(admin, nov.id);
      expect(shown.rentCheck).toMatchObject({ conforming: false, approvable: false, currentTotal: '107000.00', restoredTotal: '100000.00' });
      expect(shown.rentCheck.surplus).toEqual([expect.objectContaining({ type: 'Alquiler', amount: '7000.00', provenance: 'manual' })]);
      const listed = (await get(admin, `/liquidaciones?contractId=${contract.id}`).expect(200)).body.items[0];
      expect(listed.rentCheck).toMatchObject({ conforming: false, approvable: false });

      const blocked = await expectBlocked(admin, nov.id, '107000');
      expect(blocked).toMatchObject({ liquidacionId: nov.id, currentTotal: '107000.00', restoredTotal: '100000.00', missing: [] });
      await restore(tokens[UserRole.Lectura], nov.id).expect(403);
      const restored = await restore(admin, nov.id).expect(200);
      expect(restored.body).toMatchObject({ total: '100000', rentCheck: { conforming: true } });
      await restore(admin, nov.id).expect(409);
      await expectApproved(admin, nov.id, '100000');
    });

    it('CP-1781 — confirmar estos importes con un motivo deja el alquiler de más y aprueba ese total', async () => {
      const { tenantId, admin, tokens, nov } = await november('ac-confirm');
      await addLine(admin, nov.id, 'Alquiler', '7000').expect(201);
      const { fingerprint } = (await detail(admin, nov.id)).rentCheck;
      await post(admin, `/liquidaciones/${nov.id}/rent-lines/confirm`, { reason: '', fingerprint }).expect(400);
      await post(admin, `/liquidaciones/${nov.id}/rent-lines/confirm`, { reason: 'Pactado', fingerprint: 'a'.repeat(64) }).expect(409);
      await post(tokens[UserRole.Lectura], `/liquidaciones/${nov.id}/rent-lines/confirm`, { reason: 'Pactado', fingerprint }).expect(403);

      const confirmed = await confirmAmounts(admin, nov.id, 'Diferencia de octubre pactada con el locador');
      expect(confirmed.rentCheck).toMatchObject({
        conforming: false,
        approvable: true,
        confirmation: { valid: true, reason: 'Diferencia de octubre pactada con el locador', confirmedBy: { name: 'Ada Admin' } },
      });
      await expectApproved(admin, nov.id, '107000');
      const audit = await prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'Liquidacion', entityId: nov.id } });
      expect(audit.find((r) => (r.changes as any)?.operation === 'liquidacion.rent-lines.confirm')?.changes).toMatchObject({
        fingerprint,
        after: { rentConfirmationReason: 'Diferencia de octubre pactada con el locador' },
      });
    });

    it('CP-1782 — el importe del generado editado bloquea; editar solo su descripción no', async () => {
      const edited = await november('ac-edit-amount');
      await editLine(edited.admin, edited.nov.id, edited.rent.id, { amount: '99000.00' }).expect(200);
      await expectBlocked(edited.admin, edited.nov.id, '99000');

      const described = await november('ac-edit-desc');
      const res = await editLine(described.admin, described.nov.id, described.rent.id, { description: 'Alquiler de noviembre' }).expect(200);
      expect(res.body.lineItems[0]).toMatchObject({ sourceType: 'Manual', rentOrigin: 'Rent', description: 'Alquiler de noviembre' });
      expect(res.body.rentCheck).toMatchObject({ conforming: true });
      expect(res.body.rentCheck.actual[0]).toMatchObject({ provenance: 'edited' });
      await expectApproved(described.admin, described.nov.id, '100000');
    });

    it('CP-1782 — cambiarle el tipo a un renglón de alquiler, generado o cargado a mano, no lo saca de la comparación', async () => {
      const generated = await november('ac-type-gen');
      const res = await editLine(generated.admin, generated.nov.id, generated.rent.id, { type: 'Cargo' }).expect(200);
      expect(res.body.rentCheck.surplus).toEqual([expect.objectContaining({ type: 'Cargo', amount: '100000.00' })]);
      expect(res.body.rentCheck.missing).toEqual([expect.objectContaining({ type: 'Alquiler', amount: '100000.00' })]);
      await expectBlocked(generated.admin, generated.nov.id, '100000');

      const manual = await november('ac-type-man');
      const added = (await addLine(manual.admin, manual.nov.id, 'Alquiler', '7000', 'Diferencia').expect(201)).body;
      const line = added.lineItems.find((l: any) => l.description === 'Diferencia');
      await editLine(manual.admin, manual.nov.id, line.id, { type: 'Cargo' }).expect(200);
      await expectBlocked(manual.admin, manual.nov.id, '107000');
    });

    it('CP-1783 — quitar el alquiler generado bloquea por faltante; un cargo suelto no participa', async () => {
      const removed = await november('ac-remove');
      const res = await removeLine(removed.admin, removed.nov.id, removed.rent.id).expect(200);
      expect(res.body.rentCheck).toMatchObject({ conforming: false, actual: [], restoredTotal: '100000.00' });
      expect(res.body.rentCheck.missing).toEqual([expect.objectContaining({ amount: '100000.00' })]);
      await expectBlocked(removed.admin, removed.nov.id, '0');

      const loose = await november('ac-loose');
      const withCharge = (await addLine(loose.admin, loose.nov.id, 'Cargo', '5000', 'Reposición de llave').expect(201)).body;
      expect(withCharge.rentCheck).toMatchObject({ conforming: true });
      await expectApproved(loose.admin, loose.nov.id, '105000');
    });
  });

  describe('meses con más de un renglón de alquiler', () => {
    it('CP-1792 — un mes partido en dos tramos coincide sin tocar; un tramo editado bloquea y restablecer devuelve los dos', async () => {
      const { tenantId, admin } = await agency('ac-split');
      await ipc(tenantId, '2026-09', '2.000000');
      await ipc(tenantId, '2026-10', '3.000000');
      const contract = await createContract(admin, {
        startDate: '2026-09-15T00:00:00.000Z',
        liquidationRules: { midMonthAdjustmentMode: 'Prorrateado' },
      });
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      const tramos = rentAmounts(dec);
      expect(tramos).toHaveLength(2);
      expect(dec.rentCheck).toMatchObject({ conforming: true });
      await toRevision(admin, dec.id);

      // Solo la descripción de un tramo: sigue coincidiendo.
      const first = dec.lineItems[0];
      expect((await editLine(admin, dec.id, first.id, { description: 'Primer tramo' }).expect(200)).body.rentCheck.conforming).toBe(true);
      await editLine(admin, dec.id, dec.lineItems[1].id, { amount: '60000.00' }).expect(200);
      const blocked = await expectBlocked(admin, dec.id, String((cents(tramos[0]) + 6_000_000) / 100));
      expect(blocked.surplus.map((e: any) => e.amount)).toEqual(['60000.00']);

      const restored = (await restore(admin, dec.id).expect(200)).body;
      expect(rentAmounts(restored)).toEqual(tramos);
      await expectApproved(admin, dec.id, dec.total);
    });

    it('CP-1793 — el primer mes diferido coincide sin tocar; editado bloquea y restablecer devuelve los dos renglones', async () => {
      const { admin } = await agency('ac-deferred');
      const contract = await createContract(admin, {
        startDate: '2026-10-20T00:00:00.000Z',
        liquidationRules: { firstDueMode: 'VencimientoMesSiguiente' },
      });
      await generate(admin, 11, 2026);
      const nov = await liquidacionOf(admin, contract.id, '2026-11');
      expect(nov.lineItems.map((l: any) => [l.type, l.sourceType, l.rentOrigin])).toEqual([
        ['Alquiler', null, 'Rent'],
        ['Alquiler', 'DeferredFirstMonth', 'DeferredFirstMonth'],
      ]);
      expect(nov.rentCheck).toMatchObject({ conforming: true });
      expect(nov.rentCheck.expected.map((e: any) => e.period)).toEqual(['2026-11', '2026-10']);
      await toRevision(admin, nov.id);

      const deferred = nov.lineItems[1];
      await editLine(admin, nov.id, deferred.id, { amount: '40000.00' }).expect(200);
      const blocked = await expectBlocked(admin, nov.id, '140000');
      expect(blocked.missing).toEqual([expect.objectContaining({ period: '2026-10', amount: Number(deferred.amount).toFixed(2) })]);
      const restored = (await restore(admin, nov.id).expect(200)).body;
      expect(rentAmounts(restored)).toEqual(rentAmounts(nov));
      await expectApproved(admin, nov.id, nov.total);
    });

    it('CP-1794 — con dos bonificaciones, editar una bloquea y restablecer devuelve las dos', async () => {
      const { admin } = await agency('ac-discounts');
      const contract = await createContract(admin);
      await post(admin, `/contracts/${contract.id}/agreements`, {
        kind: 'Bonificacion',
        effectiveFrom: '2026-10-01T00:00:00.000Z',
        termsPatch: { discountPct: '10', discountAmount: '2000' },
      }).expect(201);
      await generate(admin, 11, 2026);
      const nov = await liquidacionOf(admin, contract.id, '2026-11');
      expect(nov.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', '100000'],
        ['Descuento', '10000'],
        ['Descuento', '2000'],
      ]);
      expect(nov.rentCheck).toMatchObject({ conforming: true });
      await toRevision(admin, nov.id);

      await editLine(admin, nov.id, nov.lineItems[2].id, { amount: '2500.00' }).expect(200);
      await expectBlocked(admin, nov.id, '87500');
      const restored = (await restore(admin, nov.id).expect(200)).body;
      expect(restored.lineItems.map((l: any) => [l.type, l.amount])).toEqual(nov.lineItems.map((l: any) => [l.type, l.amount]));
      await expectApproved(admin, nov.id, '88000');
    });
  });

  describe('la confirmación vale para el estado confirmado', () => {
    it('CP-1785 — agregar, editar o quitar un renglón de alquiler después de confirmar la deja sin efecto', async () => {
      const cases: [string, (ctx: any) => Promise<unknown>, string][] = [
        ['ac-conf-add', (c) => addLine(c.admin, c.nov.id, 'Alquiler', '1000').expect(201), '108000'],
        ['ac-conf-edit', (c) => editLine(c.admin, c.nov.id, c.extra.id, { amount: '7500.00' }).expect(200), '107500'],
        ['ac-conf-remove', (c) => removeLine(c.admin, c.nov.id, c.rent.id).expect(200), '7000'],
      ];
      for (const [tag, change, total] of cases) {
        const ctx: any = await november(tag);
        ctx.extra = (await addLine(ctx.admin, ctx.nov.id, 'Alquiler', '7000', 'Extra').expect(201)).body.lineItems.find(
          (l: any) => l.description === 'Extra',
        );
        await confirmAmounts(ctx.admin, ctx.nov.id);
        await change(ctx);
        const after = await detail(ctx.admin, ctx.nov.id);
        expect(after.rentCheck).toMatchObject({ approvable: false, confirmation: null });
        await expectBlocked(ctx.admin, ctx.nov.id, total);
      }
    });

    it('CP-1785 — un cargo suelto no la invalida', async () => {
      const ctx = await november('ac-conf-charge');
      await addLine(ctx.admin, ctx.nov.id, 'Alquiler', '7000').expect(201);
      await confirmAmounts(ctx.admin, ctx.nov.id);
      await addLine(ctx.admin, ctx.nov.id, 'Cargo', '5000').expect(201);
      await expectApproved(ctx.admin, ctx.nov.id, '112000');
    });

    it('CP-1789 — un ajuste que cambia el alquiler la invalida y regenera el alquiler', async () => {
      const { tenantId, admin, dec, applyDecember } = await decemberBeforeAdjustment('ac-conf-adj');
      await addLine(admin, dec.id, 'Alquiler', '7000').expect(201);
      await confirmAmounts(admin, dec.id);
      await applyDecember();
      const after = await detail(admin, dec.id);
      expect(rentAmounts(after)).toEqual(['105060', '7000']);
      expect(after.rentCheck).toMatchObject({ approvable: false, confirmation: null });
      await toRevision(admin, dec.id);
      await expectBlocked(admin, dec.id, '112060');
      const audit = await prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'Liquidacion', entityId: dec.id } });
      expect(audit.some((r) => (r.changes as any)?.operation === 'liquidacion.rent-lines.confirmation-invalidated')).toBe(true);
    });

    it('CP-1789 — un ajuste que no cambia el alquiler del período no toca el borrador ni la invalida', async () => {
      const { tenantId, admin } = await agency('ac-conf-mid');
      await ipc(tenantId, '2026-09', '2.000000');
      // Desde el 15: el ajuste cae el 15/12 y, con la convención de fábrica, rige desde enero.
      const contract = await createContract(admin, { startDate: '2026-09-15T00:00:00.000Z' });
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      await addLine(admin, dec.id, 'Alquiler', '7000').expect(201);
      await confirmAmounts(admin, dec.id);
      await ipc(tenantId, '2026-10', '3.000000');
      await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      const after = await detail(admin, dec.id);
      expect(rentAmounts(after)).toEqual(['100000', '7000']);
      expect(after.rentCheck).toMatchObject({ approvable: true, confirmation: { valid: true } });
      const audit = await prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'Liquidacion', entityId: dec.id } });
      expect(audit.some((r) => (r.changes as any)?.operation === 'refresh-after-adjustment')).toBe(false);
      await toRevision(admin, dec.id);
      await expectApproved(admin, dec.id, '107000');
    });
  });

  describe('recálculo tras los ajustes', () => {
    it('CP-1797 — dos ajustes seguidos rehacen el alquiler del borrador cada vez y queda coincidiendo', async () => {
      const { tenantId, admin } = await agency('ac-two');
      await ipc(tenantId, '2026-09', '2.000000');
      const contract = await createContract(admin);
      await generate(admin, 3, 2027);
      const mar = await liquidacionOf(admin, contract.id, '2027-03');
      expect(mar.total).toBe('100000');
      await ipc(tenantId, '2026-10', '3.000000');
      await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      expect(rentAmounts(await detail(admin, mar.id))).toEqual(['105060']);
      for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(tenantId, month, '1.000000');
      const res = await post(admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [contract.id] }).expect(201);
      const newRent = String(res.body.results[0].newRent);
      const after = await detail(admin, mar.id);
      expect(rentAmounts(after).map(Number)).toEqual([Number(newRent)]);
      expect(after.rentCheck).toMatchObject({ conforming: true });
      await toRevision(admin, mar.id);
      await expectApproved(admin, mar.id, newRent);
    });

    it('CP-1795 — dos recálculos a la vez dejan un solo alquiler generado', async () => {
      const { tenantId, admin, contract, dec, applyDecember } = await decemberBeforeAdjustment('ac-race-refresh');
      await applyDecember();
      const adjustment = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: contract.id, appliedAt: { not: null } } });
      // El borrador vuelve a como estaba antes del recálculo, sin la huella de lo que corresponde.
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: dec.id, rentOrigin: 'Rent' }, data: { amount: '100000' } });
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { expectedRentHash: null } });
      const event = { tenantId, contractId: contract.id, adjustmentId: adjustment.id, adjustmentDate: adjustment.adjustmentDate };
      const run = () =>
        app.get(ClsService).run(async () => {
          app.get(TenantContextService).setTenantId(tenantId);
          return app.get(LiquidacionesService).refreshDraftsAfterAdjustment(event);
        });
      const results = await Promise.all([run(), run()]);
      expect(results.sort()).toEqual([0, 1]);
      const after = await detail(admin, dec.id);
      expect(rentAmounts(after)).toEqual(['105060']);
      expect(after.rentCheck).toMatchObject({ conforming: true });
    });

    describe('el mantenimiento de los borradores salteados por la versión anterior', () => {
      /** Deja el borrador como lo dejaba la versión anterior: el alquiler viejo, sin la huella y con el aviso de salteado. */
      async function asSkipped(tenantId: string, liq: any, adjustments: { id: string; adjustmentDate: Date }[]) {
        const rent = liq.lineItems.find((l: any) => l.rentOrigin === 'Rent');
        await rawPrisma().liquidacionLineItem.update({ where: { id: rent.id }, data: { amount: '100000', rentOrigin: null } });
        await rawPrisma().liquidacion.update({ where: { id: liq.id }, data: { expectedRentHash: null } });
        for (const a of adjustments) {
          await rawPrisma().auditLog.create({
            data: {
              tenantId,
              action: 'UPDATE',
              entity: 'Liquidacion',
              entityId: liq.id,
              changes: {
                operation: 'refresh-after-adjustment-skipped',
                reason: 'manual-rent-line',
                adjustmentId: a.id,
                adjustmentDate: a.adjustmentDate.toISOString().slice(0, 10),
              },
            },
          });
        }
      }

      it('CP-1791 — rehace el alquiler de un borrador salteado por un ajuste, una sola vez, y solo lo corre Admin', async () => {
        const { tenantId, admin, tokens, contract, dec, applyDecember } = await decemberBeforeAdjustment('ac-maint-one');
        await addLine(admin, dec.id, 'Alquiler', '7000').expect(201);
        await applyDecember();
        const adjustments = await rawPrisma().contractAdjustment.findMany({ where: { contractId: contract.id, appliedAt: { not: null } } });
        await asSkipped(tenantId, await detail(admin, dec.id), adjustments);
        expect(rentAmounts(await detail(admin, dec.id))).toEqual(['100000', '7000']);

        await post(tokens[UserRole.Gerente], '/liquidaciones/maintenance/recalculate-drafts').expect(403);
        const first = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200)).body;
        expect(first).toMatchObject({ candidates: 1, refreshed: 1 });
        const after = await detail(admin, dec.id);
        expect(rentAmounts(after)).toEqual(['105060', '7000']);
        expect(after.rentCheck).toMatchObject({ conforming: false, restoredTotal: '105060.00' });
        const second = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200)).body;
        expect(second).toMatchObject({ candidates: 1, refreshed: 0, unchanged: 1 });
        await toRevision(admin, dec.id);
        await expectBlocked(admin, dec.id, '112060');
        await restore(admin, dec.id).expect(200);
        await expectApproved(admin, dec.id, '105060');
      });

      it('CP-1791 — rehace el de un borrador salteado por dos ajustes, aunque el último no cambie el alquiler', async () => {
        const { tenantId, admin } = await agency('ac-maint-two');
        await ipc(tenantId, '2026-09', '2.000000');
        const contract = await createContract(admin);
        await generate(admin, 3, 2027);
        const mar = await liquidacionOf(admin, contract.id, '2027-03');
        await addLine(admin, mar.id, 'Alquiler', '7000').expect(201);
        await ipc(tenantId, '2026-10', '3.000000');
        await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
        // El ajuste de marzo, con el IPC en cero, deja el alquiler en 105.060.
        for (const month of ['2026-11', '2026-12', '2027-01']) await ipc(tenantId, month, '0.000000');
        await post(admin, '/adjustments/apply-batch', { period: '2027-03', contractIds: [contract.id] }).expect(201);
        const adjustments = await rawPrisma().contractAdjustment.findMany({
          where: { contractId: contract.id, appliedAt: { not: null } },
          orderBy: { adjustmentDate: 'asc' },
        });
        expect(adjustments).toHaveLength(2);
        await asSkipped(tenantId, await detail(admin, mar.id), adjustments);

        const run = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200)).body;
        expect(run).toMatchObject({ refreshed: 1 });
        expect(rentAmounts(await detail(admin, mar.id))).toEqual(['105060', '7000']);
      });
    });
  });

  describe('nada entra en una liquidación que ya no es editable', () => {
    it('CP-1795 — un alta simultánea a la aprobación no deja una aprobada con un renglón de más', async () => {
      for (let i = 0; i < 3; i++) {
        const { admin, nov } = await november(`ac-race-add-${i}`);
        const [added, approved] = await Promise.all([addLine(admin, nov.id, 'Alquiler', '7000'), approve(admin, nov.id)]);
        const after = await detail(admin, nov.id);
        if (approved.status === 200) {
          expect(added.status).toBe(400);
          expect(after).toMatchObject({ status: 'Aprobada', total: '100000' });
        } else {
          expect(approved.status).toBe(409);
          expect(added.status).toBe(201);
          expect(after).toMatchObject({ status: 'Revision', total: '107000' });
        }
        expect(after.lineItems).toHaveLength(after.status === 'Aprobada' ? 1 : 2);
      }
    });

    it('CP-1796 — una aprobada no admite cambios en sus renglones y al enviarla se comprueba que son los aprobados', async () => {
      const { admin, nov, rent } = await november('ac-sent');
      await expectApproved(admin, nov.id, '100000');
      expect((await addLine(admin, nov.id, 'Alquiler', '7000').expect(400)).body.error).toBe('NOT_EDITABLE');
      expect((await editLine(admin, nov.id, rent.id, { amount: '1.00' }).expect(400)).body.error).toBe('NOT_EDITABLE');
      expect((await removeLine(admin, nov.id, rent.id).expect(400)).body.error).toBe('NOT_EDITABLE');
      await restore(admin, nov.id).expect(400);

      // Un renglón que entrara por fuera de la API no se envía.
      const intruder = await rawPrisma().liquidacionLineItem.create({
        data: { tenantId: nov.tenantId, liquidacionId: nov.id, type: 'Alquiler', description: 'x', amount: '1', commissionable: true, beneficiary: 'Locador' },
      });
      const blocked = await post(admin, `/liquidaciones/${nov.id}/transition`, { status: 'Enviada' }).expect(409);
      expect(blocked.body).toMatchObject({ error: 'LINES_CHANGED_AFTER_APPROVAL', liquidacionId: nov.id });
      await rawPrisma().liquidacionLineItem.delete({ where: { id: intruder.id } });
      const sent = await post(admin, `/liquidaciones/${nov.id}/transition`, { status: 'Enviada' }).expect(200);
      expect(sent.body).toMatchObject({ status: 'Enviada', total: '100000' });
    });

    it('CP-1787 — la aprobación en lote aprueba las que coinciden e informa cada una que no, con su motivo', async () => {
      const { admin } = await agency('ac-bulk');
      const first = await createContract(admin);
      const second = await createContract(admin);
      await generate(admin, 11, 2026);
      const ok = await liquidacionOf(admin, first.id, '2026-11');
      const dup = await liquidacionOf(admin, second.id, '2026-11');
      await addLine(admin, dup.id, 'Alquiler', '7000').expect(201);
      await toRevision(admin, ok.id);
      await toRevision(admin, dup.id);

      const res = await post(admin, '/liquidaciones/bulk-approve', { ids: [ok.id, dup.id] }).expect(201);
      expect(res.body).toEqual({
        processed: 1,
        failed: 1,
        total: 2,
        failures: [{ id: dup.id, error: NOT_CONFORMING, message: expect.stringContaining('restablecé lo calculado') }],
      });
      expect((await detail(admin, ok.id)).status).toBe('Aprobada');
      expect((await detail(admin, dup.id)).status).toBe('Revision');
    });
  });

  describe('los bordes de la regla', () => {
    it('CP-1781 — un Ajuste cargado a mano cuenta como alquiler: con el ajuste aplicado no se aprueba 120.000', async () => {
      const { tenantId, admin } = await agency('ac-e1');
      await ipc(tenantId, '2026-09', '10.000000');
      const contract = await createContract(admin);
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      expect(dec.warnings.map((w: any) => w.code)).toEqual(['ADJUSTMENT_PENDING']);
      await addLine(admin, dec.id, 'Ajuste', '10000', 'Ajuste IPC dic').expect(201);
      expect((await detail(admin, dec.id)).total).toBe('110000');
      await ipc(tenantId, '2026-10', '0.000000');
      await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      const after = await detail(admin, dec.id);
      expect(after.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', '110000'],
        ['Ajuste', '10000'],
      ]);
      await toRevision(admin, dec.id);
      await expectBlocked(admin, dec.id, '120000');
      expect(after.rentCheck.surplus).toEqual([expect.objectContaining({ type: 'Ajuste', amount: '10000.00', provenance: 'manual' })]);
    });

    it('CP-1781 — un ajuste retroactivo cargado a mano también cuenta como alquiler', async () => {
      const { admin, nov } = await november('ac-e1-retro');
      await addLine(admin, nov.id, 'AjusteRetroactivo', '3000').expect(201);
      await expectBlocked(admin, nov.id, '103000');
    });

    it('CP-1789 — corregido un provisorio, restablecer cobra el definitivo y el mes siguiente no trae diferencia', async () => {
      const { tenantId, admin } = await agency('ac-e2');
      await ipc(tenantId, '2026-09', '2.000000');
      await ipc(tenantId, '2026-10', '2.500000', true);
      const contract = await createContract(admin);
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      expect(dec).toMatchObject({ total: '104550', isProvisional: true });
      await prisma.baseClient.indexData.updateMany({
        where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
        data: { value: '3.000000', isEstimate: false, estimateSource: null },
      });
      const run = await asTenant(tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(tenantId));
      expect(run.corrected).toHaveLength(1);
      await restore(admin, dec.id).expect(200);
      await toRevision(admin, dec.id);
      await expectApproved(admin, dec.id, '105060');
      expect((await detail(admin, dec.id)).isProvisional).toBe(false);

      await generate(admin, 1, 2027);
      const jan = await liquidacionOf(admin, contract.id, '2027-01');
      expect(jan.lineItems.map((l: any) => [l.type, l.amount])).toEqual([['Alquiler', '105060']]);
      expect(jan.total).toBe('105060');
    });

    it('CP-1789 — corregido un provisorio, confirmar con la casilla deja el provisorio y la diferencia se cobra el mes siguiente', async () => {
      const { tenantId, admin } = await agency('ac-e2-conf');
      await ipc(tenantId, '2026-09', '2.000000');
      await ipc(tenantId, '2026-10', '2.500000', true);
      const contract = await createContract(admin);
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      await prisma.baseClient.indexData.updateMany({
        where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
        data: { value: '3.000000', isEstimate: false, estimateSource: null },
      });
      await asTenant(tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(tenantId));
      const shown = await detail(admin, dec.id);
      expect(shown.rentCheck).toMatchObject({ conforming: false, provisionalCorrection: true });
      await confirmAmounts(admin, dec.id, 'Se cobra la diferencia con enero', true);
      await toRevision(admin, dec.id);
      await expectApproved(admin, dec.id, '104550');

      await generate(admin, 1, 2027);
      const jan = await liquidacionOf(admin, contract.id, '2027-01');
      expect(jan.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', '105060'],
        ['AjusteRetroactivo', '510'],
      ]);
    });

    it('CP-1795 — una aprobación entre el recálculo y el cobro del ajuste tardío no deja un cargo de diferencia', async () => {
      const { tenantId, admin, contract, dec, applyDecember } = await decemberBeforeAdjustment('ac-e3');
      await applyDecember();
      await toRevision(admin, dec.id);
      await expectApproved(admin, dec.id, '105060');
      const adjustment = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: contract.id, appliedAt: { not: null } } });
      // El cobro del ajuste tardío llega después de la aprobación.
      const charged = await asTenant(tenantId, () =>
        app.get(LiquidacionesService).chargeLateAdjustment({
          tenantId,
          contractId: contract.id,
          adjustmentId: adjustment.id,
          adjustmentDate: adjustment.adjustmentDate,
        }),
      );
      expect(charged).toBe(0);
      expect((await get(admin, `/charges?contractId=${contract.id}`).expect(200)).body.items).toEqual([]);
    });

    it('CP-1791 — el mantenimiento no cambia un borrador que coincide aunque su alquiler esté editado a mano', async () => {
      const { tenantId, admin } = await agency('ac-b1');
      const contract = await createContract(admin);
      await post(admin, `/contracts/${contract.id}/agreements`, {
        kind: 'Bonificacion',
        effectiveFrom: '2026-10-01T00:00:00.000Z',
        termsPatch: { discountPct: '10' },
      }).expect(201);
      await generate(admin, 11, 2026);
      const nov = await liquidacionOf(admin, contract.id, '2026-11');
      // Como lo dejaba la versión en producción: la descripción editada marca el alquiler como cargado a mano.
      const rent = nov.lineItems.find((l: any) => l.type === 'Alquiler');
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: nov.id }, data: { rentOrigin: null } });
      await rawPrisma().liquidacionLineItem.update({ where: { id: rent.id }, data: { sourceType: 'Manual', description: 'Alquiler de noviembre' } });
      await rawPrisma().liquidacion.update({ where: { id: nov.id }, data: { expectedRentHash: null } });
      expect((await detail(admin, nov.id)).rentCheck).toMatchObject({ conforming: true });

      await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200);
      const after = await detail(admin, nov.id);
      expect(after.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', '100000'],
        ['Descuento', '10000'],
      ]);
      expect(after).toMatchObject({ total: '90000', rentCheck: { conforming: true } });
      void tenantId;
    });

    it('CP-1791 — el mantenimiento no duplica el alquiler de un borrador salteado que ya se corrigió a mano', async () => {
      const { tenantId, admin, contract, dec, applyDecember } = await decemberBeforeAdjustment('ac-b1-skip');
      await applyDecember();
      const adjustment = await rawPrisma().contractAdjustment.findFirstOrThrow({ where: { contractId: contract.id, appliedAt: { not: null } } });
      const rent = (await detail(admin, dec.id)).lineItems[0];
      await rawPrisma().liquidacionLineItem.update({ where: { id: rent.id }, data: { sourceType: 'Manual', rentOrigin: null } });
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { expectedRentHash: null } });
      await rawPrisma().auditLog.create({
        data: {
          tenantId,
          action: 'UPDATE',
          entity: 'Liquidacion',
          entityId: dec.id,
          changes: { operation: 'refresh-after-adjustment-skipped', adjustmentId: adjustment.id, adjustmentDate: '2026-12-01' },
        },
      });
      await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200);
      expect(rentAmounts(await detail(admin, dec.id))).toEqual(['105060']);
    });

    it('CP-1791 — el mantenimiento prueba por defecto: lista lo que cambiaría y las emitidas que no coinciden, sin tocar nada', async () => {
      const { admin, contract, dec, applyDecember } = await decemberBeforeAdjustment('ac-dry');
      await addLine(admin, dec.id, 'Alquiler', '7000').expect(201);
      await applyDecember();
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: dec.id, rentOrigin: 'Rent' }, data: { amount: '100000' } });
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { expectedRentHash: null, total: '107000', subtotal: '107000' } });
      // Una emitida antes del despliegue con el alquiler viejo.
      await generate(admin, 11, 2026);
      const nov = await liquidacionOf(admin, contract.id, '2026-11');
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: nov.id }, data: { amount: '95000' } });
      await rawPrisma().liquidacion.update({ where: { id: nov.id }, data: { status: 'Enviada', receiptSeq: 1, total: '95000', subtotal: '95000' } });

      const dry = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts').expect(200)).body;
      expect(dry).toMatchObject({ dryRun: true, refreshed: 1 });
      expect(dry.changes).toEqual([expect.objectContaining({ id: dec.id, totalBefore: '107000.00', totalAfter: '112060.00' })]);
      expect(dry.emittedNotConforming).toEqual([expect.objectContaining({ id: nov.id, status: 'Enviada', currentTotal: '95000.00' })]);
      expect(rentAmounts(await detail(admin, dec.id))).toEqual(['100000', '7000']);

      const applied = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts', { dryRun: false }).expect(200)).body;
      expect(applied).toMatchObject({ dryRun: false, refreshed: 1 });
      expect(rentAmounts(await detail(admin, dec.id))).toEqual(['105060', '7000']);
      expect((await detail(admin, nov.id)).total).toBe('95000');
    });

    it('CP-1796 — una aprobada antes de la huella pasa por la comprobación del alquiler al enviarse', async () => {
      const { admin, tokens, nov } = await november('ac-legacy-sent');
      await expectApproved(admin, nov.id, '100000');
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: nov.id }, data: { amount: '95000' } });
      await rawPrisma().liquidacion.update({ where: { id: nov.id }, data: { approvedLinesHash: null, total: '95000', subtotal: '95000' } });
      const blocked = await post(admin, `/liquidaciones/${nov.id}/transition`, { status: 'Enviada' }).expect(409);
      expect(blocked.body.error).toBe(NOT_CONFORMING);
      expect((await detail(admin, nov.id)).rentCheck).toMatchObject({ conforming: false });
      await confirmAmounts(admin, nov.id, 'Rebaja acordada antes del despliegue');
      await post(tokens[UserRole.Gerente], `/liquidaciones/${nov.id}/transition`, { status: 'Enviada' }).expect(200);
    });

    it('CP-1785 — confirmar una diferencia es de Admin o Gerente; Liquidaciones puede restablecer', async () => {
      const { tenantId, admin, nov } = await november('ac-roles');
      await createUserDirect(prisma, tenantId, { email: 'liq@ac-roles.test', password: PASSWORD, role: UserRole.Liquidaciones });
      const liq = (await loginUser(app, 'liq@ac-roles.test', PASSWORD)).accessToken;
      await addLine(liq, nov.id, 'Alquiler', '7000').expect(201);
      const { fingerprint } = (await detail(liq, nov.id)).rentCheck;
      await post(liq, `/liquidaciones/${nov.id}/rent-lines/confirm`, { reason: 'Pactado', fingerprint }).expect(403);
      const confirmed = await confirmAmounts(admin, nov.id, 'Pactado con el locador');
      void confirmed;
      const audit = await prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'Liquidacion', entityId: nov.id } });
      const entry = audit.find((r) => (r.changes as any)?.operation === 'liquidacion.rent-lines.confirm')!.changes as any;
      expect(entry.expected.map((e: any) => e.amount)).toEqual(['100000.00']);
      expect(entry.actual.map((e: any) => e.amount)).toEqual(['100000.00', '7000.00']);
      await restore(liq, nov.id).expect(200);
    });

    it('CP-1790 — si el contrato cambió de moneda, el borrador no se aprueba ni se restablece y se pide volver a generarlo', async () => {
      const { admin, contract, nov } = await november('ac-b2');
      // Un contrato en curso ya no cambia de moneda por la API (solo en borrador): se simula un contrato
      // que la cambió antes (o por la base), que es lo que este borde cubre.
      await http().patch(`/api/contracts/${contract.id}`).set(auth(admin)).send({ rentCurrency: 'USD' }).expect(409);
      await rawPrisma().contract.update({ where: { id: contract.id }, data: { rentCurrency: 'USD' } });
      expect((await detail(admin, nov.id)).rentCheck).toMatchObject({ approvable: false, currencyMismatch: true });
      const blocked = await approve(admin, nov.id).expect(409);
      expect(blocked.body).toMatchObject({ error: 'CONTRACT_CURRENCY_CHANGED', contractCurrency: 'USD', liquidacionCurrency: 'ARS' });
      expect((await restore(admin, nov.id).expect(409)).body.error).toBe('CONTRACT_CURRENCY_CHANGED');
    });

    it('CP-1798 — si un contrato hace fallar el cálculo, el listado responde y esa fila queda sin poder comprobarse', async () => {
      const { admin, nov } = await november('ac-b3');
      const service = app.get(LiquidacionesService) as any;
      const original = service.rentInput;
      const spy = jest.spyOn(service, 'rentInput').mockImplementation(async function (this: unknown, ...args: any[]) {
        if (args[0]?.id === nov.contractId) throw new Error('regla rota');
        return original.apply(service, args);
      });
      try {
        const listed = (await get(admin, `/liquidaciones?contractId=${nov.contractId}`).expect(200)).body.items[0];
        expect(listed.rentCheck).toMatchObject({ checkFailed: true, approvable: false });
        expect((await approve(admin, nov.id).expect(409)).body.error).toBe('RENT_CHECK_FAILED');
      } finally {
        spy.mockRestore();
      }
    });
  });

  /**
   * La corrección de un ajuste provisorio (104.550) por el oficial (105.060): lo que se cobra en
   * total por un mes es su alquiler emitido más las diferencias que se cobraron por ese mes en
   * liquidaciones posteriores, y tiene que ser el definitivo.
   */
  describe('la corrección de un provisorio, mes por mes', () => {
    const P = 104550;
    const D = 105060;
    const send = async (token: string, id: string) => {
      const current = await detail(token, id);
      if (current.status === 'Borrador') await toRevision(token, id);
      await approve(token, id).expect(200);
      await post(token, `/liquidaciones/${id}/transition`, { status: 'Enviada' }).expect(200);
    };

    async function provisionalWorld(tag: string, extraMonths: [number, number][] = [], discountPct?: string) {
      const base = await agency(tag);
      await ipc(base.tenantId, '2026-09', '2.000000');
      await ipc(base.tenantId, '2026-10', '2.500000', true);
      const contract = await createContract(base.admin);
      if (discountPct) {
        await post(base.admin, `/contracts/${contract.id}/agreements`, {
          kind: 'Bonificacion',
          effectiveFrom: '2026-10-01T00:00:00.000Z',
          termsPatch: { discountPct },
        }).expect(201);
      }
      await generate(base.admin, 12, 2026);
      for (const [m, y] of extraMonths) await generate(base.admin, m, y);
      const all = async () =>
        (await get(base.admin, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[];
      const of = async (period: string) => (await all()).find((l) => String(l.period).startsWith(period));
      const steps: Record<string, () => Promise<unknown>> = {
        T: async () => {
          await prisma.baseClient.indexData.updateMany({
            where: { tenantId: base.tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
            data: { value: '3.000000', isEstimate: false, estimateSource: null },
          });
          await asTenant(base.tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(base.tenantId));
        },
        G1: () => generate(base.admin, 1, 2027),
        G2: () => generate(base.admin, 2, 2027),
        E: async () => send(base.admin, (await of('2026-12')).id),
        Eb: async () => {
          const dec = await of('2026-12');
          if (dec.status === 'Borrador') await toRevision(base.admin, dec.id);
          await approve(base.admin, dec.id).expect(409);
        },
        R: async () => restore(base.admin, (await of('2026-12')).id).expect(200),
        // Confirmar sin la casilla: el importe confirmado es la decisión del mes. Con ella (Cb), la
        // diferencia con el definitivo se cobra después.
        C: async () => confirmAmounts(base.admin, (await of('2026-12')).id, 'Sale con el provisorio'),
        Cb: async () => confirmAmounts(base.admin, (await of('2026-12')).id, 'Sale con el provisorio', true),
        Edit: async () => {
          const dec = await detail(base.admin, (await of('2026-12')).id);
          const rent = dec.lineItems.find((l: any) => l.type === 'Alquiler');
          await editLine(base.admin, dec.id, rent.id, { amount: String(D) }).expect(200);
        },
        Edit104800: async () => {
          const dec = await detail(base.admin, (await of('2026-12')).id);
          const rent = dec.lineItems.find((l: any) => l.type === 'Alquiler');
          await editLine(base.admin, dec.id, rent.id, { amount: '104800' }).expect(200);
        },
        Del: async () => http().delete(`/api/liquidaciones/${(await of('2026-12')).id}`).set(auth(base.admin)).expect(200),
        Rg: () => generate(base.admin, 12, 2026),
        X: async () => http().delete(`/api/liquidaciones/${(await of('2026-12')).id}`).set(auth(base.admin)).expect(200),
      };
      /**
       * Lo cobrado por un mes: su alquiler emitido y vigente, neto de sus bonificaciones, más las
       * correcciones cobradas por él después.
       */
      const totalFor = async (period: string) => {
        const items = await all();
        const own = items.find((l) => String(l.period).startsWith(period));
        const emitted = own && !['Borrador', 'Revision', 'Anulada'].includes(own.status);
        const ownDiscount = (l: any) => l.type === 'Descuento' && !l.forPeriod && l.sourceType !== 'ContractAdjustment';
        const rent = emitted
          ? own.lineItems
              .filter((l: any) => l.type === 'Alquiler' || ownDiscount(l))
              .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0)
          : 0;
        const later = items.filter((l) => String(l.period) > String(own?.period ?? `${period}-01`) && l.status !== 'Anulada');
        const corrections = later
          .flatMap((l) => l.lineItems)
          .filter((l: any) => l.sourceType === 'ContractAdjustment' || (l.sourceType === 'PendingCharge' && l.type !== 'Cargo'))
          // Cada diferencia dice de qué mes es.
          .filter((l: any) => !l.forPeriod || String(l.forPeriod).startsWith(period))
          .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
        return Math.round((rent + corrections) * 100) / 100;
      };
      return { ...base, contract, steps, totalFor, of };
    }

    const branches: [string, string[], number][] = [
      ['emitido con el provisorio, corrección, enero', ['E', 'T', 'G1'], D],
      ['corrección, restablecer, emitir, enero', ['T', 'R', 'E', 'G1'], D],
      ['corrección, confirmar, emitir, enero', ['T', 'C', 'E', 'G1'], P],
      ['corrección, confirmar con la casilla, emitir, enero', ['T', 'Cb', 'E', 'G1'], D],
      ['corrección, enero, restablecer, emitir', ['T', 'G1', 'R', 'E'], D],
      ['corrección, enero, confirmar, emitir, febrero', ['T', 'G1', 'C', 'E', 'G2'], P],
      ['corrección, enero, confirmar con la casilla, emitir, febrero', ['T', 'G1', 'Cb', 'E', 'G2'], D],
      ['corrección, confirmar con la casilla, enero, emitir, febrero', ['T', 'Cb', 'G1', 'E', 'G2'], D],
      ['corrección, enero, borrar y volver a generar diciembre, emitir', ['T', 'G1', 'Del', 'Rg', 'E'], D],
      ['corrección, borrar, enero, volver a generar diciembre, emitir', ['T', 'Del', 'G1', 'Rg', 'E'], D],
      ['corrección, borrar, enero (diciembre nunca se vuelve a generar)', ['T', 'Del', 'G1'], 0],
      ['corrección, editar el alquiler al definitivo, emitir, enero', ['T', 'Edit', 'E', 'G1'], D],
      ['emitido, anulado, corrección, enero', ['E', 'X', 'T', 'G1'], 0],
      ['corrección, emitir bloqueado, enero, editar al definitivo, emitir, febrero', ['T', 'Eb', 'G1', 'Edit', 'E', 'G2'], D],
      ['corrección, editar a un importe propio y confirmarlo, emitir, enero', ['T', 'Edit104800', 'C', 'E', 'G1'], 104800],
      // Con la casilla queda pendiente solo la diferencia del provisorio (510): el importe propio se respeta.
      ['corrección, editar a un importe propio y confirmarlo con la casilla, emitir, enero', ['T', 'Edit104800', 'Cb', 'E', 'G1'], 104800 + D - P],
    ];

    it.each(branches)('CP-2400 — %s', async (_name, sequence, total) => {
      const world = await provisionalWorld(`ac-n-${sequence.join('').toLowerCase()}`);
      expect((await world.of('2026-12')).total).toBe(String(P));
      for (const step of sequence) await world.steps[step]();
      expect(await world.totalFor('2026-12')).toBe(total);
    });

    it('CP-2400 — diciembre y enero con el provisorio, corrección, febrero: cada mes se cobra el definitivo', async () => {
      const world = await provisionalWorld('ac-n-two-months', [[1, 2027]]);
      await world.steps.E();
      await send(world.admin, (await world.of('2027-01')).id);
      await world.steps.T();
      await world.steps.G2();
      expect(await world.totalFor('2026-12')).toBe(D);
      expect(await world.totalFor('2027-01')).toBe(D);
    });

    // Con una bonificación del 10 %: el provisorio da 104.550 − 10.455 = 94.095 y el definitivo
    // 105.060 − 10.506 = 94.554. El cargo del ajuste tardío es neto de la bonificación (459), y la
    // diferencia del mes se mide también neta: no se cobra además la parte bonificada (51).
    const NET = 94554;
    it.each([
      ['emitido con el provisorio, corrección, enero', ['E', 'T', 'G1']],
      ['corrección, confirmar con la casilla, emitir, enero', ['T', 'Cb', 'E', 'G1']],
      ['corrección, restablecer, emitir, enero', ['T', 'R', 'E', 'G1']],
      ['corrección, enero, confirmar con la casilla, emitir, febrero', ['T', 'G1', 'Cb', 'E', 'G2']],
    ])('CP-2408 — con una bonificación porcentual: %s', async (_name, sequence) => {
      const world = await provisionalWorld(`ac-pct-${sequence.join('').toLowerCase()}`, [], '10');
      const dec = await world.of('2026-12');
      expect(dec.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', String(P)],
        ['Descuento', '10455'],
      ]);
      for (const step of sequence) await world.steps[step]();
      expect(await world.totalFor('2026-12')).toBe(NET);
      // Una generación más no agrega nada para diciembre.
      await generate(world.admin, 3, 2027);
      expect(await world.totalFor('2026-12')).toBe(NET);
    });

    it('CP-2410 — anular un cobro no cambia lo emitido ni la diferencia; después no se aprueba un alquiler que no coincide, y anular la que trae la diferencia la deja pendiente', async () => {
      const world = await provisionalWorld('ac-void');
      await world.steps.E();
      const dec = await world.of('2026-12');
      const pay = await post(world.admin, `/liquidaciones/${dec.id}/payments`, {
        method: 'Efectivo',
        paidAt: '2026-12-05',
        amount: String(dec.total),
      }).expect(200);
      expect((await detail(world.admin, dec.id)).status).toBe('Pagada');
      await world.steps.T();
      const december = async () => {
        const report = (await get(world.admin, `/contracts/${world.contract.id}/adjustments?pendingTrueUp=true&upTo=2026-12`).expect(200)).body;
        return report.flatMap((r: any) => r.months).find((m: any) => m.period === '2026-12');
      };
      const before = await december();
      expect(before).toMatchObject({ status: 'pending', delta: '510.00', base: String(P) + '.00' });
      await post(world.admin, `/liquidaciones/${dec.id}/payments/${pay.body.registeredPayment.id}/void`, {
        reason: 'cheque rechazado',
      }).expect(200);
      // Vuelve a Enviada (o a Vencida, según la fecha en que corra la prueba); lo emitido y la diferencia no cambian.
      expect(['Enviada', 'Vencida']).toContain((await detail(world.admin, dec.id)).status);
      expect(await december()).toEqual(before);
      // Enero trae la diferencia de diciembre; con su alquiler cambiado no se aprueba, restablecido sí.
      await world.steps.G1();
      const jan = await world.of('2027-01');
      const janRent = jan.lineItems.find((l: any) => l.type === 'Alquiler');
      await editLine(world.admin, jan.id, janRent.id, { amount: '90000' }).expect(200);
      await toRevision(world.admin, jan.id);
      await expectBlocked(world.admin, jan.id, (await detail(world.admin, jan.id)).total);
      expect((await detail(world.admin, jan.id)).receiptNumber).toBeNull();
      await restore(world.admin, jan.id).expect(200);
      await send(world.admin, jan.id);
      expect(await world.totalFor('2026-12')).toBe(D);

      // Anular la liquidación que traía la diferencia la deja pendiente otra vez, y la cobra la siguiente.
      await http().delete(`/api/liquidaciones/${jan.id}`).set(auth(world.admin)).expect(200);
      expect(await december()).toMatchObject({ status: 'pending', delta: '510.00' });
      await world.steps.G2();
      expect(await world.totalFor('2026-12')).toBe(D);
    });

    it('CP-2401 — un provisorio aplicado tarde sobre un mes emitido sigue el mismo cálculo al corregirse', async () => {
      const { tenantId, admin } = await agency('ac-n6');
      await ipc(tenantId, '2026-09', '2.000000');
      const contract = await createContract(admin);
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      // Diciembre salió con 100.000 antes de que hubiera índice.
      // Vence dentro de 30 días: vencida, enero llevaría además la multa de diciembre.
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { status: 'Enviada', receiptSeq: 1, approvedRentNet: '100000', approvedAt: new Date(), dueDate: enTreintaDias() } as any });
      await ipc(tenantId, '2026-10', '2.500000', true);
      await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      await prisma.baseClient.indexData.updateMany({
        where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
        data: { value: '3.000000', isEstimate: false, estimateSource: null },
      });
      await asTenant(tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(tenantId));
      await generate(admin, 1, 2027);
      const jan = await liquidacionOf(admin, contract.id, '2027-01');
      const differences = jan.lineItems
        .filter((l: any) => l.type !== 'Alquiler')
        .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
      expect(100000 + differences).toBe(D);
    });

    it('CP-2408 — un provisorio tardío con bonificación porcentual: el cargo y la corrección del mes suman el definitivo neto', async () => {
      const { tenantId, admin } = await agency('ac-pct-late');
      await ipc(tenantId, '2026-09', '2.000000');
      const contract = await createContract(admin);
      await post(admin, `/contracts/${contract.id}/agreements`, {
        kind: 'Bonificacion',
        effectiveFrom: '2026-10-01T00:00:00.000Z',
        termsPatch: { discountPct: '10' },
      }).expect(201);
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      // Diciembre salió con 100.000 − 10.000 antes de que hubiera índice.
      expect(dec.lineItems.map((l: any) => [l.type, l.amount])).toEqual([
        ['Alquiler', '100000'],
        ['Descuento', '10000'],
      ]);
      // Vence dentro de 30 días: vencida, enero llevaría además la multa de diciembre.
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { status: 'Enviada', receiptSeq: 1, approvedRentNet: '90000', approvedAt: new Date(), dueDate: enTreintaDias() } as any });
      await ipc(tenantId, '2026-10', '2.500000', true);
      await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      // El cargo del ajuste tardío es neto de la bonificación: (104.550 − 100.000) × 0,9.
      const charges = (await get(admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
      expect(charges.map((c: any) => [c.kind, c.amount])).toEqual([['AjusteRetroactivo', '4095']]);
      await prisma.baseClient.indexData.updateMany({
        where: { tenantId, indexType: 'IPC', period: new Date('2026-10-01T00:00:00.000Z') },
        data: { value: '3.000000', isEstimate: false, estimateSource: null },
      });
      await asTenant(tenantId, () => app.get(AdjustmentTrueUpService).correctProvisionals(tenantId));
      await generate(admin, 1, 2027);
      const jan = await liquidacionOf(admin, contract.id, '2027-01');
      const forDecember = jan.lineItems
        .filter((l: any) => String(l.forPeriod ?? '').startsWith('2026-12'))
        .reduce((a: number, l: any) => a + (l.type === 'Descuento' ? -1 : 1) * Number(l.amount), 0);
      // 90.000 emitidos + 4.095 del cargo + 459 de la corrección = 94.554, el definitivo neto.
      expect(90000 + forDecember).toBe(NET);
    });
  });

  describe('la aprobación en lote', () => {
    it('CP-2409 — un borrador que no coincide queda como estaba, con el mismo total y sin gastar número de recibo; los demás se aprueban', async () => {
      const { admin } = await agency('ac-bulk');
      const bad = await createContract(admin);
      const good = await createContract(admin);
      await generate(admin, 11, 2026);
      const badNov = await liquidacionOf(admin, bad.id, '2026-11');
      const goodNov = await liquidacionOf(admin, good.id, '2026-11');
      const rent = badNov.lineItems.find((l: any) => l.type === 'Alquiler');
      await editLine(admin, badNov.id, rent.id, { amount: '90000' }).expect(200);

      const res = await post(admin, '/liquidaciones/bulk-approve', { ids: [badNov.id, goodNov.id] }).expect(201);
      expect(res.body).toMatchObject({ processed: 1, failed: 1, total: 2 });
      expect(res.body.failures).toEqual([{ id: badNov.id, error: NOT_CONFORMING, message: expect.any(String) }]);

      const after = await detail(admin, badNov.id);
      expect(after.status).toBe('Borrador');
      expect(cents(after.total)).toBe(cents('90000'));
      expect(after.receiptNumber).toBeNull();
      const approved = await rawPrisma().liquidacion.findUnique({ where: { id: goodNov.id } });
      expect(approved?.status).toBe('Aprobada');
      // El borrador rechazado se procesó primero y no tomó el número: la aprobada lleva el primero.
      expect(approved?.receiptSeq).toBe(1);
    });

    it('CP-2409 — una aprobada cuyos renglones cambiaron no se envía en lote', async () => {
      const { admin } = await agency('ac-bulk-send');
      const contract = await createContract(admin);
      await generate(admin, 11, 2026);
      const nov = await liquidacionOf(admin, contract.id, '2026-11');
      await toRevision(admin, nov.id);
      await approve(admin, nov.id).expect(200);
      const rent = nov.lineItems.find((l: any) => l.type === 'Alquiler');
      await rawPrisma().liquidacionLineItem.update({ where: { id: rent.id }, data: { amount: '95000' } });
      const res = await post(admin, '/liquidaciones/bulk-send', { ids: [nov.id] }).expect(201);
      expect(res.body.failures).toEqual([{ id: nov.id, error: 'LINES_CHANGED_AFTER_APPROVAL', message: expect.any(String) }]);
      expect((await detail(admin, nov.id)).status).toBe('Aprobada');
    });
  });

  describe('lo que entra por otros módulos', () => {
    it('CP-2402 — el centro de carga no acepta un ajuste retroactivo cargado a mano ni un origen del cliente', async () => {
      const { admin, contract } = await november('ac-n2');
      const base = { contractId: contract.id, chargedTo: 'Inquilino', description: 'IPC dic', amount: '10000', incurredAt: '2026-11-10' };
      const res = await post(admin, '/charges', { ...base, kind: 'AjusteRetroactivo', targetPeriod: '2026-12' });
      expect(res.status).toBe(400);
      expect((await post(admin, '/charges', { ...base, kind: 'Otro', sourceType: 'ContractAdjustment', sourceId: 'x' })).status).toBe(400);
      const bulk = (await post(admin, '/charges/bulk', { rows: [{ ...base, kind: 'AjusteRetroactivo' }] }).expect(200)).body;
      expect(bulk).toMatchObject({ created: 0, failed: 1 });
    });

    it('CP-2403 — un renglón de otro módulo no se edita en tipo ni en importe; solo se quita', async () => {
      const { admin, contract, nov } = await november('ac-n3');
      await post(admin, '/charges', {
        contractId: contract.id,
        chargedTo: 'Inquilino',
        kind: 'Reparacion',
        description: 'Canilla',
        amount: '5000',
        incurredAt: '2026-10-10',
      }).expect(201);
      await http().delete(`/api/liquidaciones/${nov.id}`).set(auth(admin)).expect(200);
      await generate(admin, 11, 2026);
      const again = await liquidacionOf(admin, contract.id, '2026-11');
      const charge = again.lineItems.find((l: any) => l.sourceType === 'PendingCharge');
      const typed = await editLine(admin, again.id, charge.id, { type: 'Ajuste' });
      expect(typed.status).toBe(409);
      expect(typed.body.error).toBe('LINE_ITEM_FROM_OTHER_MODULE');
      expect((await editLine(admin, again.id, charge.id, { amount: '20000' })).status).toBe(409);
      await editLine(admin, again.id, charge.id, { description: 'Canilla del baño' }).expect(200);
      await removeLine(admin, again.id, charge.id).expect(200);
    });
  });

  describe('procesos que no se cortan y textos posibles', () => {
    it('CP-2404 — si falla el recálculo de un borrador, se recalculan los demás y se cobra la diferencia de lo emitido', async () => {
      const { tenantId, admin } = await agency('ac-n7');
      await ipc(tenantId, '2026-09', '2.000000');
      const contract = await createContract(admin);
      await generate(admin, 12, 2026);
      await generate(admin, 1, 2027);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      // Emitida después del cambio (con su base): la diferencia de un ajuste tardío se cobra como cargo.
      // Vence dentro de 30 días: vencida, enero llevaría además la multa de diciembre.
      await rawPrisma().liquidacion.update({ where: { id: dec.id }, data: { status: 'Enviada', receiptSeq: 1, approvedRentNet: '100000', approvedAt: new Date(), dueDate: enTreintaDias() } as any });
      const service = app.get(LiquidacionesService) as any;
      const original = service.rentInput;
      const spy = jest.spyOn(service, 'rentInput').mockImplementation(async function (this: unknown, ...args: any[]) {
        if ((args[1] as Date).toISOString().startsWith('2027-01')) throw new Error('regla rota');
        return original.apply(service, args);
      });
      try {
        await ipc(tenantId, '2026-10', '3.000000');
        await post(admin, '/adjustments/apply-batch', { period: '2026-12', contractIds: [contract.id] }).expect(201);
      } finally {
        spy.mockRestore();
      }
      const charges = (await get(admin, `/charges?contractId=${contract.id}`).expect(200)).body.items;
      expect(charges.map((c: any) => [c.kind, c.amount])).toEqual([['AjusteRetroactivo', '5060']]);
    });

    it('CP-2405 — una aprobada que no coincide no pide volver a generarla: ofrece confirmar o anular', async () => {
      const { admin, nov } = await november('ac-n8');
      await expectApproved(admin, nov.id, '100000');
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: nov.id }, data: { amount: '95000' } });
      await rawPrisma().liquidacion.update({ where: { id: nov.id }, data: { approvedLinesHash: null, total: '95000', subtotal: '95000' } });
      const blocked = await post(admin, `/liquidaciones/${nov.id}/transition`, { status: 'Enviada' }).expect(409);
      expect(blocked.body.message).not.toMatch(/volv[eé] a generarla/);
      expect(blocked.body.message).toMatch(/confirm/);
    });

    it('CP-2406 — el mantenimiento también informa las Vencidas que no coinciden', async () => {
      const { admin, contract, nov } = await november('ac-n9');
      await rawPrisma().liquidacionLineItem.updateMany({ where: { liquidacionId: nov.id }, data: { amount: '95000' } });
      await rawPrisma().liquidacion.update({ where: { id: nov.id }, data: { status: 'Vencida', receiptSeq: 1, total: '95000', subtotal: '95000' } });
      // Un ajuste retroactivo cargado a mano antes de este cambio: se informa sin tocarlo.
      const property = (await rawPrisma().contract.findFirstOrThrow({ where: { id: contract.id } })).propertyId;
      const manual = await rawPrisma().pendingCharge.create({
        data: {
          tenantId: nov.tenantId,
          propertyId: property,
          contractId: contract.id,
          chargedTo: 'Inquilino',
          kind: 'AjusteRetroactivo',
          description: 'IPC dic',
          amount: '10000',
          currency: 'ARS',
          beneficiary: 'Locador',
          incurredAt: new Date('2026-11-10T00:00:00.000Z'),
          status: 'Pendiente',
        },
      });
      const dry = (await post(admin, '/liquidaciones/maintenance/recalculate-drafts').expect(200)).body;
      expect(dry.emittedNotConforming).toEqual([expect.objectContaining({ id: nov.id, status: 'Vencida' })]);
      expect(dry.manualRentCharges).toEqual([expect.objectContaining({ id: manual.id, kind: 'AjusteRetroactivo', status: 'Pendiente' })]);
      expect(dry.failed).toEqual([]);
    });
  });

  /**
   * Los caminos que dejaba abiertos la regla anterior (marcas en los renglones): editar el alquiler
   * generado, cambiarle el tipo al renglón de más, editar un tramo de un mes partido y agregar un
   * renglón mientras se aprueba. El quinto, dos ajustes salteados, es CP-1791.
   */
  describe('los caminos para esquivar la regla anterior', () => {
    async function duplicatedAfterAdjustment(tag: string) {
      const ctx = await decemberBeforeAdjustment(tag);
      const extra = (await addLine(ctx.admin, ctx.dec.id, 'Alquiler', '7000', 'Diferencia').expect(201)).body.lineItems.find(
        (l: any) => l.description === 'Diferencia',
      );
      await ctx.applyDecember();
      const dec = await detail(ctx.admin, ctx.dec.id);
      expect(rentAmounts(dec)).toEqual(['105060', '7000']);
      await toRevision(ctx.admin, dec.id);
      return { ...ctx, dec, extra, generated: dec.lineItems.find((l: any) => l.amount === '105060') };
    }

    it('CP-1799 — editar solo la descripción del alquiler generado no deja aprobar el alquiler duplicado', async () => {
      const { admin, dec, generated } = await duplicatedAfterAdjustment('ac-esc-desc');
      await editLine(admin, dec.id, generated.id, { description: 'Alquiler de diciembre' }).expect(200);
      await expectBlocked(admin, dec.id, '112060');
    });

    it('CP-1799 — cambiarle el tipo al alquiler de más no lo saca de la comparación', async () => {
      const { admin, dec, extra } = await duplicatedAfterAdjustment('ac-esc-type');
      await editLine(admin, dec.id, extra.id, { type: 'Cargo' }).expect(200);
      await expectBlocked(admin, dec.id, '112060');
    });

    it('CP-1799 — editar la descripción de un tramo de un mes partido no bloquea en falso', async () => {
      const { tenantId, admin } = await agency('ac-esc-split');
      await ipc(tenantId, '2026-09', '2.000000');
      await ipc(tenantId, '2026-10', '3.000000');
      const contract = await createContract(admin, {
        startDate: '2026-09-15T00:00:00.000Z',
        liquidationRules: { midMonthAdjustmentMode: 'Prorrateado' },
      });
      await generate(admin, 12, 2026);
      const dec = await liquidacionOf(admin, contract.id, '2026-12');
      await toRevision(admin, dec.id);
      await editLine(admin, dec.id, dec.lineItems[1].id, { description: 'Segundo tramo, alquiler ajustado' }).expect(200);
      await expectApproved(admin, dec.id, dec.total);
    });

    it('CP-1799 — un renglón agregado mientras se aprueba no entra en la aprobada', async () => {
      const { admin, nov } = await november('ac-esc-race');
      const waiting = async (n: number) => {
        for (let i = 0; i < 200; i++) {
          const [row] = await rawPrisma().$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (row.n >= n) return;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error(`no llegaron a esperar ${n} pedidos`);
      };
      // Con la fila tomada por fuera, la aprobación queda esperando primero y el alta detrás.
      let release!: () => void;
      let locked!: () => void;
      const isLocked = new Promise<void>((r) => (locked = r));
      const holder = rawPrisma().$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM liquidaciones WHERE id = ${nov.id} FOR UPDATE`;
          locked();
          await new Promise<void>((r) => (release = r));
        },
        { timeout: 30_000 },
      );
      await isLocked;
      const approval = approve(admin, nov.id).then((r) => r);
      await waiting(1);
      const addition = addLine(admin, nov.id, 'Alquiler', '7000').then((r) => r);
      await waiting(2);
      release();
      await holder;
      const [approved, added] = await Promise.all([approval, addition]);
      expect(approved.status).toBe(200);
      expect(added.status).toBe(400);
      const after = await detail(admin, nov.id);
      expect(after).toMatchObject({ status: 'Aprobada', total: '100000' });
      expect(after.lineItems).toHaveLength(1);
    });
  });
});
