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
import { LeadSource, UserRole, todayIsoInAR } from '@realfy/shared';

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

  /** Pasan más de 24 horas desde el último cambio de identificador. */
  const ageSlugChange = (tenantId: string) =>
    prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { slugChangedAt: new Date(Date.now() - 25 * 3_600_000) } });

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
    it('CP-2170 — registrar una inmobiliaria le asigna un identificador con sufijo aleatorio, sin exponer a quien se registró ni el id interno', async () => {
      const a = await agency('slug-a', 'Marta');
      const b = await agency('slug-b', 'Marta');
      const tenantA = (await get(a.token, '/tenants/me').expect(200)).body;
      const tenantB = (await get(b.token, '/tenants/me').expect(200)).body;
      for (const t of [tenantA, tenantB]) expect(t.slug).toMatch(/^mi-inmobiliaria-[a-hjkmnp-z2-9]{5}$/);
      expect(tenantB.slug).not.toBe(tenantA.slug);
      // El nombre inicial es neutro: no lleva el de la persona que se registró.
      expect(tenantA.name).toBe('Mi inmobiliaria');
      // El micrositio ya responde con ese identificador y no entrega el id interno de la inmobiliaria.
      const profile = (await http().get(`/api/public/${tenantA.slug}`).expect(200)).body;
      expect(profile).toMatchObject({ slug: tenantA.slug, name: 'Mi inmobiliaria' });
      expect(profile).not.toHaveProperty('id');
      expect(JSON.stringify(profile)).not.toContain('Marta');
    });

    it('CP-2226 — varios registros a la vez terminan todos bien, cada uno con su identificador', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          http().post('/api/auth/register').send({ email: `par-${i}@carrera.test`, password: PASSWORD, firstName: 'Ana', lastName: 'Prueba' }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
      const slugs = await prisma.baseClient.tenant.findMany({ select: { slug: true } });
      expect(new Set(slugs.map((t) => t.slug)).size).toBe(6);
    });

    it('CP-2171 — Configuración cambia el identificador: valida el formato y no admite uno repetido', async () => {
      const a = await agency('slug-c');
      const b = await agency('slug-d');
      for (const bad of ['Mayúsculas', 'con espacios', 'ab', '-guion', 'doble--guion']) {
        await patch(a.token, `/tenants/${a.tenantId}`, { slug: bad }).expect(400);
      }
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'mi-inmobiliaria' }).expect(200);
      const taken = await patch(b.token, `/tenants/${b.tenantId}`, { slug: 'mi-inmobiliaria' }).expect(409);
      expect(taken.body.error).toBe('SLUG_ALREADY_TAKEN');
      await http().get('/api/public/mi-inmobiliaria').expect(200);
    });

    it('CP-2224 — un identificador que una inmobiliaria usó alguna vez no se le asigna a otra, y los anteriores siguen resolviendo a su dueña', async () => {
      const a = await agency('slug-h');
      const b = await agency('slug-i');
      const original = (await get(a.token, '/tenants/me').expect(200)).body.slug as string;
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'nuevo-de-a' }).expect(200);

      // El anterior quedó libre pero es de A: B no lo puede tomar.
      const res = await patch(b.token, `/tenants/${b.tenantId}`, { slug: original }).expect(409);
      expect(res.body.error).toBe('SLUG_ALREADY_TAKEN');
      expect((await get(b.token, '/tenants/me').expect(200)).body.slug).not.toBe(original);

      // El enlace viejo sigue llegando a A, con su identificador vigente para redirigir.
      const viaOld = (await http().get(`/api/public/${original}`).expect(200)).body;
      expect(viaOld.slug).toBe('nuevo-de-a');
      await http().get(`/api/public/${original}/properties`).expect(200);

      // A sí puede volver a uno suyo (pasadas las 24 horas del cambio anterior).
      await ageSlugChange(a.tenantId);
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: original }).expect(200);
      expect((await get(a.token, '/tenants/me').expect(200)).body.slug).toBe(original);
      expect((await http().get('/api/public/nuevo-de-a').expect(200)).body.slug).toBe(original);
    });

    it('CP-2224 — dos inmobiliarias que piden el mismo identificador a la vez: una gana y la otra recibe SLUG_ALREADY_TAKEN', async () => {
      const a = await agency('slug-j');
      const b = await agency('slug-k');
      const [ra, rb] = await Promise.all([
        patch(a.token, `/tenants/${a.tenantId}`, { slug: 'carrera-de-slug' }),
        patch(b.token, `/tenants/${b.tenantId}`, { slug: 'carrera-de-slug' }),
      ]);
      expect([ra.status, rb.status].sort()).toEqual([200, 409]);
      const loser = ra.status === 409 ? ra : rb;
      expect(loser.body.error).toBe('SLUG_ALREADY_TAKEN');
    });

    it('CP-2246 — un identificador reservado de la plataforma no se puede pedir', async () => {
      const a = await agency('slug-r');
      for (const reserved of ['www', 'app', 'api', 'demo', 'admin', 'sitios', 'soporte', 'realfy']) {
        const res = await patch(a.token, `/tenants/${a.tenantId}`, { slug: reserved }).expect(400);
        expect(res.body.error).toBe('SLUG_RESERVED');
      }
      expect(await prisma.baseClient.tenantSlug.count({ where: { tenantId: a.tenantId, slug: { in: ['www', 'app', 'api'] } } })).toBe(0);
    });

    it('CP-2247 — un cambio de identificador cada 24 horas: el segundo seguido da 409 con un mensaje claro', async () => {
      const a = await agency('slug-t');
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'primer-cambio' }).expect(200);
      const soon = await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'segundo-cambio' }).expect(409);
      expect(soon.body.error).toBe('SLUG_CHANGE_TOO_SOON');
      expect(soon.body.message).toMatch(/24 hours/);
      // Repetir el vigente no es un cambio y no cuenta.
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'primer-cambio', name: 'Otro nombre' }).expect(200);
      await ageSlugChange(a.tenantId);
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'segundo-cambio' }).expect(200);
    });

    it('CP-2248 — como máximo 5 identificadores anteriores por inmobiliaria', async () => {
      const a = await agency('slug-m');
      for (let i = 1; i <= 5; i++) {
        await patch(a.token, `/tenants/${a.tenantId}`, { slug: `historial-${i}` }).expect(200);
        await ageSlugChange(a.tenantId);
      }
      // Con 5 anteriores (el de registro y 4 más) y el vigente, uno nuevo no entra.
      const limit = await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'historial-6' }).expect(409);
      expect(limit.body.error).toBe('SLUG_HISTORY_LIMIT');
      // Volver a uno anterior propio no suma una fila y sigue permitido.
      await patch(a.token, `/tenants/${a.tenantId}`, { slug: 'historial-2' }).expect(200);
    });

    it('CP-2261 — dos cambios simultáneos de identificador de la misma inmobiliaria: uno pasa y el otro recibe 409 SLUG_CHANGE_TOO_SOON', async () => {
      const a = await agency('slug-q');
      for (let round = 0; round < 3; round++) {
        await ageSlugChange(a.tenantId);
        const [r1, r2] = await Promise.all([
          patch(a.token, `/tenants/${a.tenantId}`, { slug: `simultaneo-${round}-uno` }),
          patch(a.token, `/tenants/${a.tenantId}`, { slug: `simultaneo-${round}-dos` }),
        ]);
        expect([r1.status, r2.status].sort()).toEqual([200, 409]);
        expect((r1.status === 409 ? r1 : r2).body.error).toBe('SLUG_CHANGE_TOO_SOON');
      }
      // Cada ronda sumó exactamente una fila al historial (la del que ganó).
      expect(await prisma.baseClient.tenantSlug.count({ where: { tenantId: a.tenantId } })).toBe(4);
    });

    it('CP-2243 — POST /tenants ya no existe: las inmobiliarias se crean solo al registrarse', async () => {
      await http().post('/api/tenants').send({ name: 'Intrusa', slug: 'intrusa', cuit: '30-71234567-4', province: 'CABA' }).expect(404);
    });

    it('CP-2173 — una inmobiliaria registrada no tiene un CUIT inventado', async () => {
      const a = await agency('cuit-a');
      const tenant = (await get(a.token, '/tenants/me').expect(200)).body;
      expect(tenant.cuit).toBeNull();
    });

    it('CP-2223 — la migración deja en nulo los CUIT provisorios y la pantalla no los trata como cargados', async () => {
      const a = await agency('cuit-d');
      // Un registro anterior dejaba `00-NNNNNNNN-0`; la verificación de ensayo cubre la migración, acá el valor actual.
      expect((await get(a.token, '/tenants/me').expect(200)).body.cuit).toBeNull();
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
      for (const u of res.body) expect(Object.keys(u).sort()).toEqual(['firstName', 'id', 'lastName', 'role', 'roles']);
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
      expect(row.property).toMatchObject({ id: property.id, title: 'Depto luminoso' });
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

  describe('interesados: escrituras condicionales y validaciones', () => {
    it('CP-2227 — una conversión y una pérdida simultáneas: pasa una sola y el interesado queda coherente', async () => {
      const a = await agency('cond-a');
      const { lead } = await newLead(a.token);
      const [convert, lose] = await Promise.all([
        post(a.token, `/leads/${lead.id}/convert`, { targetRole: 'Inquilino' }),
        post(a.token, `/leads/${lead.id}/lose`, { lostReason: 'Se fue' }),
      ]);
      expect([convert.status, lose.status].sort()).toEqual([200, 409]);
      const final = (await get(a.token, `/leads/${lead.id}`).expect(200)).body;
      if (convert.status === 200) {
        expect(final.status).toBe('Convertido');
        expect(final.lostReason).toBeNull();
        const roles = await prisma.baseClient.personRoleAssignment.count({ where: { personId: lead.personId, role: 'Inquilino' } });
        expect(roles).toBe(1);
      } else {
        expect(final.status).toBe('Perdido');
        const roles = await prisma.baseClient.personRoleAssignment.count({ where: { personId: lead.personId, role: 'Inquilino' } });
        expect(roles).toBe(0);
      }
    });

    it('CP-2227 — dos conversiones a la vez: una sola crea el rol y la otra recibe 409', async () => {
      const a = await agency('cond-b');
      const { lead } = await newLead(a.token);
      const results = await Promise.all([
        post(a.token, `/leads/${lead.id}/convert`, { targetRole: 'Comprador' }),
        post(a.token, `/leads/${lead.id}/convert`, { targetRole: 'Comprador' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('CP-2228 — reasignar valida al destino: de otra inmobiliaria 404, inactivo o sin rol comercial 400, con el código de cada caso', async () => {
      const a = await agency('asg-a');
      const b = await agency('asg-b');
      const { lead } = await newLead(a.token);
      const other = await patch(a.token, `/leads/${lead.id}/assign`, { assignedToUserId: b.userIds[UserRole.Ventas] }).expect(404);
      expect(other.body.error).toBe('USER_NOT_FOUND');
      for (const target of [a.userIds[UserRole.Soporte], a.userIds[UserRole.Lectura]]) {
        const res = await patch(a.token, `/leads/${lead.id}/assign`, { assignedToUserId: target }).expect(400);
        expect(res.body.error).toBe('USER_CANNOT_MANAGE_LEADS');
      }
      await prisma.baseClient.user.update({ where: { id: a.userIds[UserRole.Gerente] }, data: { isActive: false } });
      const inactive = await patch(a.token, `/leads/${lead.id}/assign`, { assignedToUserId: a.userIds[UserRole.Gerente] }).expect(400);
      expect(inactive.body.error).toBe('USER_INACTIVE');
      await patch(a.token, `/leads/${lead.id}/assign`, { assignedToUserId: a.userIds[UserRole.Ventas] }).expect(200);
      // También al crearlo con un responsable de otra inmobiliaria.
      const pipelines = (await get(a.token, '/pipelines').expect(200)).body;
      await post(a.token, '/leads', {
        firstName: 'X',
        lastName: 'Y',
        email: 'xy@correo.test',
        pipelineId: pipelines[0].id,
        source: LeadSource.WebInquiry,
        assignedToUserId: b.userIds[UserRole.Ventas],
      }).expect(404);
    });

    it('CP-2229 — el presupuesto tiene tope (13 enteros y 2 decimales): un valor mayor da 400 y no un 500', async () => {
      const a = await agency('bud-a');
      const { lead } = await newLead(a.token);
      for (const budget of ['99999999999999.99', '1e20', 99999999999999.99]) {
        await patch(a.token, `/leads/${lead.id}`, { budget }).expect(400);
      }
      const ok = await patch(a.token, `/leads/${lead.id}`, { budget: '9999999999999.99' }).expect(200);
      expect(Number(ok.body.budget)).toBe(9999999999999.99);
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

      // CP-3021 (DEF-542): el filtro `from`/`to` cuenta días de Buenos Aires, no UTC.
      const today = todayIsoInAR();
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
