import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createPortalInvitation,
  portalSetPassword,
} from '../helpers/test-utils';
import { Logger } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { MessageAttachmentsService } from '../../src/modules/messaging/message-attachments.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PdfRendererService } from '../../src/common/pdf/pdf-renderer.service';
import { pdfDefinitionText } from '../helpers/route-sweep';
import { PortalOwnerController } from '../../src/modules/portal/portal-owner.controller';
import { PortalController } from '../../src/modules/portal/portal.controller';

/**
 * Portal de titulares: aislamiento entre titulares, cotitulares, titularidades vencidas o eliminadas, otra
 * inmobiliaria e inquilinos, y la lista cerrada de campos de cada ruta.
 */
describe('Portal de titulares (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let db: any;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    db = prisma.baseClient;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const PASSWORD = 'Password123!';

  async function person(tenantId: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) {
    return db.person.create({
      data: { tenantId, firstName, lastName, email: `${firstName}.${lastName}@titulares.test`.toLowerCase(), ...extra },
    });
  }

  async function property(tenantId: string, title: string) {
    return db.property.create({ data: { tenantId, title, type: 'Departamento', street: 'Calle', number: title.slice(-1), city: 'CABA' } });
  }

  const owns = (tenantId: string, propertyId: string, personId: string, extra: Record<string, unknown> = {}) =>
    db.propertyOwnership.create({ data: { tenantId, propertyId, personId, sharePct: 50, title: 'Escritura', ...extra } });

  async function contract(tenantId: string, propertyId: string, lessors: Array<[string, number]>, tenantPersonId: string | null, extra: Record<string, unknown> = {}) {
    const c = await db.contract.create({
      data: {
        tenantId,
        propertyId,
        contractType: 'Alquiler',
        status: 'Activo',
        isActive: true,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2028-01-01'),
        rentAmount: 150000,
        adjustmentType: 'IPC',
        adjustmentPeriod: 'Trimestral',
        ...extra,
      },
    });
    for (const [personId, pct] of lessors) {
      await db.contractLessor.create({ data: { tenantId, contractId: c.id, personId, payoutPct: pct, validFrom: new Date('2026-01-01') } });
    }
    if (tenantPersonId) await db.contractPerson.create({ data: { tenantId, contractId: c.id, personId: tenantPersonId, role: 'Inquilino' } });
    return c;
  }

  async function statement(tenantId: string, personId: string, period: string, status: string, closing = 1000) {
    return db.ownerStatement.create({
      data: { tenantId, personId, period: new Date(`${period}-01`), currency: 'ARS', status, opening: 0, credits: closing, debits: 0, payouts: 0, closing, issuedAt: status === 'Borrador' ? null : new Date(`${period}-28`) },
    });
  }

  const entry = (tenantId: string, personId: string, date: string, amount: number, extra: Record<string, unknown> = {}) =>
    db.ownerLedgerEntry.create({
      data: {
        tenantId,
        personId,
        date: new Date(date),
        period: new Date(`${date.slice(0, 7)}-01`),
        type: 'Alquiler',
        amount,
        currency: 'ARS',
        description: 'Alquiler',
        sourceType: 'Payment',
        sourceId: `src-${personId}-${date}-${amount}`,
        ...extra,
      },
    });

  async function login(staffToken: string, personId: string): Promise<string> {
    const invite = await createPortalInvitation(app, staffToken, personId);
    const session = await portalSetPassword(app, invite.token, PASSWORD);
    return session.tokens.accessToken;
  }

  /** El escenario del plan: dos titulares con P1 compartida, un tercero con P2, un inquilino y X, titular e inquilino. */
  async function scenario() {
    const staffA = await registerUser(app, { email: 'a-staff@titulares.test', password: PASSWORD, firstName: 'Staff', lastName: 'A' });
    const staffB = await registerUser(app, { email: 'b-staff@titulares.test', password: PASSWORD, firstName: 'Staff', lastName: 'B' });
    const a = staffA.user.tenantId as string;
    const b = staffB.user.tenantId as string;

    const t1 = await person(a, 'Tito', 'Uno');
    const t2 = await person(a, 'Tita', 'Dos');
    const t3 = await person(a, 'Tato', 'Tres');
    const i1 = await person(a, 'Ines', 'Inquilina', { phone: '+54 11 5555-0000' });
    const x = await person(a, 'Xavier', 'Doble');
    const tb = await person(b, 'Beto', 'Otro');
    // Con documento y CUIT cargados por el personal: el portal no los tiene que devolver.
    await http().patch(`/api/persons/${t1.id}`).set(as(staffA.accessToken)).send({ dni: '12345678', cuit: '20123456786' }).expect(200);
    await http().patch(`/api/persons/${t2.id}`).set(as(staffA.accessToken)).send({ dni: '23456789' }).expect(200);

    const p1 = await property(a, 'Depto P1');
    const p2 = await property(a, 'Depto P2');
    const p3 = await property(a, 'Depto P3');
    const p4 = await property(a, 'Depto P4');
    const p5 = await property(a, 'Depto P5');
    const pb = await property(b, 'Depto PB');

    await owns(a, p1.id, t1.id, { sharePct: 60 });
    await owns(a, p1.id, t2.id, { sharePct: 40 });
    await owns(a, p2.id, t3.id, { sharePct: 100 });
    await owns(a, p3.id, x.id, { sharePct: 100 });
    await owns(a, p4.id, t1.id, { sharePct: 100, until: new Date('2025-01-01') });
    await owns(a, p5.id, t1.id, { sharePct: 100, deletedAt: new Date('2026-02-01') });
    await owns(b, pb.id, tb.id, { sharePct: 100 });

    const c1 = await contract(a, p1.id, [[t1.id, 60], [t2.id, 40]], i1.id);
    const c2 = await contract(a, p2.id, [[t3.id, 100]], x.id);
    const cb = await contract(b, pb.id, [[tb.id, 100]], null);

    // Cuenta corriente: t1 y t2 comparten C1; el último estado emitido de t1 cierra en abril.
    await entry(a, t1.id, '2026-03-05', 60000, { contractId: c1.id, propertyId: p1.id });
    await entry(a, t2.id, '2026-03-05', 40000, { contractId: c1.id, propertyId: p1.id });
    await entry(a, t1.id, '2026-04-05', 60000, { contractId: c1.id, propertyId: p1.id });
    await entry(a, t1.id, '2026-05-05', 60000, { contractId: c1.id, propertyId: p1.id });
    await entry(a, t1.id, '2026-04-06', -5000, {
      contractId: c1.id,
      propertyId: p1.id,
      type: 'Compensacion',
      description: 'Compensación: cobró la parte de Tita Dos (abril)',
      sourceType: 'Compensation',
    });
    await entry(a, t3.id, '2026-04-05', 99000, { contractId: c2.id, propertyId: p2.id });

    const sT1Mar = await statement(a, t1.id, '2026-03', 'Emitido', 60000);
    const sT1Apr = await statement(a, t1.id, '2026-04', 'Enviado', 115000);
    const sT1Draft = await statement(a, t1.id, '2026-05', 'Borrador', 0);
    const sT2 = await statement(a, t2.id, '2026-04', 'Emitido', 40000);
    // Los asientos de marzo y abril quedan bloqueados en los estados emitidos de t1, como al emitirlos.
    await db.ownerLedgerEntry.updateMany({ where: { personId: t1.id, date: { lt: new Date('2026-04-01') } }, data: { statementId: sT1Mar.id } });
    await db.ownerLedgerEntry.updateMany({ where: { personId: t1.id, date: { gte: new Date('2026-04-01'), lt: new Date('2026-05-01') } }, data: { statementId: sT1Apr.id } });
    await statement(b, tb.id, '2026-04', 'Emitido', 7);

    const rT3 = await db.ownerRendicion.create({
      data: { tenantId: a, contractId: c2.id, ownerId: t3.id, period: new Date('2025-12-01'), status: 'Enviada', rentCollected: 100, commissionAmount: 5, adminFeeAmount: 0, deductionTotal: 5, netDeposit: 95, notes: 'nota interna' },
    });
    const rT1 = await db.ownerRendicion.create({
      data: { tenantId: a, contractId: c1.id, ownerId: t1.id, period: new Date('2025-12-01'), status: 'Depositada', rentCollected: 60, commissionAmount: 3, adminFeeAmount: 0, deductionTotal: 3, netDeposit: 57, notes: 'nota interna' },
    });
    const rT1Approved = await db.ownerRendicion.create({
      data: { tenantId: a, contractId: c1.id, ownerId: t1.id, period: new Date('2025-10-01'), status: 'Aprobada', rentCollected: 60, commissionAmount: 3, adminFeeAmount: 0, deductionTotal: 3, netDeposit: 57 },
    });
    const rT1Draft = await db.ownerRendicion.create({
      data: { tenantId: a, contractId: c1.id, ownerId: t1.id, period: new Date('2025-11-01'), status: 'Borrador', rentCollected: 60, commissionAmount: 3, adminFeeAmount: 0, deductionTotal: 3, netDeposit: 57 },
    });

    const tokens = {
      t1: await login(staffA.accessToken, t1.id),
      t3: await login(staffA.accessToken, t3.id),
      i1: await login(staffA.accessToken, i1.id),
      x: await login(staffA.accessToken, x.id),
      tb: await login(staffB.accessToken, tb.id),
    };
    return { staffA, staffB, a, b, t1, t2, t3, i1, x, tb, p1, p2, p3, p4, p5, c1, c2, cb, sT1Mar, sT1Apr, sT1Draft, sT2, rT1, rT3, rT1Draft, rT1Approved, tokens };
  }

  /** El cuerpo de un error sin lo que cambia en cada pedido. */
  const same = ({ correlationId: _c, timestamp: _t, ...rest }: any) => rest;

  const FORBIDDEN_KEYS = ['cuit', 'dni', 'sourceId', 'sourceType', 'notes', 'url', 'pdfUrl', 'email', 'phone', 'tenantId', 'personId', 'ownerId', 'createdById'];
  function keysOf(value: unknown, acc = new Set<string>()): Set<string> {
    if (Array.isArray(value)) value.forEach((v) => keysOf(v, acc));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        acc.add(k);
        keysOf(v, acc);
      }
    }
    return acc;
  }
  const noLeaks = (body: unknown) => {
    const keys = keysOf(body);
    for (const f of FORBIDDEN_KEYS) expect(keys.has(f)).toBe(false);
  };

  describe('propiedades y contratos', () => {
    it('CP-4590: el titular ve sus propiedades vigentes y solo la parte propia de la compartida', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      expect(res.body.items).toHaveLength(1);
      const [item] = res.body.items;
      expect(item.property.id).toBe(s.p1.id);
      expect(item.sharePct).toBe('60');
      expect(item.shared).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('Tita');
      expect(JSON.stringify(res.body)).not.toContain(s.t2.id);
      noLeaks(res.body);
      expect(Object.keys(item).sort()).toEqual(['id', 'property', 'shared', 'sharePct', 'title'].sort());
    });

    it('CP-4591: no ve la titularidad vencida ni la eliminada ni las propiedades de otros', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      const ids = res.body.items.map((i: any) => i.property.id);
      expect(ids).toEqual([s.p1.id]);
      expect(ids).not.toContain(s.p2.id);
      const t3 = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t3)).expect(200);
      expect(t3.body.items.map((i: any) => i.property.id)).toEqual([s.p2.id]);
      expect(t3.body.items[0].shared).toBe(false);
    });

    it('CP-4592: la propiedad eliminada deja de aparecer', async () => {
      const s = await scenario();
      await db.property.update({ where: { id: s.p1.id }, data: { deletedAt: new Date() } });
      const res = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      expect(res.body.items).toEqual([]);
    });

    it('CP-4593: lista sus contratos con lista cerrada de campos y sin datos de contacto del inquilino', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/contratos').set(as(s.tokens.t1)).expect(200);
      expect(res.body.items.map((c: any) => c.id)).toEqual([s.c1.id]);
      const [c] = res.body.items;
      expect(Object.keys(c).sort()).toEqual(
        ['adjustmentPeriod', 'adjustmentType', 'endDate', 'id', 'nextAdjustmentDate', 'payoutPct', 'property', 'rentAmount', 'rentCurrency', 'startDate', 'status', 'tenants'].sort(),
      );
      expect(c.payoutPct).toBe('60');
      expect(c.rentAmount).toBe('150000.00');
      expect(c.tenants).toEqual([{ firstName: 'Ines', lastName: 'Inquilina' }]);
      expect(JSON.stringify(res.body)).not.toContain('5555');
      noLeaks(res.body);
    });

    it('CP-4594: el detalle de un contrato ajeno o inexistente responde 404 igual', async () => {
      const s = await scenario();
      await http().get(`/api/portal/titular/contratos/${s.c1.id}`).set(as(s.tokens.t1)).expect(200);
      const ajeno = await http().get(`/api/portal/titular/contratos/${s.c2.id}`).set(as(s.tokens.t1)).expect(404);
      const otraInmo = await http().get(`/api/portal/titular/contratos/${s.cb.id}`).set(as(s.tokens.t1)).expect(404);
      const falta = await http().get('/api/portal/titular/contratos/00000000-0000-4000-8000-000000000000').set(as(s.tokens.t1)).expect(404);
      expect(same(ajeno.body)).toEqual(same(falta.body));
      expect(same(otraInmo.body)).toEqual(same(falta.body));
    });

    it('CP-4595: un contrato terminado o en borrador no se muestra, ni su detalle', async () => {
      const s = await scenario();
      await db.contract.update({ where: { id: s.c1.id }, data: { isActive: false, status: 'Vencido' } });
      expect((await http().get('/api/portal/titular/contratos').set(as(s.tokens.t1)).expect(200)).body.items).toEqual([]);
      await http().get(`/api/portal/titular/contratos/${s.c1.id}`).set(as(s.tokens.t1)).expect(404);
      await db.contract.update({ where: { id: s.c1.id }, data: { isActive: true, status: 'Borrador' } });
      expect((await http().get('/api/portal/titular/contratos').set(as(s.tokens.t1)).expect(200)).body.items).toEqual([]);
    });

    it('CP-4596: el locador que ya no es vigente no ve el contrato', async () => {
      const s = await scenario();
      await db.contractLessor.updateMany({ where: { contractId: s.c1.id, personId: s.t1.id }, data: { validTo: new Date('2026-02-01') } });
      expect((await http().get('/api/portal/titular/contratos').set(as(s.tokens.t1)).expect(200)).body.items).toEqual([]);
      await http().get(`/api/portal/titular/contratos/${s.c1.id}`).set(as(s.tokens.t1)).expect(404);
    });
  });

  describe('cuenta corriente, estados de cuenta y rendiciones', () => {
    it('CP-4597: la cuenta corriente tiene solo los asientos propios y corta en el cierre del último estado emitido', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/cuenta-corriente').set(as(s.tokens.t1)).expect(200);
      expect(res.body.cutoff).toBe('2026-04-30');
      expect(res.body.lastStatement.id).toBe(s.sT1Apr.id);
      // 60.000 de marzo + 60.000 de abril - 5.000 de compensación; el de mayo queda fuera, y no hay nada del otro titular.
      expect(res.body.items).toHaveLength(3);
      expect(res.body.closing).toBe('115000.00');
      expect(res.body.items.every((i: any) => new Date(i.date) <= new Date('2026-04-30'))).toBe(true);
      expect(res.body.afterLastStatement.items.map((i: any) => i.date.slice(0, 10))).toEqual(['2026-05-05']);
      expect(res.body.currencies).toEqual(['ARS']);
    });

    it('CP-4598: los asientos van con lista cerrada de campos, y la compensación no nombra al otro titular', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/cuenta-corriente').set(as(s.tokens.t1)).expect(200);
      noLeaks(res.body);
      expect(Object.keys(res.body).sort()).toEqual(['afterLastStatement', 'closing', 'currencies', 'currency', 'cutoff', 'items', 'lastStatement', 'limit', 'page', 'total', 'totalPages'].sort());
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(['amount', 'balance', 'date', 'description', 'id', 'period', 'property', 'statement', 'type'].sort());
      }
      expect(JSON.stringify(res.body)).not.toContain('Tita');
      const comp = res.body.items.find((i: any) => i.type === 'Compensacion');
      expect(comp.description).toBe('Compensación entre titulares');
    });

    it('CP-4599: sin estado emitido la cuenta corriente sale vacía, y un borrador no cuenta', async () => {
      const s = await scenario();
      await db.ownerStatement.deleteMany({ where: { personId: s.t1.id, status: { in: ['Emitido', 'Enviado'] } } });
      const res = await http().get('/api/portal/titular/cuenta-corriente').set(as(s.tokens.t1)).expect(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.afterLastStatement).toEqual({ total: 0, items: [] });
      expect(res.body.cutoff).toBeNull();
      expect(res.body.closing).toBe('0.00');
    });

    it('CP-4600: una moneda inválida es 400', async () => {
      const s = await scenario();
      await http().get('/api/portal/titular/cuenta-corriente?currency=XXX').set(as(s.tokens.t1)).expect(400);
    });

    it('CP-4601: lista sus estados emitidos y enviados, sin el borrador ni los de otros', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/estados-de-cuenta').set(as(s.tokens.t1)).expect(200);
      const ids = res.body.items.map((i: any) => i.id);
      expect(ids).toEqual([s.sT1Apr.id, s.sT1Mar.id]);
      expect(ids).not.toContain(s.sT1Draft.id);
      expect(ids).not.toContain(s.sT2.id);
      noLeaks(res.body);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(['closing', 'credits', 'currency', 'debits', 'id', 'issuedAt', 'opening', 'payouts', 'period', 'sentAt', 'status'].sort());
    });

    it('CP-4602: el PDF propio se descarga; el de otro titular, el borrador y el de otra inmobiliaria dan 404 igual', async () => {
      const s = await scenario();
      const ok = await http().get(`/api/portal/titular/estados-de-cuenta/${s.sT1Apr.id}/pdf`).set(as(s.tokens.t1)).expect(200);
      expect(ok.headers['content-type']).toContain('application/pdf');
      expect(ok.headers['cache-control']).toBe('no-store');
      const falta = await http().get('/api/portal/titular/estados-de-cuenta/00000000-0000-4000-8000-000000000000/pdf').set(as(s.tokens.t1)).expect(404);
      for (const id of [s.sT2.id, s.sT1Draft.id]) {
        const res = await http().get(`/api/portal/titular/estados-de-cuenta/${id}/pdf`).set(as(s.tokens.t1)).expect(404);
        expect(same(res.body)).toEqual(same(falta.body));
      }
      const otra = await db.ownerStatement.findFirstOrThrow({ where: { personId: s.tb.id } });
      await http().get(`/api/portal/titular/estados-de-cuenta/${otra.id}/pdf`).set(as(s.tokens.t1)).expect(404);
    });

    it('CP-4603: las rendiciones son las propias, sin borradores, con lista cerrada y PDF propio', async () => {
      const s = await scenario();
      const res = await http().get('/api/portal/titular/rendiciones').set(as(s.tokens.t1)).expect(200);
      expect(res.body.items.map((r: any) => r.id)).toEqual([s.rT1.id]);
      noLeaks(res.body);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(
        ['adminFeeAmount', 'commissionAmount', 'currency', 'deductionTotal', 'depositedAt', 'id', 'netDeposit', 'period', 'property', 'rentCollected', 'sentAt', 'status'].sort(),
      );
      const pdf = await http().get(`/api/portal/titular/rendiciones/${s.rT1.id}/pdf`).set(as(s.tokens.t1)).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
    });

    it('CP-4604: la rendición vieja de otro titular y el borrador propio dan 404 igual que una inexistente', async () => {
      const s = await scenario();
      const falta = await http().get('/api/portal/titular/rendiciones/00000000-0000-4000-8000-000000000000/pdf').set(as(s.tokens.t1)).expect(404);
      for (const id of [s.rT3.id, s.rT1Draft.id]) {
        const res = await http().get(`/api/portal/titular/rendiciones/${id}/pdf`).set(as(s.tokens.t1)).expect(404);
        expect(same(res.body)).toEqual(same(falta.body));
      }
    });
  });

  describe('acceso al portal', () => {
    it('CP-4605: el inquilino que no es titular recibe 403 PORTAL_ACCESS_DENIED en todas las rutas del titular', async () => {
      const s = await scenario();
      const rutas = [
        '/propiedades',
        '/contratos',
        `/contratos/${s.c1.id}`,
        '/cuenta-corriente',
        '/estados-de-cuenta',
        `/estados-de-cuenta/${s.sT1Apr.id}/pdf`,
        '/rendiciones',
        `/rendiciones/${s.rT1.id}/pdf`,
      ];
      for (const ruta of rutas) {
        const res = await http().get(`/api/portal/titular${ruta}`).set(as(s.tokens.i1)).expect(403);
        expect(res.body.error).toBe('PORTAL_ACCESS_DENIED');
      }
    });

    it('CP-4606: el titular que no es inquilino recibe 403 en las rutas del inquilino', async () => {
      const s = await scenario();
      for (const ruta of ['/contract', '/liquidaciones', '/tickets']) {
        const res = await http().get(`/api/portal${ruta}`).set(as(s.tokens.t1)).expect(403);
        expect(res.body.error).toBe('PORTAL_ACCESS_DENIED');
      }
    });

    it('CP-4607: quien es titular e inquilino ve las dos secciones y /portal/me lo dice', async () => {
      const s = await scenario();
      const me = await http().get('/api/portal/me').set(as(s.tokens.x)).expect(200);
      expect(me.body.access).toEqual({ inquilino: true, titular: true });
      const t1 = await http().get('/api/portal/me').set(as(s.tokens.t1)).expect(200);
      expect(t1.body.access).toEqual({ inquilino: false, titular: true });
      const props = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.x)).expect(200);
      expect(props.body.items.map((i: any) => i.property.id)).toEqual([s.p3.id]);
      await http().get('/api/portal/contract').set(as(s.tokens.x)).expect(200);
    });

    it('CP-4608: el titular de otra inmobiliaria no ve nada de la primera', async () => {
      const s = await scenario();
      const props = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.tb)).expect(200);
      expect(props.body.items.map((i: any) => i.property.id)).not.toContain(s.p1.id);
      expect(props.body.items).toHaveLength(1);
      const contratos = await http().get('/api/portal/titular/contratos').set(as(s.tokens.tb)).expect(200);
      expect(contratos.body.items.map((c: any) => c.id)).toEqual([s.cb.id]);
      await http().get(`/api/portal/titular/contratos/${s.c1.id}`).set(as(s.tokens.tb)).expect(404);
      const estados = await http().get('/api/portal/titular/estados-de-cuenta').set(as(s.tokens.tb)).expect(200);
      expect(estados.body.items).toHaveLength(1);
      await http().get(`/api/portal/titular/estados-de-cuenta/${s.sT1Apr.id}/pdf`).set(as(s.tokens.tb)).expect(404);
      await http().get(`/api/portal/titular/rendiciones/${s.rT1.id}/pdf`).set(as(s.tokens.tb)).expect(404);
    });

    it('CP-4609: desactivar la credencial corta el pedido siguiente', async () => {
      const s = await scenario();
      await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      await db.portalCredential.updateMany({ where: { personId: s.t1.id }, data: { isActive: false } });
      await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(401);
    });

    it('CP-4610: sin sesión, o con el token del personal, las rutas del titular responden 401', async () => {
      const s = await scenario();
      await http().get('/api/portal/titular/propiedades').expect(401);
      await http().get('/api/portal/titular/propiedades').set(as(s.staffA.accessToken)).expect(401);
    });

    it('CP-4611: quien dejó de ser titular pero tiene estados emitidos sigue viendo los estados y no las propiedades', async () => {
      const s = await scenario();
      await db.propertyOwnership.updateMany({ where: { personId: s.t1.id }, data: { until: new Date('2026-03-01') } });
      await db.contractLessor.updateMany({ where: { personId: s.t1.id }, data: { validTo: new Date('2026-03-01') } });
      expect((await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200)).body.items).toEqual([]);
      expect((await http().get('/api/portal/titular/estados-de-cuenta').set(as(s.tokens.t1)).expect(200)).body.items).toHaveLength(2);
      await http().get(`/api/portal/titular/estados-de-cuenta/${s.sT1Apr.id}/pdf`).set(as(s.tokens.t1)).expect(200);
    });
  });

  describe('lo que el titular no tiene que ver', () => {
    /** Todo el texto que imprime el PDF que genera `run`: el de la definición del documento, como el barrido de datos sensibles. */
    async function printed(run: () => Promise<unknown>): Promise<string> {
      const renderer = app.get(PdfRendererService);
      const original = renderer.render.bind(renderer);
      const texts: string[] = [];
      const spy = jest.spyOn(renderer, 'render').mockImplementation(async (definition: any) => {
        texts.push(...pdfDefinitionText(definition));
        return original(definition);
      });
      try {
        await run();
      } finally {
        spy.mockRestore();
      }
      return texts.join('\n');
    }
    const download = (path: string, token: string) => http().get(path).set(as(token)).expect(200);

    it('CP-4622: un cobro cargado después de emitir, con fecha del período cerrado, no entra al cierre y va aparte', async () => {
      const s = await scenario();
      await entry(s.a, s.t1.id, '2026-04-20', 7000, { contractId: s.c1.id, propertyId: s.p1.id, description: 'Cobro tardío' });
      const res = await http().get('/api/portal/titular/cuenta-corriente').set(as(s.tokens.t1)).expect(200);
      expect(res.body.closing).toBe('115000.00');
      expect(Number(res.body.closing)).toBe(Number(s.sT1Apr.closing));
      expect(res.body.items).toHaveLength(3);
      expect(res.body.items.at(-1).balance).toBe(res.body.closing);
      expect(JSON.stringify(res.body.items)).not.toContain('Cobro tardío');
      const after = res.body.afterLastStatement;
      expect(after.total).toBe(2);
      expect(after.items.map((i: any) => i.description).sort()).toEqual(['Alquiler', 'Cobro tardío']);
      const late = after.items.find((i: any) => i.description === 'Cobro tardío');
      expect(late.statement).toBeNull();
      expect(late.balance).toBe('122000.00');
    });

    it('CP-4623: el PDF del estado que baja el titular no nombra al cotitular ni la cuenta ni la nota del pago; el del personal sí', async () => {
      const s = await scenario();
      await entry(s.a, s.t1.id, '2026-04-25', -1000, {
        type: 'Transferencia',
        description: 'Transferencia desde Caja Central — nota reservada del personal',
        statementId: s.sT1Apr.id,
        sourceType: 'OwnerPayout',
        sourceId: 'payout-1',
      });
      const ledger = await http().get('/api/portal/titular/cuenta-corriente').set(as(s.tokens.t1)).expect(200);
      const pay = ledger.body.items.find((i: any) => i.type === 'Transferencia');
      expect(pay.description).toBe('Transferencia');
      expect(JSON.stringify(ledger.body)).not.toMatch(/Caja Central|reservada/);
      const portal = await printed(() => download(`/api/portal/titular/estados-de-cuenta/${s.sT1Apr.id}/pdf`, s.tokens.t1));
      expect(portal).toContain('Compensación entre titulares');
      expect(portal).toContain('ESTADO DE CUENTA');
      expect(portal).not.toMatch(/Tita|Caja Central|reservada/);
      const staff = await printed(() => download(`/api/owner-statements/${s.sT1Apr.id}/pdf`, s.staffA.accessToken));
      expect(staff).toContain('cobró la parte de Tita Dos');
      expect(staff).toContain('Caja Central');
    });

    it('CP-4624: el PDF de la rendición del titular no lleva las notas internas; el del personal sí', async () => {
      const s = await scenario();
      const portal = await printed(() => download(`/api/portal/titular/rendiciones/${s.rT1.id}/pdf`, s.tokens.t1));
      expect(portal).not.toContain('nota interna');
      const staff = await printed(() => download(`/api/renditions/${s.rT1.id}/pdf`, s.staffA.accessToken));
      expect(staff).toContain('nota interna');
    });

    it('CP-4625: una titularidad que empieza en el futuro no es vigente: ni propiedades ni acceso de titular', async () => {
      const s = await scenario();
      const comprador = await person(s.a, 'Cora', 'Compradora');
      const p6 = await property(s.a, 'Depto P6');
      await owns(s.a, p6.id, comprador.id, { sharePct: 100, since: new Date(Date.now() + 30 * 24 * 3600 * 1000) });
      const token = await login(s.staffA.accessToken, comprador.id);
      const me = await http().get('/api/portal/me').set(as(token)).expect(200);
      expect(me.body.access.titular).toBe(false);
      await http().get('/api/portal/titular/propiedades').set(as(token)).expect(403);
      await db.propertyOwnership.updateMany({ where: { personId: comprador.id }, data: { since: new Date('2026-01-01') } });
      expect((await http().get('/api/portal/titular/propiedades').set(as(token)).expect(200)).body.items).toHaveLength(1);
      // El vendedor tampoco ve la propiedad compartida con una titularidad que todavía no empezó.
      const antes = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      expect(antes.body.items[0].shared).toBe(true);
      await db.propertyOwnership.updateMany({ where: { personId: s.t2.id }, data: { since: new Date(Date.now() + 30 * 24 * 3600 * 1000) } });
      const despues = await http().get('/api/portal/titular/propiedades').set(as(s.tokens.t1)).expect(200);
      expect(despues.body.items[0].shared).toBe(false);
    });

    it('CP-4626: las descargas de PDF del titular quedan en el registro con la persona y el documento', async () => {
      const s = await scenario();
      const log = jest.spyOn(Logger.prototype, 'log');
      try {
        await http().get(`/api/portal/titular/estados-de-cuenta/${s.sT1Apr.id}/pdf`).set(as(s.tokens.t1)).expect(200);
        await http().get(`/api/portal/titular/rendiciones/${s.rT1.id}/pdf`).set(as(s.tokens.t1)).expect(200);
        const lines = log.mock.calls.map((c) => String(c[0]));
        expect(lines).toContain(`Portal PDF download: personId=${s.t1.id}, estadoDeCuentaId=${s.sT1Apr.id}`);
        expect(lines).toContain(`Portal PDF download: personId=${s.t1.id}, rendicionId=${s.rT1.id}`);
      } finally {
        log.mockRestore();
      }
    });

    it('CP-4627: las rutas de PDF del titular y del inquilino tienen su propio límite por minuto', () => {
      const limit = (controller: any, method: string) => Reflect.getMetadata('THROTTLER:LIMITdefault', controller.prototype[method]);
      expect(limit(PortalOwnerController, 'statementPdf')).toBe(30);
      expect(limit(PortalOwnerController, 'renditionPdf')).toBe(30);
      expect(limit(PortalController, 'getLiquidacionPdf')).toBe(30);
    });

    it('CP-4628: una rendición aprobada y sin enviar no se ve ni se descarga hasta que se envía', async () => {
      const s = await scenario();
      const list = await http().get('/api/portal/titular/rendiciones').set(as(s.tokens.t1)).expect(200);
      expect(list.body.items.map((r: any) => r.id)).toEqual([s.rT1.id]);
      const falta = await http().get('/api/portal/titular/rendiciones/00000000-0000-4000-8000-000000000000/pdf').set(as(s.tokens.t1)).expect(404);
      const res = await http().get(`/api/portal/titular/rendiciones/${s.rT1Approved.id}/pdf`).set(as(s.tokens.t1)).expect(404);
      expect(same(res.body)).toEqual(same(falta.body));
      await db.ownerRendicion.update({ where: { id: s.rT1Approved.id }, data: { status: 'Enviada', sentAt: new Date() } });
      const enviada = await http().get('/api/portal/titular/rendiciones').set(as(s.tokens.t1)).expect(200);
      expect(enviada.body.items.map((r: any) => r.id)).toContain(s.rT1Approved.id);
      await http().get(`/api/portal/titular/rendiciones/${s.rT1Approved.id}/pdf`).set(as(s.tokens.t1)).expect(200);
    });

    it('CP-4629: el estado que se adjunta al correo del locador usa los textos del titular', async () => {
      const s = await scenario();
      const svc = app.get(MessageAttachmentsService, { strict: false });
      const ctx = app.get(TenantContextService);
      const text = await printed(() =>
        app.get(ClsService).run(async () => {
          ctx.setTenantId(s.a);
          return svc.resolve('OwnerStatement', s.sT1Apr.id);
        }),
      );
      expect(text).toContain('Compensación entre titulares');
      expect(text).not.toContain('Tita');
    });
  });
});
