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
import { LeadSource, UserRole } from '@realfy/shared';

const PASSWORD = 'Password123!';

/**
 * Comercial, configuración y acceso: identificador del micrositio, CUIT de la inmobiliaria, usuarios
 * asignables a un interesado, plantillas de correo para quien envía, tablero del embudo, plantillas de
 * contrato iniciales y filtros de la auditoría.
 */
describe('Comercial y configuración (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let savedMode: string | undefined;

  beforeAll(async () => {
    savedMode = process.env.MESSAGING_MODE;
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    if (savedMode === undefined) delete process.env.MESSAGING_MODE;
    else process.env.MESSAGING_MODE = savedMode;
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    delete process.env.MESSAGING_MODE;
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);
  const patch = (token: string, path: string, body: object = {}) => http().patch(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string, firstName = 'Admin') {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName, lastName: 'Prueba' });
    const tenantId = admin.user.tenantId as string;
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    const userIds = { [UserRole.Admin]: admin.user.id } as Record<UserRole, string>;
    for (const role of [UserRole.Gerente, UserRole.Ventas, UserRole.Soporte, UserRole.Marketing, UserRole.Lectura]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      const u = await createUserDirect(prisma, tenantId, { email, password: PASSWORD, role, firstName: role, lastName: 'Prueba' });
      userIds[role] = u.id;
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId, tokens, userIds, token: tokens[UserRole.Admin] };
  }

  async function newLead(token: string, over: Record<string, unknown> = {}) {
    const pipelines = (await get(token, '/pipelines').expect(200)).body as { id: string; type: string; stages: { id: string }[] }[];
    const pipeline = pipelines.find((p) => p.type === 'Alquiler') ?? pipelines[0];
    const res = await post(token, '/leads', {
      firstName: 'Lead',
      lastName: 'Persona',
      email: `lead-${Math.random().toString(36).slice(2)}@correo.test`,
      pipelineId: pipeline.id,
      source: LeadSource.WebInquiry,
      ...over,
    }).expect(201);
    return { lead: res.body, pipeline };
  }

  describe('micrositio y datos de la inmobiliaria', () => {
    it('CP-2170 — registrar una inmobiliaria le asigna un identificador único para el micrositio y las siguientes no lo repiten', async () => {
      const a = await agency('slug-a', 'Marta');
      const b = await agency('slug-b', 'Marta');
      const tenantA = (await get(a.token, '/tenants/me').expect(200)).body;
      const tenantB = (await get(b.token, '/tenants/me').expect(200)).body;
      expect(tenantA.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(tenantB.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(tenantB.slug).not.toBe(tenantA.slug);
      // El micrositio ya responde con ese identificador, sin haber pasado por Configuración.
      await http().get(`/api/public/${tenantA.slug}`).expect(200);
    });

    it('CP-2171 — Configuración cambia el identificador: valida el formato, no admite uno repetido y la dirección vieja deja de responder', async () => {
      const a = await agency('slug-c');
      const b = await agency('slug-d');
      const before = (await get(a.token, '/tenants/me').expect(200)).body;
      for (const bad of ['Mayúsculas', 'con espacios', 'ab', '-guion', 'doble--guion']) {
        await patch(a.token, `/tenants/${a.tenantId}`, { slug: bad }).expect(400);
      }
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'mi-inmobiliaria' }).expect(200);
      await patch(b.token, `/tenants/${b.tenantId}`, { slug: 'mi-inmobiliaria' }).expect(409);
      await http().get('/api/public/mi-inmobiliaria').expect(200);
      await http().get(`/api/public/${before.slug}`).expect(404);
    });

    it('CP-2173 — una inmobiliaria registrada no tiene un CUIT inventado', async () => {
      const a = await agency('cuit-a');
      const tenant = (await get(a.token, '/tenants/me').expect(200)).body;
      expect(tenant.cuit).toBeNull();
    });

    it('CP-2174 — el CUIT se carga y se corrige con el dígito verificador validado, y se puede borrar', async () => {
      const a = await agency('cuit-b');
      await patch(a.token, `/tenants/${a.tenantId}`, { cuit: '30-12345678-0' }).expect(400);
      await patch(a.token, `/tenants/${a.tenantId}`, { cuit: '12345' }).expect(400);
      const ok = await patch(a.token, `/tenants/${a.tenantId}`, { cuit: '30-71234567-1' }).expect(200);
      expect(ok.body.cuit).toBe('30-71234567-1');
      const cleared = await patch(a.token, `/tenants/${a.tenantId}`, { cuit: '' }).expect(200);
      expect(cleared.body.cuit).toBeNull();
      // El resto de los datos sigue editable y el logo se puede quitar.
      await patch(a.token, `/tenants/${a.tenantId}`, { logoUrl: 'https://ejemplo.invalid/logo.png' }).expect(200);
      expect((await patch(a.token, `/tenants/${a.tenantId}`, { logoUrl: '' }).expect(200)).body.logoUrl).toBeNull();
    });

    it('CP-2193 — el registro crea las plantillas de contrato predeterminadas y cargarlas de nuevo no las repite', async () => {
      const a = await agency('tpl-a');
      const list = (await get(a.token, '/contract-templates?limit=100').expect(200)).body;
      expect(list.total).toBeGreaterThanOrEqual(3);
      expect(list.items.every((t: { isDefault: boolean }) => t.isDefault)).toBe(true);
      const again = await post(a.token, '/contract-templates/seed-defaults').expect(201);
      expect(again.body).toEqual([]);
    });
  });

  describe('usuarios asignables a un interesado', () => {
    it('CP-2177 — Ventas, Gerente y Admin ven a los usuarios activos que gestionan interesados (id, nombre y rol, sin correo); el resto recibe 403', async () => {
      const a = await agency('asig-a');
      await prisma.baseClient.user.update({ where: { id: a.userIds[UserRole.Gerente] }, data: { isActive: false } });
      const res = await get(a.tokens[UserRole.Ventas], '/leads/assignable-users').expect(200);
      const roles = res.body.map((u: { role: string }) => u.role).sort();
      expect(roles).toEqual([UserRole.Admin, UserRole.Ventas].sort());
      for (const u of res.body) expect(Object.keys(u).sort()).toEqual(['firstName', 'id', 'lastName', 'role']);
      for (const role of [UserRole.Soporte, UserRole.Marketing, UserRole.Lectura]) {
        await get(a.tokens[role], '/leads/assignable-users').expect(403);
      }
      // Ventas puede reasignar con lo que la lista le muestra, aunque `GET /users` le responda 403.
      await get(a.tokens[UserRole.Ventas], '/users').expect(403);
      const { lead } = await newLead(a.token);
      await patch(a.tokens[UserRole.Ventas], `/leads/${lead.id}/assign`, { assignedToUserId: a.userIds[UserRole.Ventas] }).expect(200);
    });

    it('CP-2178 — la lista de otra inmobiliaria no se mezcla', async () => {
      const a = await agency('asig-b');
      const b = await agency('asig-c');
      const res = await get(a.tokens[UserRole.Ventas], '/leads/assignable-users').expect(200);
      const idsB = Object.values(b.userIds);
      expect(res.body.some((u: { id: string }) => idsB.includes(u.id))).toBe(false);
    });
  });

  describe('plantillas de correo y envío', () => {
    it('CP-2179 — Ventas lee solo las plantillas activas para enviar y no las administra; Marketing y gestión ven todas', async () => {
      const a = await agency('mail-a');
      const active = (await post(a.token, '/email-templates', { name: 'Bienvenida', subject: 'Hola {{nombre}}', body: '<p>Hola</p>' }).expect(201)).body;
      await post(a.token, '/email-templates', { name: 'Vieja', subject: 'Vieja', body: '<p>Vieja</p>', isActive: false }).expect(201);

      const ventas = await get(a.tokens[UserRole.Ventas], '/email-templates?limit=100').expect(200);
      expect(ventas.body.items.map((t: { id: string }) => t.id)).toEqual([active.id]);
      // Aunque pida las inactivas, Ventas no las recibe.
      const forced = await get(a.tokens[UserRole.Ventas], '/email-templates?isActive=false').expect(200);
      expect(forced.body.total).toBe(1);
      const marketing = await get(a.tokens[UserRole.Marketing], '/email-templates?limit=100').expect(200);
      expect(marketing.body.total).toBe(2);

      await post(a.tokens[UserRole.Ventas], '/email-templates', { name: 'X', subject: 'X', body: 'X' }).expect(403);
      await patch(a.tokens[UserRole.Ventas], `/email-templates/${active.id}`, { name: 'Y' }).expect(403);
      await get(a.tokens[UserRole.Soporte], '/email-templates').expect(403);
      await get(a.tokens[UserRole.Lectura], '/email-templates').expect(403);
    });
  });

  describe('interesados y tablero del embudo', () => {
    it('CP-2183 — el listado de interesados incluye la propiedad de interés (id y título)', async () => {
      const a = await agency('kan-a');
      const property = (
        await post(a.token, '/properties', {
          title: 'Depto luminoso',
          type: 'Departamento',
          street: 'Calle Falsa',
          number: '123',
          city: 'Ciudad Demo',
          province: 'CABA',
        }).expect(201)
      ).body;
      const { lead } = await newLead(a.token, { propertyId: property.id });
      const list = (await get(a.token, '/leads').expect(200)).body;
      const row = list.items.find((l: { id: string }) => l.id === lead.id);
      expect(row.property).toEqual({ id: property.id, title: 'Depto luminoso' });
    });

    it('CP-2187 — un interesado convertido o perdido no se mueve de etapa (409) y el filtro por varios estados deja afuera a los cerrados', async () => {
      const a = await agency('kan-b');
      const open = await newLead(a.token);
      const lost = await newLead(a.token);
      const converted = await newLead(a.token);
      await post(a.token, `/leads/${lost.lead.id}/lose`, { lostReason: 'Eligió otra propiedad' }).expect(200);
      await post(a.token, `/leads/${converted.lead.id}/convert`, { targetRole: 'Inquilino' }).expect(200);

      const stages = open.pipeline.stages as { id: string }[];
      const target = stages.find((s) => s.id !== open.lead.currentStageId) ?? stages[0];
      await patch(a.token, `/leads/${open.lead.id}/stage`, { newStageId: target.id }).expect(200);
      for (const closed of [lost, converted]) {
        const res = await patch(a.token, `/leads/${closed.lead.id}/stage`, { newStageId: target.id }).expect(409);
        expect(res.body.error).toBe('LEAD_NOT_OPEN');
      }

      const board = (await get(a.token, '/leads?status=Nuevo,Contactado,Calificado&limit=100').expect(200)).body;
      expect(board.items.map((l: { id: string }) => l.id)).toEqual([open.lead.id]);
    });

    it('CP-2191 — el presupuesto se carga y se corrige como texto decimal, con dos decimales, y se puede quitar', async () => {
      const a = await agency('kan-c');
      const { lead } = await newLead(a.token, { budget: '150000.50', budgetCurrency: 'USD' });
      expect(Number(lead.budget)).toBe(150000.5);
      const edited = (await patch(a.token, `/leads/${lead.id}`, { budget: '99.90', notes: 'Prefiere planta baja' }).expect(200)).body;
      expect(Number(edited.budget)).toBe(99.9);
      expect(edited.notes).toBe('Prefiere planta baja');
      await patch(a.token, `/leads/${lead.id}`, { budget: '1,5' }).expect(400);
      await patch(a.token, `/leads/${lead.id}`, { budget: '0' }).expect(400);
      expect((await patch(a.token, `/leads/${lead.id}`, { budget: null }).expect(200)).body.budget).toBeNull();
    });
  });

  describe('auditoría de solo lectura', () => {
    it('CP-2201 — filtra por entidad, acción, persona y fechas, informa las entidades con registros y solo la ven Admin y Gerente', async () => {
      const a = await agency('aud-a');
      await newLead(a.token);
      await patch(a.token, `/tenants/${a.tenantId}`, { name: 'Nuevo nombre' }).expect(200);

      const all = (await get(a.token, '/audit-logs?limit=100').expect(200)).body;
      expect(all.total).toBeGreaterThan(1);

      const entities = (await get(a.token, '/audit-logs/entities').expect(200)).body as string[];
      expect(entities).toEqual(expect.arrayContaining(['Lead', 'Tenant']));

      const creates = (await get(a.token, '/audit-logs?action=CREATE&entity=Lead').expect(200)).body;
      expect(creates.items.length).toBeGreaterThan(0);
      expect(creates.items.every((i: { action: string; entity: string }) => i.action === 'CREATE' && i.entity === 'Lead')).toBe(true);
      const updates = (await get(a.token, '/audit-logs?action=UPDATE').expect(200)).body;
      expect(updates.items.every((i: { action: string }) => i.action === 'UPDATE')).toBe(true);

      const mine = (await get(a.token, `/audit-logs?userId=${a.userIds[UserRole.Admin]}&limit=100`).expect(200)).body;
      expect(mine.total).toBe(all.total);
      const nobody = (await get(a.token, `/audit-logs?userId=${a.userIds[UserRole.Ventas]}`).expect(200)).body;
      expect(nobody.total).toBe(0);

      const today = new Date().toISOString().slice(0, 10);
      expect((await get(a.token, `/audit-logs?from=${today}&to=${today}`).expect(200)).body.total).toBe(all.total);
      expect((await get(a.token, '/audit-logs?from=2000-01-01&to=2000-01-31').expect(200)).body.total).toBe(0);

      await get(a.token, '/audit-logs?action=BORRAR').expect(400);
      await get(a.token, '/audit-logs?userId=no-es-un-id').expect(400);
      await get(a.token, '/audit-logs?from=ayer').expect(400);

      await get(a.tokens[UserRole.Gerente], '/audit-logs').expect(200);
      for (const role of [UserRole.Ventas, UserRole.Soporte, UserRole.Marketing, UserRole.Lectura]) {
        await get(a.tokens[role], '/audit-logs').expect(403);
        await get(a.tokens[role], '/audit-logs/entities').expect(403);
      }
    });

    it('CP-2202 — el registro de otra inmobiliaria no se ve', async () => {
      const a = await agency('aud-b');
      const b = await agency('aud-c');
      await newLead(a.token);
      const res = (await get(b.token, '/audit-logs?entity=Lead&limit=100').expect(200)).body;
      expect(res.total).toBe(0);
    });
  });
});
