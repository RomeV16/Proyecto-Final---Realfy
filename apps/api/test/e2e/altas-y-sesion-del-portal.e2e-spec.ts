import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  loginUser,
  createUserDirect,
  createPortalInvitation,
  portalSetPassword,
  portalLogin,
  portalSessionTokens,
} from '../helpers/test-utils';
import { hashRefreshToken } from '../../src/common/auth/refresh-token-hash';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { PasswordResetService } from '../../src/modules/auth/password-reset.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import {
  PersonRole,
  UserRole,
  LeadSource,
  PropertyType,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
  LiquidacionStatus,
} from '@realfy/shared';

/**
 * Altas que validan sus datos y sesión del portal del inquilino (CP-1652 a CP-1665 y CP-1671 a CP-1678).
 * Las pruebas de esta suite se escribieron antes que la corrección y fallaban contra el
 * código anterior.
 */
describe('Altas validadas y sesión del portal (e2e)', () => {
  /** Las fichas cargadas directo en la base (como las de antes) se indexan con el relleno, que es lo que hace la API al arrancar. */
  const indexLegacy = () => app.get(PiiBackfillService).run();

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
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function admin(email = 'admin@altas.test') {
    return registerUser(app, { email, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }

  const CUIT = '20-12345678-6';
  const CUIT_SIN_GUIONES = '20123456786';
  const OTRO_CUIT = '27-23456789-1';

  // ─── Proveedores ─────────────────────────────────────

  describe('Proveedores validan lo que reciben', () => {
    const alta = { firstName: 'Carlos', lastName: 'Plomero', rubros: ['Plomería'], coverageZones: ['CABA'] };

    it('CP-1652: un campo ajeno o una relación anidada se rechaza y no escribe nada', async () => {
      const a = await admin();
      const antes = await prisma.baseClient.person.count();

      for (const extra of [
        { portalCredential: { create: { tenantId: a.user.tenantId, passwordHash: 'x', isActive: true } } },
        { roles: { create: [{ tenantId: a.user.tenantId, role: PersonRole.Propietario }] } },
        { bankAccounts: { create: [{ tenantId: a.user.tenantId, currency: 'ARS', holder: 'x' }] } },
        { id: '11111111-1111-4111-8111-111111111111' },
        { isActive: false },
        { tenantId: 'otra-inmobiliaria' },
      ]) {
        const res = await http().post('/api/providers').set(as(a.accessToken)).send({ ...alta, ...extra });
        expect(res.status).toBe(400);
      }

      expect(await prisma.baseClient.person.count()).toBe(antes);
      expect(await prisma.baseClient.portalCredential.count()).toBe(0);
    });

    it('CP-1652: la edición rechaza lo mismo y no cambia la persona', async () => {
      const a = await admin();
      const creado = await http().post('/api/providers').set(as(a.accessToken)).send(alta).expect(201);

      for (const extra of [
        { portalCredential: { create: { tenantId: a.user.tenantId, passwordHash: 'x', isActive: true } } },
        { roles: { create: [{ tenantId: a.user.tenantId, role: PersonRole.Propietario }] } },
        { tenantId: 'otra-inmobiliaria' },
        { id: '22222222-2222-4222-8222-222222222222' },
      ]) {
        await http().patch(`/api/providers/${creado.body.id}`).set(as(a.accessToken)).send({ lastName: 'Nuevo', ...extra }).expect(400);
      }

      const persona = await prisma.baseClient.person.findFirstOrThrow({ where: { id: creado.body.id } });
      expect(persona.lastName).toBe('Plomero');
      expect(persona.tenantId).toBe(a.user.tenantId);
      expect(await prisma.baseClient.portalCredential.count()).toBe(0);
    });

    it('CP-1653: el CUIT del proveedor se valida con el dígito verificador y se guarda en su forma única', async () => {
      const a = await admin();
      await http().post('/api/providers').set(as(a.accessToken)).send({ ...alta, cuit: '20123456787' }).expect(400);
      await http().post('/api/providers').set(as(a.accessToken)).send({ ...alta, email: 'no-es-correo' }).expect(400);

      const creado = await http().post('/api/providers').set(as(a.accessToken)).send({ ...alta, cuit: CUIT_SIN_GUIONES }).expect(201);
      expect(creado.body.cuit).toBe(CUIT);
      expect(creado.body.providerProfile.rubros).toEqual(['Plomería']);
      expect(creado.body.roles.map((r: any) => r.role)).toContain(PersonRole.Proveedor);

      await http().patch(`/api/providers/${creado.body.id}`).set(as(a.accessToken)).send({ cuit: '20123456787' }).expect(400);
      const editado = await http().patch(`/api/providers/${creado.body.id}`).set(as(a.accessToken)).send({ cuit: OTRO_CUIT.replace(/-/g, ''), rubros: ['Gas'], notes: 'nota del perfil' }).expect(200);
      expect(editado.body.cuit).toBe(OTRO_CUIT);
      expect(editado.body.providerProfile.rubros).toEqual(['Gas']);
      expect(editado.body.providerProfile.notes).toBe('nota del perfil');
    });

    it('CP-1653: el proveedor con datos bancarios guarda la cuenta como la persona', async () => {
      const a = await admin();
      const creado = await http()
        .post('/api/providers')
        .set(as(a.accessToken))
        .send({ ...alta, bankName: 'Banco Test', cbu: '0123456789012345678901', bankAlias: 'plomero.test' })
        .expect(201);
      const cuentas = await prisma.baseClient.personBankAccount.findMany({ where: { personId: creado.body.id } });
      expect(cuentas).toHaveLength(1);
      expect(cuentas[0].cbu).toBe('0123456789012345678901');
    });
  });

  // ─── CUIT en una sola forma ──────────────────────────

  describe('El CUIT se compara y se guarda en una sola forma', () => {
    it('CP-1654: el mismo CUIT con y sin guiones es la misma persona', async () => {
      const a = await admin();
      const primera = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ana', lastName: 'Uno', cuit: CUIT_SIN_GUIONES }).expect(201);
      expect(primera.body.cuit).toBe(CUIT);

      const repetida = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ana', lastName: 'Dos', cuit: CUIT }).expect(409);
      expect(repetida.body.error).toBe('PERSON_CUIT_EXISTS');

      const otra = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Bea', lastName: 'Tres', cuit: OTRO_CUIT }).expect(201);
      const choque = await http().patch(`/api/persons/${otra.body.id}`).set(as(a.accessToken)).send({ cuit: CUIT_SIN_GUIONES }).expect(409);
      expect(choque.body.error).toBe('PERSON_CUIT_EXISTS');

      // Volver a mandar su propio CUIT, escrito distinto, no es un choque.
      await http().patch(`/api/persons/${otra.body.id}`).set(as(a.accessToken)).send({ cuit: OTRO_CUIT.replace(/-/g, '') }).expect(200);
    });

    it('CP-1654: el alta compara contra lo ya guardado en cualquier forma, y entre persona y proveedor', async () => {
      const a = await admin();
      // Dato anterior a la normalización: guardado sin guiones y con un guion mal puesto.
      await rawPrisma().person.create({ data: { tenantId: a.user.tenantId, firstName: 'Vieja', lastName: 'Carga', cuit: '2012345678-6' } });
      await indexLegacy();

      const persona = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Nueva', lastName: 'Carga', cuit: CUIT }).expect(409);
      expect(persona.body.error).toBe('PERSON_CUIT_EXISTS');
      // Un proveedor con el mismo CUIT (por su índice ciego, escrito como se escriba) reutiliza a la persona en lugar de duplicarla.
      const proveedor = await http().post('/api/providers').set(as(a.accessToken)).send({ firstName: 'Nuevo', lastName: 'Prov', cuit: CUIT_SIN_GUIONES, rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201);
      expect(proveedor.body.lastName).toBe('Carga');
      expect(await prisma.baseClient.person.count()).toBe(1);
    });

    it('CP-1654: la edición de un proveedor también controla el CUIT repetido', async () => {
      const a = await admin();
      await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ana', lastName: 'Uno', cuit: CUIT }).expect(201);
      const prov = await http().post('/api/providers').set(as(a.accessToken)).send({ firstName: 'Pro', lastName: 'Veedor', rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201);
      const res = await http().patch(`/api/providers/${prov.body.id}`).set(as(a.accessToken)).send({ cuit: CUIT_SIN_GUIONES }).expect(409);
      expect(res.body.error).toBe('PERSON_CUIT_EXISTS');
    });

    it('CP-1655: la importación por archivo valida y guarda el CUIT en su forma única', async () => {
      const a = await admin();
      const csv = 'nombre,apellido,cuit\nAna,Importada,20123456786\nBea,Invalida,20123456787\nCris,Repetida,20-12345678-6\n';
      const upload = await http().post('/api/import/upload').set(as(a.accessToken)).attach('file', Buffer.from(csv), 'personas.csv').expect(201);
      const res = await http()
        .post('/api/import/execute')
        .set(as(a.accessToken))
        .send({
          fileId: upload.body.fileId,
          entityType: 'person',
          columnMappings: [
            { sourceColumn: 'nombre', targetField: 'firstName' },
            { sourceColumn: 'apellido', targetField: 'lastName' },
            { sourceColumn: 'cuit', targetField: 'cuit' },
          ],
        })
        .expect(201);

      // La fila con el dígito verificador mal se salta, y la que repite el CUIT choca con el índice.
      expect(res.body.importedRows).toBe(1);
      expect(res.body.skippedRows).toBe(2);
      const persona = await prisma.baseClient.person.findFirstOrThrow({ where: { lastName: 'Importada' } });
      expect(persona.cuit).toBe(CUIT);
    });
  });

  describe('Un CUIT con letras o símbolos no se acepta', () => {
    it('CP-1650: el alta y la edición de personas y proveedores rechazan `20a123456786` y no guardan nada', async () => {
      const a = await admin();
      await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ana', lastName: 'Letras', cuit: '20a123456786' }).expect(400);
      await http().post('/api/providers').set(as(a.accessToken)).send({ firstName: 'Pro', lastName: 'Letras', rubros: ['Gas'], coverageZones: ['CABA'], cuit: '20/12345678/6' }).expect(400);
      const ok = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ana', lastName: 'Bien', cuit: '20.12345678.6' }).expect(201);
      expect(ok.body.cuit).toBe(CUIT);
      await http().patch(`/api/persons/${ok.body.id}`).set(as(a.accessToken)).send({ cuit: '20-12345678-6x' }).expect(400);
      expect(await prisma.baseClient.person.count()).toBe(1);
    });
  });

  // ─── Asignación de interesados ───────────────────────

  describe('A quién se asigna un interesado', () => {
    async function setup() {
      const a = await admin();
      const tenantId = a.user.tenantId as string;
      const pipelines = await http().get('/api/pipelines').set(as(a.accessToken)).expect(200);
      const pipelineId = pipelines.body[0].id as string;
      const ventas = await createUserDirect(prisma, tenantId, { email: 'ventas@altas.test', role: UserRole.Ventas });
      const gerente = await createUserDirect(prisma, tenantId, { email: 'gerente@altas.test', role: UserRole.Gerente });
      const soporte = await createUserDirect(prisma, tenantId, { email: 'soporte@altas.test', role: UserRole.Soporte });
      const lectura = await createUserDirect(prisma, tenantId, { email: 'lectura@altas.test', role: UserRole.Lectura });
      const baja = await createUserDirect(prisma, tenantId, { email: 'baja@altas.test', role: UserRole.Ventas, isActive: false });
      const otra = await registerUser(app, { email: 'otra@inmobiliaria.test', password: 'Password123!', firstName: 'Otra', lastName: 'Inmo' });
      const lead = await http()
        .post('/api/leads')
        .set(as(a.accessToken))
        .send({ firstName: 'Lía', lastName: 'Interesada', email: 'lia@test.com', pipelineId, source: LeadSource.WebInquiry, assignedToUserId: ventas.id })
        .expect(201);
      return { a, pipelineId, ventas, gerente, soporte, lectura, baja, otra, lead: lead.body };
    }

    const alta = (s: Awaited<ReturnType<typeof setup>>, assignedToUserId: string) =>
      http()
        .post('/api/leads')
        .set(as(s.a.accessToken))
        .send({ firstName: 'Nico', lastName: 'Nuevo', email: `n${Math.random().toString(36).slice(2)}@test.com`, pipelineId: s.pipelineId, source: LeadSource.WebInquiry, assignedToUserId });

    it('CP-1656: el alta con un responsable válido lo asigna', async () => {
      const s = await setup();
      for (const id of [s.ventas.id, s.gerente.id]) {
        const res = await alta(s, id).expect(201);
        expect(res.body.assignedToUserId).toBe(id);
      }
    });

    it('CP-1656: el alta rechaza un responsable inexistente, de otra inmobiliaria, dado de baja o sin permiso para gestionar interesados', async () => {
      const s = await setup();
      const antes = await prisma.baseClient.lead.count();

      expect((await alta(s, '99999999-9999-4999-8999-999999999999')).status).toBe(404);
      const ajeno = await alta(s, s.otra.user.id);
      expect(ajeno.status).toBe(404);
      expect(ajeno.body.error).toBe('USER_NOT_FOUND');
      const inactivo = await alta(s, s.baja.id);
      expect(inactivo.status).toBe(400);
      expect(inactivo.body.error).toBe('USER_INACTIVE');
      for (const u of [s.soporte, s.lectura]) {
        const res = await alta(s, u.id);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('USER_CANNOT_MANAGE_LEADS');
      }
      expect(await prisma.baseClient.lead.count()).toBe(antes);
    });

    it('CP-1657: la reasignación aplica la misma regla y no cambia el interesado si falla', async () => {
      const s = await setup();
      const patch = (id: string) => http().patch(`/api/leads/${s.lead.id}/assign`).set(as(s.a.accessToken)).send({ assignedToUserId: id });

      const bien = await patch(s.gerente.id);
      expect(bien.status).toBe(200);
      expect(bien.body.assignedToUserId).toBe(s.gerente.id);

      expect((await patch('99999999-9999-4999-8999-999999999999')).status).toBe(404);
      expect((await patch(s.otra.user.id)).status).toBe(404);
      expect((await patch(s.baja.id)).status).toBe(400);
      expect((await patch(s.lectura.id)).status).toBe(400);
      expect((await patch(s.soporte.id)).status).toBe(400);

      const lead = await prisma.baseClient.lead.findFirstOrThrow({ where: { id: s.lead.id } });
      expect(lead.assignedToUserId).toBe(s.gerente.id);
    });

    it('CP-1657: la edición del interesado no cambia el responsable', async () => {
      const s = await setup();
      const res = await http()
        .patch(`/api/leads/${s.lead.id}`)
        .set(as(s.a.accessToken))
        .send({ notes: 'nota', assignedToUserId: s.baja.id });
      expect(res.status).toBe(200);
      const lead = await prisma.baseClient.lead.findFirstOrThrow({ where: { id: s.lead.id } });
      expect(lead.assignedToUserId).toBe(s.ventas.id);
      expect(lead.notes).toBe('nota');
    });
  });

  // ─── Correo del equipo ───────────────────────────────

  describe('El correo del equipo no distingue mayúsculas ni espacios', () => {
    it('CP-1658: el registro lo guarda en minúsculas y no admite el mismo correo escrito distinto', async () => {
      const a = await registerUser(app, { email: ' Ada@Altas.Test ', password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
      expect(a.user.email).toBe('ada@altas.test');
      await http()
        .post('/api/auth/register')
        .send({ email: 'ADA@altas.test', password: 'Password123!', firstName: 'Otra', lastName: 'Ada' })
        .expect(409);
    });

    it('CP-1658: el ingreso acepta el correo con otras mayúsculas y con espacios', async () => {
      await admin('equipo@altas.test');
      for (const email of ['EQUIPO@altas.test', ' Equipo@Altas.Test ', 'equipo@altas.test']) {
        const res = await loginUser(app, email, 'Password123!');
        expect(res.user.email).toBe('equipo@altas.test');
      }
      await http().post('/api/auth/login').send({ email: 'equipo@altas.test', password: 'mala' }).expect(401);
    });

    it('CP-1658: una cuenta con el correo guardado en mayúsculas sigue pudiendo entrar', async () => {
      const a = await admin();
      await createUserDirect(prisma, a.user.tenantId, { email: 'Mixto@Altas.Test', password: 'Password123!' });
      const res = await loginUser(app, 'mixto@altas.test', 'Password123!');
      expect(res.user.email).toBe('Mixto@Altas.Test');
    });

    it('CP-1659: la invitación guarda el correo en minúsculas, entra por cualquier escritura y no repite una cuenta', async () => {
      const a = await admin();
      const invitacion = await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'Nueva.Persona@Altas.Test', role: UserRole.Ventas }).expect(201);
      expect(invitacion.body.email).toBe('nueva.persona@altas.test');

      await http()
        .post('/api/users/invite')
        .set(as(a.accessToken))
        .send({ email: 'NUEVA.PERSONA@altas.test', role: UserRole.Ventas })
        .expect(409);

      const aceptada = await http()
        .post('/api/users/accept-invitation')
        .send({ token: invitacion.body.token, password: 'Password123!', firstName: 'Nueva', lastName: 'Persona' })
        .expect(201);
      expect(aceptada.body.email).toBe('nueva.persona@altas.test');

      const res = await loginUser(app, 'NUEVA.persona@Altas.test', 'Password123!');
      expect(res.user.role).toBe(UserRole.Ventas);

      await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'Nueva.Persona@ALTAS.test', role: UserRole.Ventas }).expect(400);
    });
  });

  // ─── Portal ──────────────────────────────────────────

  describe('Portal del inquilino', () => {
    async function propiedad(token: string) {
      const res = await http()
        .post('/api/properties')
        .set(as(token))
        .send({
          title: 'Depto Palermo',
          type: PropertyType.Departamento,
          street: 'Av. Santa Fe',
          number: '1234',
          city: 'Buenos Aires',
          province: 'CABA',
          area: 65,
          rooms: 2,
          bedrooms: 1,
          bathrooms: 1,
          price: 100000,
          currency: 'USD',
        })
        .expect(201);
      return res.body;
    }

    async function persona(token: string, firstName: string, lastName: string, role: PersonRole, email: string) {
      const p = await http().post('/api/persons').set(as(token)).send({ firstName, lastName, email }).expect(201);
      await http().post(`/api/persons/${p.body.id}/roles`).set(as(token)).send({ role }).expect(201);
      return p.body;
    }

    async function conContrato(prefix: string, email = `${prefix}-inq@test.com`) {
      const staff = await registerUser(app, { email: `${prefix}-staff@test.com`, password: 'Password123!', firstName: 'Ada', lastName: 'Staff' });
      const property = await propiedad(staff.accessToken);
      const propietario = await persona(staff.accessToken, 'Carlos', 'Propietario', PersonRole.Propietario, `${prefix}-prop@test.com`);
      const inquilino = await persona(staff.accessToken, 'Ana', 'Inquilina', PersonRole.Inquilino, email);
      const contract = await http()
        .post('/api/contracts')
        .set(as(staff.accessToken))
        .send({
          propertyId: property.id,
          contractType: ContractType.Alquiler,
          status: ContractStatus.Activo,
          startDate: '2025-01-01T00:00:00.000Z',
          endDate: '2027-01-01T00:00:00.000Z',
          rentAmount: '150000.00',
          rentCurrency: 'ARS',
          depositAmount: '300000.00',
          depositCurrency: 'ARS',
          adjustmentType: AdjustmentType.IPC,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          notes: 'TESTIGO-NOTA-CONTRATO',
          persons: [
            { personId: propietario.id, role: PersonRole.Propietario },
            { personId: inquilino.id, role: PersonRole.Inquilino },
          ],
          guarantees: [],
        })
        .expect(201);
      const invitation = await createPortalInvitation(app, staff.accessToken, inquilino.id);
      await portalSetPassword(app, invitation.token, 'PortalPass123!');
      const login = await portalLogin(app, email, 'PortalPass123!');
      return { staff, property, propietario, inquilino, contract: contract.body, tokens: login.tokens, email };
    }

    const generar = (token: string, month: number, year = 2026) =>
      http().post('/api/liquidaciones/generate').set(as(token)).send({ month, year }).expect(201);

    // ── Renovación de la sesión ──

    it('CP-1660: la renovación devuelve la forma que el cliente del portal espera y rota el token', async () => {
      const s = await conContrato('ren');
      const res = await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }).expect(200);

      // El par nuevo va en cookies HttpOnly, no en el cuerpo.
      expect(res.body).toEqual({ refreshed: true });
      const nuevo = portalSessionTokens(res);
      expect(nuevo.refreshToken).not.toBe(s.tokens.refreshToken);

      // El token nuevo sirve de punta a punta.
      await http().get('/api/portal/contract').set(as(nuevo.accessToken)).expect(200);
      // Pasada la ventana de gracia, la reutilización del anterior corta toda la sesión.
      await prisma.baseClient.portalRefreshToken.updateMany({ where: { personId: s.inquilino.id, rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 60_000) } });
      await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }).expect(401);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: nuevo.refreshToken }).expect(401);
    });

    it('CP-1660: renovar con la credencial dada de baja o la persona eliminada falla', async () => {
      const s = await conContrato('ren-baja');
      await prisma.baseClient.portalCredential.update({ where: { personId: s.inquilino.id }, data: { isActive: false } });
      const res = await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken });
      expect(res.status).toBe(401);
    });

    // ── Liquidaciones ──

    it('CP-1661: el portal solo muestra las liquidaciones emitidas, con una lista cerrada de campos', async () => {
      const s = await conContrato('liq');
      const estados: [number, LiquidacionStatus, boolean][] = [
        [1, LiquidacionStatus.Borrador, false],
        [2, LiquidacionStatus.Revision, false],
        [3, LiquidacionStatus.Aprobada, false],
        [4, LiquidacionStatus.Enviada, true],
        [5, LiquidacionStatus.Vencida, true],
        [6, LiquidacionStatus.Pagada, true],
        [7, LiquidacionStatus.Anulada, false],
      ];
      const porEstado = new Map<string, string>();
      for (const [month, status] of estados) {
        await generar(s.staff.accessToken, month);
        const liq = await prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId: s.contract.id, period: new Date(Date.UTC(2026, month - 1, 1)) } });
        await prisma.baseClient.liquidacion.update({
          where: { id: liq.id },
          data: { status, notes: 'TESTIGO-NOTA-INTERNA', pdfUrl: 'TESTIGO-PDF-URL', receiptSeq: 900 + month, sentAt: status === LiquidacionStatus.Borrador ? null : new Date() },
        });
        await prisma.baseClient.liquidacionLineItem.updateMany({ where: { liquidacionId: liq.id }, data: { sourceType: 'TESTIGO-ORIGEN', sourceId: 'TESTIGO-ORIGEN-ID', description: 'Alquiler' } });
        porEstado.set(status, liq.id);
      }
      // Una anulada que nunca se envió no se muestra; una enviada y después anulada sí, como anulada.
      await generar(s.staff.accessToken, 8);
      const anuladaEnviada = await prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId: s.contract.id, period: new Date(Date.UTC(2026, 7, 1)) } });
      await prisma.baseClient.liquidacion.update({ where: { id: anuladaEnviada.id }, data: { status: LiquidacionStatus.Anulada, sentAt: new Date(), notes: 'TESTIGO-NOTA-INTERNA' } });
      await prisma.baseClient.liquidacion.update({ where: { id: porEstado.get(LiquidacionStatus.Anulada)! }, data: { sentAt: null } });

      const res = await http().get('/api/portal/liquidaciones?limit=50').set(as(s.tokens.accessToken)).expect(200);
      const vistos = res.body.items.map((i: any) => i.id).sort();
      const esperados = [
        porEstado.get(LiquidacionStatus.Enviada)!,
        porEstado.get(LiquidacionStatus.Vencida)!,
        porEstado.get(LiquidacionStatus.Pagada)!,
        anuladaEnviada.id,
      ].sort();
      expect(vistos).toEqual(esperados);
      expect(res.body.total).toBe(4);
      expect(res.body.totalPages).toBe(1);

      const json = JSON.stringify(res.body);
      for (const testigo of ['TESTIGO', 'pdfUrl', 'receiptSeq', 'lineItems', 'notes', 'tenantId', 'sourceId', 'sourceType', 'billAllocations']) {
        expect(json).not.toContain(testigo);
      }
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(['contract', 'currency', 'dueDate', 'id', 'paidAt', 'period', 'sentAt', 'status', 'total']);
        expect(Object.keys(item.contract).sort()).toEqual(['id', 'property']);
        expect(Object.keys(item.contract.property).sort()).toEqual(['city', 'id', 'number', 'street', 'title']);
      }
    });

    it('CP-1662: el PDF de una liquidación sin emitir o ajena responde 404, igual que una inexistente', async () => {
      const s = await conContrato('pdf');
      await generar(s.staff.accessToken, 3);
      const borrador = await prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId: s.contract.id } });

      for (const status of [LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Aprobada]) {
        await prisma.baseClient.liquidacion.update({ where: { id: borrador.id }, data: { status } });
        const res = await http().get(`/api/portal/liquidaciones/${borrador.id}/pdf`).set(as(s.tokens.accessToken));
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('LIQUIDACION_NOT_FOUND');
      }

      await prisma.baseClient.liquidacion.update({ where: { id: borrador.id }, data: { status: LiquidacionStatus.Enviada, sentAt: new Date() } });
      await http().get(`/api/portal/liquidaciones/${borrador.id}/pdf`).set(as(s.tokens.accessToken)).expect(200);

      // La de otro inquilino de la misma inmobiliaria: 404, no 403.
      const otro = await persona(s.staff.accessToken, 'Otro', 'Inquilino', PersonRole.Inquilino, 'otro-inq@test.com');
      const invitacion = await createPortalInvitation(app, s.staff.accessToken, otro.id);
      await portalSetPassword(app, invitacion.token, 'PortalPass123!');
      const ingreso = await portalLogin(app, 'otro-inq@test.com', 'PortalPass123!');
      const ajena = await http().get(`/api/portal/liquidaciones/${borrador.id}/pdf`).set(as(ingreso.tokens.accessToken));
      expect(ajena.status).toBe(404);
      expect(ajena.body.error).toBe('LIQUIDACION_NOT_FOUND');
      await http().get('/api/portal/liquidaciones/no-existe/pdf').set(as(s.tokens.accessToken)).expect(404);
    });

    it('CP-1663: ninguna respuesta del portal trae valores internos de la liquidación, del contrato ni de la persona', async () => {
      const s = await conContrato('cerrado');
      await generar(s.staff.accessToken, 3);
      const liq = await prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId: s.contract.id } });
      await prisma.baseClient.liquidacion.update({ where: { id: liq.id }, data: { status: LiquidacionStatus.Enviada, sentAt: new Date(), notes: 'TESTIGO-LIQ', pdfUrl: 'TESTIGO-PDF' } });
      await prisma.baseClient.contract.update({ where: { id: s.contract.id }, data: { notes: 'TESTIGO-CONTRATO' } });
      await prisma.baseClient.property.update({ where: { id: s.property.id }, data: { description: 'TESTIGO-PROPIEDAD' } });
      await rawPrisma().person.update({ where: { id: s.inquilino.id }, data: { notes: 'TESTIGO-PERSONA', cuit: CUIT, dni: '99887766' } });

      const auth = as(s.tokens.accessToken);
      const respuestas = [
        (await http().get('/api/portal/contract').set(auth).expect(200)).body,
        (await http().get('/api/portal/liquidaciones').set(auth).expect(200)).body,
        (await http().get('/api/portal/tickets').set(auth).expect(200)).body,
        (await http().get('/api/portal/categories').set(auth).expect(200)).body,
      ];
      const login = await http().post('/api/portal/auth/login').send({ email: s.email, password: 'PortalPass123!' }).expect(200);
      respuestas.push(login.body);
      const nueva = await http().post('/api/portal/auth/refresh').send({ refreshToken: portalSessionTokens(login).refreshToken }).expect(200);
      respuestas.push(nueva.body);

      for (const body of respuestas) {
        const json = JSON.stringify(body);
        for (const testigo of ['TESTIGO', 'passwordHash', '99887766', 'cuit', 'dni']) {
          expect(json).not.toContain(testigo);
        }
      }
      const contrato = respuestas[0][0];
      expect(Object.keys(contrato).sort()).toEqual([
        'adjustmentPeriod',
        'adjustmentType',
        'contractType',
        'endDate',
        'id',
        'lastAdjustmentDate',
        'nextAdjustmentDate',
        'property',
        'propertyId',
        'rentAmount',
        'rentCurrency',
        'startDate',
        'status',
      ]);
      expect(Object.keys(login.body.person).sort()).toEqual(['email', 'firstName', 'id', 'lastName', 'locale', 'tenantId']);
    });

    it('CP-1663: un contrato en borrador no se muestra al inquilino (sin otro contrato, no hay portal de inquilino: 403)', async () => {
      const s = await conContrato('borrador-contrato');
      await prisma.baseClient.contract.update({ where: { id: s.contract.id }, data: { status: ContractStatus.Borrador } });
      const res = await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(403);
      expect(res.body.error).toBe('PORTAL_ACCESS_DENIED');
    });

    // ── Credencial revalidada ──

    it('CP-1664: dar de baja la credencial corta el pedido siguiente, sin esperar los 15 minutos', async () => {
      const s = await conContrato('baja-cred');
      await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(200);

      await prisma.baseClient.portalCredential.update({ where: { personId: s.inquilino.id }, data: { isActive: false } });
      const res = await http().get('/api/portal/contract').set(as(s.tokens.accessToken));
      expect(res.status).toBe(401);
      await http().get('/api/portal/liquidaciones').set(as(s.tokens.accessToken)).expect(401);
      await http().get('/api/portal/tickets').set(as(s.tokens.accessToken)).expect(401);

      // Reactivarla vuelve a dejar pasar el mismo token.
      await prisma.baseClient.portalCredential.update({ where: { personId: s.inquilino.id }, data: { isActive: true } });
      await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(200);
    });

    it('CP-1664: una persona eliminada o una credencial borrada también cortan el pedido siguiente', async () => {
      const s = await conContrato('baja-persona');
      // Eliminada en forma lógica (ADR-0020): `deletedAt`, con `isActive` por la escritura doble.
      await rawPrisma().person.update({ where: { id: s.inquilino.id }, data: { isActive: false, deletedAt: new Date() } });
      await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(401);
      await rawPrisma().person.update({ where: { id: s.inquilino.id }, data: { isActive: true, deletedAt: null } });
      await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(200);

      await prisma.baseClient.portalCredential.delete({ where: { personId: s.inquilino.id } });
      await http().get('/api/portal/contract').set(as(s.tokens.accessToken)).expect(401);
    });

    it('CP-1664: el token del personal sigue sin servir en el portal y el del portal no sirve en el resto', async () => {
      const s = await conContrato('tipos');
      await http().get('/api/portal/contract').set(as(s.staff.accessToken)).expect(401);
      const res = await http().get('/api/persons').set(as(s.tokens.accessToken));
      expect([401, 403]).toContain(res.status);
    });

    // ── Correo del portal ──

    it('CP-1665: el ingreso al portal acepta el correo con otras mayúsculas y con espacios', async () => {
      const s = await conContrato('correo', 'Ana.Correo@Test.com');
      for (const email of ['ana.correo@test.com', 'ANA.CORREO@TEST.COM', '  Ana.Correo@Test.com ']) {
        const res = await http().post('/api/portal/auth/login').send({ email, password: 'PortalPass123!' });
        expect(res.status).toBe(200);
        expect(res.body.person.id).toBe(s.inquilino.id);
      }
      await http().post('/api/portal/auth/login').send({ email: 'ana.correo@test.com', password: 'mala' }).expect(401);
    });
  });

  // ─── Revisión: correo sin comodines y una cuenta por correo ───

  describe('El correo se compara por igualdad, no con comodines', () => {
    it('CP-1671: `_` y `%` no seleccionan otra cuenta en el ingreso del equipo', async () => {
      const a = await admin('base@altas.test');
      await createUserDirect(prisma, a.user.tenantId, { email: 'a.b@x.test', password: 'Password123!' });

      await http().post('/api/auth/login').send({ email: 'a_b@x.test', password: 'Password123!' }).expect(401);
      await http().post('/api/auth/login').send({ email: '%@x.test', password: 'Password123!' }).expect(401);
      await http().post('/api/auth/login').send({ email: 'A.B@X.test', password: 'Password123!' }).expect(200);
    });

    it('CP-1671: el restablecimiento no manda el enlace a otra persona por un comodín', async () => {
      const a = await admin('base2@altas.test');
      await createUserDirect(prisma, a.user.tenantId, { email: 'a.b@x.test' });
      const mail = app.get(CommonEmailService);
      jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
      const send = jest.spyOn(mail, 'sendEmail').mockResolvedValue({ id: 'm' } as any);
      const reset = app.get(PasswordResetService);

      await reset.requestByEmail({ email: 'a_b@x.test' });
      // `%` pasa la validación del correo; no debe elegir a nadie.
      await reset.requestByEmail({ email: '%@x.test' }).catch(() => undefined);
      expect(send).not.toHaveBeenCalled();
      await reset.requestByEmail({ email: 'A.B@x.test' });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].to).toBe('a.b@x.test');
      jest.restoreAllMocks();
    });

    it('CP-1671: invitar a a_b@x.test no choca con la cuenta a.b@x.test, y el registro tampoco', async () => {
      const a = await admin('base3@altas.test');
      await createUserDirect(prisma, a.user.tenantId, { email: 'a.b@x.test' });
      await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'a_b@x.test', role: UserRole.Ventas }).expect(201);
      await registerUser(app, { email: 'a_b@y.test', password: 'Password123!', firstName: 'A', lastName: 'B' });
      await http().post('/api/auth/register').send({ email: 'a%b@y.test', password: 'Password123!', firstName: 'A', lastName: 'B' }).expect(201);
    });

    it('CP-1671: `_` y `%` no seleccionan otra credencial del portal', async () => {
      const staff = await admin('portal-wild@altas.test');
      const p = await http().post('/api/persons').set(as(staff.accessToken)).send({ firstName: 'Ana', lastName: 'Punto', email: 'a.b@x.test' }).expect(201);
      const inv = await createPortalInvitation(app, staff.accessToken, p.body.id);
      await portalSetPassword(app, inv.token, 'PortalPass123!');
      await http().post('/api/portal/auth/login').send({ email: 'a_b@x.test', password: 'PortalPass123!' }).expect(401);
      await http().post('/api/portal/auth/login').send({ email: '%@x.test', password: 'PortalPass123!' }).expect(401);
      await http().post('/api/portal/auth/login').send({ email: 'A.B@x.test', password: 'PortalPass123!' }).expect(200);
    });
  });

  describe('Un correo, una cuenta', () => {
    it('CP-1672: invitar el correo de un usuario de otra inmobiliaria NO se rechaza ni dice nada (el control es al aceptar)', async () => {
      const a = await admin('uno@altas.test');
      const b = await registerUser(app, { email: 'dos@altas.test', password: 'Password123!', firstName: 'Bea', lastName: 'Dos' });
      const ajeno = await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'dos@altas.test', role: UserRole.Ventas });
      const libre = await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'libre@altas.test', role: UserRole.Ventas });
      // Quien invita no averigua qué correos tienen cuenta en otra inmobiliaria: la respuesta es la misma que con un correo libre.
      expect(ajeno.status).toBe(201);
      expect(libre.status).toBe(201);
      expect(Object.keys(ajeno.body).sort()).toEqual(Object.keys(libre.body).sort());
      // Dentro de la propia inmobiliaria sí se avisa: el Admin ve su equipo.
      const propio = await http().post('/api/users/invite').set(as(a.accessToken)).send({ email: 'uno@altas.test', role: UserRole.Ventas });
      expect(propio.status).toBe(400);
      expect(propio.body.error).toBe('USER_ALREADY_EXISTS');
      // Lo ve solo el invitado, al aceptar.
      const accept = await http()
        .post('/api/access/complete')
        .send({ token: ajeno.body.token, password: 'Password123!', firstName: 'Bea', lastName: 'Dos' });
      expect(accept.status).toBe(409);
      expect(accept.body.error).toBe('EMAIL_IN_USE');
      expect(await prisma.baseClient.user.count({ where: { tenantId: a.user.tenantId, email: 'dos@altas.test' } })).toBe(0);
      expect(b.user.tenantId).not.toBe(a.user.tenantId);
    });

    it('CP-1673: con dos cuentas con el mismo correo gana siempre la más antigua, en el ingreso y en el restablecimiento', async () => {
      const a = await admin('vieja@altas.test');
      const b = await registerUser(app, { email: 'otra@altas.test', password: 'Password123!', firstName: 'O', lastName: 'Tra' });
      const vieja = await createUserDirect(prisma, a.user.tenantId, { email: 'dup@altas.test', password: 'ClaveVieja123!' });
      await new Promise((r) => setTimeout(r, 20));
      await createUserDirect(prisma, b.user.tenantId, { email: 'DUP@altas.test', password: 'ClaveNueva123!' });

      const ok = await http().post('/api/auth/login').send({ email: 'dup@altas.test', password: 'ClaveVieja123!' }).expect(200);
      expect(ok.body.user.id).toBe(vieja.id);
      // Escribirlo igual que la cuenta nueva no la elige.
      await http().post('/api/auth/login').send({ email: 'DUP@altas.test', password: 'ClaveNueva123!' }).expect(401);
      await http().post('/api/auth/login').send({ email: 'DUP@altas.test', password: 'ClaveVieja123!' }).expect(200);

      const mail = app.get(CommonEmailService);
      jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
      jest.spyOn(mail, 'sendEmail').mockResolvedValue({ id: 'm' } as any);
      await app.get(PasswordResetService).requestByEmail({ email: 'DUP@altas.test' });
      const token = await prisma.baseClient.passwordResetToken.findFirstOrThrow({});
      expect(token.userId).toBe(vieja.id);
      jest.restoreAllMocks();
    });
  });

  describe('Editar una ficha con CUIT repetido de antes', () => {
    it('CP-1674: las dos fichas históricas se pueden editar en otros campos aunque el formulario mande el CUIT', async () => {
      const a = await admin();
      const t = a.user.tenantId as string;
      const una = await rawPrisma().person.create({ data: { tenantId: t, firstName: 'Una', lastName: 'Ficha', cuit: CUIT_SIN_GUIONES } });
      const otra = await rawPrisma().person.create({ data: { tenantId: t, firstName: 'Otra', lastName: 'Ficha', cuit: CUIT } });
      await indexLegacy();

      for (const [p, mandado] of [[una, CUIT], [otra, CUIT_SIN_GUIONES]] as const) {
        const res = await http().patch(`/api/persons/${p.id}`).set(as(a.accessToken)).send({ firstName: 'Editada', cuit: mandado }).expect(200);
        expect(res.body.firstName).toBe('Editada');
      }
      // Sin cambio de dígitos el CUIT guardado no se reescribe.
      expect((await prisma.baseClient.person.findFirstOrThrow({ where: { id: una.id } })).cuit).toBe(CUIT_SIN_GUIONES);
      // Cambiar los dígitos a los de otra ficha sigue chocando.
      const tercera = await http().post('/api/persons').set(as(a.accessToken)).send({ firstName: 'Ter', lastName: 'Cera', cuit: OTRO_CUIT }).expect(201);
      await http().patch(`/api/persons/${tercera.body.id}`).set(as(a.accessToken)).send({ cuit: CUIT }).expect(409);
    });

    it('CP-1674: lo mismo en la edición de un proveedor', async () => {
      const a = await admin();
      const t = a.user.tenantId as string;
      const prov = await http().post('/api/providers').set(as(a.accessToken)).send({ firstName: 'Pro', lastName: 'Veedor', rubros: ['Gas'], coverageZones: ['CABA'], cuit: CUIT }).expect(201);
      await rawPrisma().person.create({ data: { tenantId: t, firstName: 'Doble', lastName: 'Ficha', cuit: CUIT_SIN_GUIONES } });
      await indexLegacy();
      const res = await http().patch(`/api/providers/${prov.body.id}`).set(as(a.accessToken)).send({ lastName: 'Nuevo', cuit: CUIT_SIN_GUIONES }).expect(200);
      expect(res.body.lastName).toBe('Nuevo');
    });
  });

  describe('Importaciones: CUIT repetido por fila', () => {
    it('CP-1675: el CSV antiguo informa el repetido con un mensaje propio', async () => {
      const a = await admin();
      await rawPrisma().person.create({ data: { tenantId: a.user.tenantId, firstName: 'Ya', lastName: 'Existe', cuit: CUIT_SIN_GUIONES } });
      await indexLegacy();
      const csv = 'nombre,apellido,cuit\nCris,Repetida,20-12345678-6\n';
      const upload = await http().post('/api/import/upload').set(as(a.accessToken)).attach('file', Buffer.from(csv), 'personas.csv').expect(201);
      const res = await http()
        .post('/api/import/execute')
        .set(as(a.accessToken))
        .send({
          fileId: upload.body.fileId,
          entityType: 'person',
          columnMappings: [
            { sourceColumn: 'nombre', targetField: 'firstName' },
            { sourceColumn: 'apellido', targetField: 'lastName' },
            { sourceColumn: 'cuit', targetField: 'cuit' },
          ],
        })
        .expect(201);
      expect(res.body.skippedRows).toBe(1);
      expect(res.body.errors[0].field).toBe('cuit');
      expect(res.body.errors[0].message).not.toMatch(/prisma|constraint|invocation/i);
      expect(res.body.errors[0].message).toContain('CUIT');
    });
  });

  // ─── Portal: dos pestañas, anuladas y filtros ───

  describe('Portal: renovación desde dos pestañas', () => {
    async function ingreso(prefix: string) {
      const staff = await admin(`${prefix}@altas.test`);
      const p = await http().post('/api/persons').set(as(staff.accessToken)).send({ firstName: 'Ana', lastName: 'Tab', email: `${prefix}-inq@test.com` }).expect(201);
      const inv = await createPortalInvitation(app, staff.accessToken, p.body.id);
      await portalSetPassword(app, inv.token, 'PortalPass123!');
      const login = await portalLogin(app, `${prefix}-inq@test.com`, 'PortalPass123!');
      return { personId: p.body.id as string, tokens: login.tokens };
    }

    it('CP-1676: dos renovaciones a la vez con el mismo token dejan una sola rotación y ambas entran', async () => {
      const s = await ingreso('carrera');
      const [r1, r2] = await Promise.all([
        http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }),
        http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }),
      ]);
      expect([r1.status, r2.status]).toEqual([200, 200]);
      const t1 = portalSessionTokens(r1);
      const t2 = portalSessionTokens(r2);
      // La que pierde la carrera recibe un par propio: el del sucesor solo se guarda hasheado.
      expect(t1.refreshToken).not.toBe(t2.refreshToken);
      const original = await prisma.baseClient.portalRefreshToken.findFirstOrThrow({ where: { token: hashRefreshToken(s.tokens.refreshToken) } });
      expect(original.isRevoked).toBe(true);
      // Una sola rotación (la que ganó) y la sesión de la que perdió: dos sesiones nuevas vivas.
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: s.personId, isRevoked: false, createdAt: { gt: original.createdAt } } })).toBe(2);
      await http().get('/api/portal/contract').set(as(t2.accessToken)).expect(200);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: t1.refreshToken }).expect(200);
    });

    it('CP-1676: la segunda pestaña con el token ya rotado, dentro de la ventana, recibe el par nuevo; fuera de ella la reutilización revoca todo', async () => {
      const s = await ingreso('ventana');
      const primera = await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }).expect(200);
      const segunda = await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }).expect(200);
      expect(portalSessionTokens(segunda).refreshToken).not.toBe(portalSessionTokens(primera).refreshToken);

      await prisma.baseClient.portalRefreshToken.updateMany({ where: { personId: s.personId, rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 60_000) } });
      const reuso = await http().post('/api/portal/auth/refresh').send({ refreshToken: s.tokens.refreshToken }).expect(401);
      expect(reuso.body.error).toBe('TOKEN_REVOKED');
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: s.personId, isRevoked: false } })).toBe(0);
    });
  });

  describe('Portal: liquidaciones anuladas y contratos inactivos', () => {
    async function conLiquidacion(prefix: string) {
      const staff = await registerUser(app, { email: `${prefix}-staff@test.com`, password: 'Password123!', firstName: 'Ada', lastName: 'Staff' });
      const prop = await http().post('/api/properties').set(as(staff.accessToken)).send({ title: 'Depto', type: PropertyType.Departamento, street: 'Calle', number: '1', city: 'CABA', province: 'CABA' }).expect(201);
      const dueno = await http().post('/api/persons').set(as(staff.accessToken)).send({ firstName: 'Du', lastName: 'Eno', email: `${prefix}-d@test.com` }).expect(201);
      await http().post(`/api/persons/${dueno.body.id}/roles`).set(as(staff.accessToken)).send({ role: PersonRole.Propietario }).expect(201);
      const inq = await http().post('/api/persons').set(as(staff.accessToken)).send({ firstName: 'In', lastName: 'Quilino', email: `${prefix}-i@test.com` }).expect(201);
      await http().post(`/api/persons/${inq.body.id}/roles`).set(as(staff.accessToken)).send({ role: PersonRole.Inquilino }).expect(201);
      const contract = await http()
        .post('/api/contracts')
        .set(as(staff.accessToken))
        .send({
          propertyId: prop.body.id,
          contractType: ContractType.Alquiler,
          status: ContractStatus.Activo,
          startDate: '2025-01-01T00:00:00.000Z',
          endDate: '2027-01-01T00:00:00.000Z',
          rentAmount: '150000.00',
          rentCurrency: 'ARS',
          depositAmount: '300000.00',
          depositCurrency: 'ARS',
          adjustmentType: AdjustmentType.IPC,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          persons: [{ personId: dueno.body.id, role: PersonRole.Propietario }, { personId: inq.body.id, role: PersonRole.Inquilino }],
          guarantees: [],
        })
        .expect(201);
      const inv = await createPortalInvitation(app, staff.accessToken, inq.body.id);
      await portalSetPassword(app, inv.token, 'PortalPass123!');
      const login = await portalLogin(app, `${prefix}-i@test.com`, 'PortalPass123!');
      await http().post('/api/liquidaciones/generate').set(as(staff.accessToken)).send({ month: 3, year: 2026 }).expect(201);
      const liq = await prisma.baseClient.liquidacion.findFirstOrThrow({ where: { contractId: contract.body.id } });
      return { staff, contract: contract.body, token: login.tokens.accessToken, liq };
    }

    it('CP-1677: el PDF de una liquidación anulada responde 404 aunque se siga listando como anulada', async () => {
      const s = await conLiquidacion('anulada');
      await prisma.baseClient.liquidacion.update({ where: { id: s.liq.id }, data: { status: LiquidacionStatus.Anulada, sentAt: new Date() } });
      const lista = await http().get('/api/portal/liquidaciones').set(as(s.token)).expect(200);
      expect(lista.body.items.map((i: any) => i.status)).toEqual([LiquidacionStatus.Anulada]);
      const pdf = await http().get(`/api/portal/liquidaciones/${s.liq.id}/pdf`).set(as(s.token));
      expect(pdf.status).toBe(404);
      expect(pdf.body.error).toBe('LIQUIDACION_NOT_FOUND');
    });

    it('CP-1678: un contrato cerrado se ve mientras tenga liquidaciones sin pagar o emitidas en los últimos 60 días; después no, y uno en borrador nunca', async () => {
      const s = await conLiquidacion('inactivo');
      await prisma.baseClient.liquidacion.update({ where: { id: s.liq.id }, data: { status: LiquidacionStatus.Enviada, sentAt: new Date() } });
      expect((await http().get('/api/portal/liquidaciones').set(as(s.token)).expect(200)).body.total).toBe(1);

      // Cerrado (por ejemplo, con la entrega registrada): el último mes sigue a la vista para verlo y pagarlo.
      await prisma.baseClient.contract.update({ where: { id: s.contract.id }, data: { isActive: false, status: ContractStatus.Vencido, closedAt: new Date() } });
      expect((await http().get('/api/portal/contract').set(as(s.token)).expect(200)).body.map((c: any) => c.id)).toEqual([s.contract.id]);
      expect((await http().get('/api/portal/liquidaciones').set(as(s.token)).expect(200)).body.total).toBe(1);

      // Pagada y emitida hace más de 60 días: ya no hay nada que ver ni pagar.
      await prisma.baseClient.liquidacion.update({
        where: { id: s.liq.id },
        data: { status: LiquidacionStatus.Pagada, sentAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000), paidAt: new Date() },
      });
      expect((await http().get('/api/portal/contract').set(as(s.token)).expect(200)).body).toEqual([]);
      expect((await http().get('/api/portal/liquidaciones').set(as(s.token)).expect(200)).body.total).toBe(0);

      await prisma.baseClient.contract.update({ where: { id: s.contract.id }, data: { isActive: true, status: ContractStatus.Borrador, closedAt: null } });
      expect((await http().get('/api/portal/liquidaciones').set(as(s.token)).expect(403)).body.error).toBe('PORTAL_ACCESS_DENIED');
    });
  });
});
