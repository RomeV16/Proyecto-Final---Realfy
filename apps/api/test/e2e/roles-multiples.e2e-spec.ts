import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DEFAULT_READ_POLICY, LeadSource, UserRole } from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';

const PASSWORD = 'Password123!';
const { Admin, Gerente, Ventas, Liquidaciones, Marketing, Soporte, Lectura } = UserRole;

/**
 * Roles múltiples del equipo, parte de datos y lectura (U1). Todavía no hay una pantalla ni una ruta que asigne varios
 * roles: las pruebas los escriben en la base, como lo hará el cambio de roles, y comprueban que la API los lee
 * como unión en cada lugar donde antes miraba un rol único.
 */
describe('Roles múltiples del equipo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));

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

  /** Inmobiliaria con su Admin y un usuario por cada combinación pedida, ya con sesión. */
  async function agency(tag: string, members: Record<string, UserRole[]>) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: tag,
    });
    const tenantId = admin.user.tenantId as string;
    const users: Record<string, { id: string; token: string }> = {};
    for (const [name, roles] of Object.entries(members)) {
      const email = `${name}@${tag}.test`;
      const created = await createUserDirect(prisma, tenantId, { email, password: PASSWORD, firstName: name, roles });
      users[name] = { id: created.id, token: (await loginUser(app, email, PASSWORD)).accessToken };
    }
    return { tenantId, admin, users };
  }

  describe('permisos por unión (CP-3527)', () => {
    it('CP-3527 — [Ventas, Liquidaciones] hace lo comercial y lo de facturación, pero no lo de gestión ni lo del Admin', async () => {
      const { admin, users } = await agency('union', {
        ambos: [Ventas, Liquidaciones],
        ventas: [Ventas],
        liquidaciones: [Liquidaciones],
      });

      // Comercial (SALES_ROLES): alta de persona.
      const person = await http().post('/api/persons').set(auth(users.ambos.token)).send({ firstName: 'Ana', lastName: 'Unión' });
      expect(person.status).toBe(201);
      await http().post('/api/persons').set(auth(users.liquidaciones.token)).send({ firstName: 'B', lastName: 'C' }).expect(403);

      // Facturación (BILLING_READ_ROLES, sin Ventas).
      await get(users.ambos.token, '/liquidaciones/rent-differences/pending-review').expect(200);
      const onlySales = await get(users.ventas.token, '/liquidaciones/rent-differences/pending-review');
      expect(onlySales.status).toBe(403);
      expect(onlySales.body.error).toBe('FORBIDDEN');

      // Gestión (MANAGEMENT_ROLES) y Admin: ninguno de los dos roles alcanza.
      await http().delete(`/api/persons/${person.body.id}`).set(auth(users.ambos.token)).expect(403);
      await http().patch(`/api/users/${users.ventas.id}`).set(auth(users.ambos.token)).send({ role: Gerente }).expect(403);

      // El Admin no cambió nada por esto.
      await get(admin.accessToken, '/liquidaciones/rent-differences/pending-review').expect(200);
    });

    it('CP-3527 — Lectura junto a Gerente no le resta nada', async () => {
      const { users } = await agency('lectura', { gerente: [Lectura, Gerente] });
      const person = await http().post('/api/persons').set(auth(users.gerente.token)).send({ firstName: 'Ana', lastName: 'Gerente' }).expect(201);
      await http().delete(`/api/persons/${person.body.id}`).set(auth(users.gerente.token)).expect(200);
    });

    it('CP-3527 — quitarle un rol a quien tiene la sesión abierta rige desde el pedido siguiente, con el mismo token', async () => {
      const { users } = await agency('quita', { ambos: [Ventas, Liquidaciones] });
      await get(users.ambos.token, '/liquidaciones/rent-differences/pending-review').expect(200);
      await prisma.baseClient.user.update({ where: { id: users.ambos.id }, data: { roles: [Ventas] } });
      await get(users.ambos.token, '/liquidaciones/rent-differences/pending-review').expect(403);
    });
  });

  describe('política de lectura y enmascarado por unión (CP-3528)', () => {
    it('CP-3528 — lee un recurso restringido si alguno de sus roles está en la política, y ve un dato si alguno puede leerlo', async () => {
      const { admin, users } = await agency('politica', {
        ambos: [Ventas, Liquidaciones],
        ventas: [Ventas],
      });
      await http()
        .put('/api/tenants/me/read-policy')
        .set(auth(admin.accessToken))
        .send({
          ...DEFAULT_READ_POLICY,
          renditions: [Admin, Liquidaciones],
          'persons.document': [Admin, Liquidaciones],
        })
        .expect(200);

      await get(users.ambos.token, '/renditions').expect(200);
      const denied = await get(users.ventas.token, '/renditions');
      expect(denied.status).toBe(403);
      expect(denied.body.error).toBe('READ_FORBIDDEN');

      const person = await http()
        .post('/api/persons')
        .set(auth(admin.accessToken))
        .send({ firstName: 'Ana', lastName: 'Documento', dni: '00000001', cuit: '20-12345678-6' })
        .expect(201);
      const both = await get(users.ambos.token, `/persons/${person.body.id}`).expect(200);
      expect(both.body).toMatchObject({ dni: '00000001', cuit: '20-12345678-6' });
      const sales = await get(users.ventas.token, `/persons/${person.body.id}`).expect(200);
      expect(sales.body).toMatchObject({ dni: null, cuit: null });

      const access = await get(users.ambos.token, '/tenants/me/read-access').expect(200);
      expect(access.body.roles).toEqual([Liquidaciones, Ventas]);
      expect(access.body.resources).toMatchObject({ renditions: true, 'persons.document': true });
      const salesAccess = await get(users.ventas.token, '/tenants/me/read-access').expect(200);
      expect(salesAccess.body.resources).toMatchObject({ renditions: false, 'persons.document': false });
    });
  });

  describe('asignación por rol (CP-3529)', () => {
    async function leadContext(token: string) {
      const pipelines = await get(token, '/pipelines').expect(200);
      return pipelines.body[0].id as string;
    }

    it('CP-3529 — el reparto rotativo de interesados incluye a quien tiene Ventas entre sus roles y deja afuera a quien no', async () => {
      const { admin, users } = await agency('reparto', { gerenteVentas: [Gerente, Ventas], gerente: [Gerente] });
      const pipelineId = await leadContext(admin.accessToken);
      const assigned = new Set<string>();
      for (let i = 0; i < 3; i++) {
        const lead = await http()
          .post('/api/leads')
          .set(auth(admin.accessToken))
          .send({ firstName: 'Int', lastName: `Rotativo ${i}`, email: `rot${i}@reparto.test`, pipelineId, source: LeadSource.WebInquiry })
          .expect(201);
        assigned.add(lead.body.assignedToUserId);
      }
      expect([...assigned]).toEqual([users.gerenteVentas.id]);
      expect(assigned.has(users.gerente.id)).toBe(false);
    });

    it('CP-3529 — un interesado se asigna a quien tiene un rol comercial entre los suyos; los asignables y los de tickets miran todos los roles', async () => {
      const { admin, users } = await agency('asignables', {
        marketingVentas: [Marketing, Ventas],
        marketing: [Marketing],
        ventasSoporte: [Ventas, Soporte],
      });
      const pipelineId = await leadContext(admin.accessToken);
      const lead = await http()
        .post('/api/leads')
        .set(auth(admin.accessToken))
        .send({ firstName: 'Int', lastName: 'Manual', email: 'manual@asignables.test', pipelineId, source: LeadSource.WebInquiry, assignedToUserId: users.marketingVentas.id })
        .expect(201);
      expect(lead.body.assignedToUserId).toBe(users.marketingVentas.id);

      const refused = await http()
        .patch(`/api/leads/${lead.body.id}/assign`)
        .set(auth(admin.accessToken))
        .send({ assignedToUserId: users.marketing.id });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toBe('USER_CANNOT_MANAGE_LEADS');

      const leadAssignables = (await get(admin.accessToken, '/leads/assignable-users').expect(200)).body.map((u: { id: string }) => u.id);
      expect(leadAssignables).toEqual(expect.arrayContaining([users.marketingVentas.id, users.ventasSoporte.id]));
      expect(leadAssignables).not.toContain(users.marketing.id);
      const withRoles = (await get(admin.accessToken, '/leads/assignable-users').expect(200)).body.find(
        (u: { id: string }) => u.id === users.marketingVentas.id,
      );
      expect(withRoles.roles).toEqual([Ventas, Marketing]);

      const ticketAssignables = (await get(admin.accessToken, '/tickets/assignable-users').expect(200)).body.map((u: { id: string }) => u.id);
      expect(ticketAssignables).toContain(users.ventasSoporte.id);
      expect(ticketAssignables).not.toContain(users.marketingVentas.id);
    });
  });

  describe('nunca sin un Admin (CP-3530)', () => {
    it('CP-3530 — el único Admin no puede quitarse el rol; con otro usuario que tiene Admin entre sus roles, sí', async () => {
      const { admin, users } = await agency('ultimo', { otro: [Ventas] });
      const alone = await http().patch(`/api/users/${admin.user.id}`).set(auth(admin.accessToken)).send({ role: Gerente });
      expect(alone.status).toBe(409);
      expect(alone.body.error).toBe('LAST_ADMIN');

      await prisma.baseClient.user.update({ where: { id: users.otro.id }, data: { roles: [Ventas, Admin] } });
      const res = await http().patch(`/api/users/${admin.user.id}`).set(auth(admin.accessToken)).send({ role: Gerente }).expect(200);
      expect(res.body).toMatchObject({ roles: [Gerente], role: Gerente });
    });

    it('CP-3530 — dos Admin que se quitan el rol uno al otro a la vez: uno pasa, el otro es rechazado (403 o 409 LAST_ADMIN) y queda un Admin', async () => {
      const { tenantId, admin, users } = await agency('carrera', { segundo: [Admin] });
      const [a, b] = await Promise.all([
        http().patch(`/api/users/${users.segundo.id}`).set(auth(admin.accessToken)).send({ role: Ventas }),
        http().patch(`/api/users/${admin.user.id}`).set(auth(users.segundo.token)).send({ role: Ventas }),
      ]);
      const statuses = [a.status, b.status].sort();
      // El segundo en el cerrojo ya no es Admin (403, quien actúa se relee) o ve que no queda otro (409 LAST_ADMIN).
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      const admins = await prisma.baseClient.user.count({ where: { tenantId, isActive: true, roles: { has: Admin } } });
      expect(admins).toBe(1);
    });

    it('CP-3547 — si otra operación del equipo retiene el cerrojo de los Admin más de lo que se espera, responde 409 TEAM_CHANGE_BUSY sin escribir', async () => {
      const { tenantId, admin, users } = await agency('ocupado', { vendedor: [Ventas] });
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked: () => void = () => undefined;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`realfy:admins:${tenantId}`}))::text AS locked`;
          locked();
          await held;
        },
        { timeout: 30_000 },
      );
      await lockTaken;
      const res = await http().patch(`/api/users/${users.vendedor.id}`).set(auth(admin.accessToken)).send({ role: Gerente });
      release();
      await holder;
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('TEAM_CHANGE_BUSY');
      expect(await prisma.baseClient.user.findUnique({ where: { id: users.vendedor.id }, select: { roles: true } })).toEqual({ roles: [Ventas] });
      // Liberado el cerrojo, el mismo cambio entra.
      await http().patch(`/api/users/${users.vendedor.id}`).set(auth(admin.accessToken)).send({ role: Gerente }).expect(200);
    }, 30_000);

    it('CP-3548 — un Admin degradado mientras su pedido esperaba el cerrojo recibe 403 y no se devuelve el rol', async () => {
      const { tenantId, admin, users } = await agency('actor', { segundo: [Admin] });
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked: () => void = () => undefined;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`realfy:admins:${tenantId}`}))::text AS locked`;
          locked();
          await held;
        },
        { timeout: 30_000 },
      );
      await lockTaken;
      // El segundo Admin pasa el guard (todavía es Admin) y queda esperando el cerrojo; mientras tanto lo degradan.
      const queued = http().patch(`/api/users/${users.segundo.id}/roles`).set(auth(users.segundo.token)).send({ roles: [Admin, Ventas] }).then((r) => r);
      await new Promise((r) => setTimeout(r, 700));
      await prisma.baseClient.user.update({ where: { id: users.segundo.id }, data: { roles: [Ventas] } });
      release();
      await holder;
      const res = await queued;
      expect(res.status).toBe(403);
      expect(await prisma.baseClient.user.findUnique({ where: { id: users.segundo.id }, select: { roles: true } })).toEqual({ roles: [Ventas] });
      expect(admin.user.id).toBeTruthy();
    }, 30_000);

    it('CP-3530 — desactivar a un usuario con Admin entre otros roles cuenta como quitar un Admin', async () => {
      const { tenantId, admin, users } = await agency('baja', { mixto: [Gerente, Admin] });
      // Con dos Admin (el registrado y el mixto) se puede dar de baja al mixto...
      await http().post(`/api/users/${users.mixto.id}/deactivate`).set(auth(admin.accessToken)).expect(201);
      // ...y después el registrado es el único: reactivado el mixto sin Admin, desactivar al registrado no es posible
      // desde él mismo (CANNOT_DEACTIVATE_SELF), y el mixto, sin Admin, no llega a la ruta.
      await prisma.baseClient.user.update({ where: { id: users.mixto.id }, data: { isActive: true, roles: [Gerente] } });
      await http().post(`/api/users/${admin.user.id}/deactivate`).set(auth(users.mixto.token)).expect(403);
      expect(await prisma.baseClient.user.count({ where: { tenantId, isActive: true, roles: { has: Admin } } })).toBe(1);
    });
  });

  describe('tokens y sesión (CP-3531)', () => {
    it('CP-3531 — el login y GET /auth/me traen los roles vigentes y el principal; el token dice que es del personal', async () => {
      const { users, tenantId } = await agency('me', { ambos: [Ventas, Liquidaciones] });
      const login = await http().post('/api/auth/login').send({ email: 'ambos@me.test', password: PASSWORD }).expect(200);
      expect(login.body.user).toMatchObject({ roles: [Liquidaciones, Ventas], role: Liquidaciones, tenantId });
      const payload = app.get(JwtService).decode(login.body.tokens.accessToken) as Record<string, unknown>;
      expect(payload).toMatchObject({ type: 'staff', roles: [Liquidaciones, Ventas], role: Liquidaciones });

      const me = await get(users.ambos.token, '/auth/me').expect(200);
      expect(me.body).toEqual({
        id: users.ambos.id,
        email: 'ambos@me.test',
        firstName: 'ambos',
        lastName: 'User',
        roles: [Liquidaciones, Ventas],
        role: Liquidaciones,
        tenantId,
        locale: 'es',
      });

      await prisma.baseClient.user.update({ where: { id: users.ambos.id }, data: { roles: [Lectura, Gerente] } });
      const after = await get(users.ambos.token, '/auth/me').expect(200);
      expect(after.body).toMatchObject({ roles: [Gerente, Lectura], role: Gerente });
      await http().get('/api/auth/me').expect(401);
    });

    it('CP-3531 — un token de antes (solo `role`) sigue sirviendo con los roles de la base; uno del portal o sin tipo ni rol, no', async () => {
      const { users, tenantId } = await agency('viejo', { ambos: [Ventas, Liquidaciones] });
      const jwt = app.get(JwtService);
      const old = jwt.sign({ sub: users.ambos.id, tenantId, role: Ventas });
      const me = await get(old, '/auth/me').expect(200);
      expect(me.body.roles).toEqual([Liquidaciones, Ventas]);
      await get(old, '/liquidaciones/rent-differences/pending-review').expect(200);

      await get(jwt.sign({ sub: users.ambos.id, tenantId }), '/auth/me').expect(401);
      await get(jwt.sign({ sub: users.ambos.id, tenantId, type: 'portal', role: Admin }), '/auth/me').expect(401);
      await get(jwt.sign({ sub: users.ambos.id, tenantId, type: 'portal' }), '/persons').expect(401);
    });

    it('CP-3531 — la renovación emite un token con los roles vigentes', async () => {
      const { users, tenantId } = await agency('renueva', { ambos: [Ventas] });
      const login = await loginUser(app, 'ambos@renueva.test', PASSWORD);
      await prisma.baseClient.user.update({ where: { id: users.ambos.id }, data: { roles: [Ventas, Soporte] } });
      const refreshed = await http().post('/api/auth/refresh').send({ refreshToken: login.refreshToken }).expect(200);
      const token = refreshed.body.tokens?.accessToken ?? refreshed.body.accessToken;
      const payload = app.get(JwtService).decode(token) as Record<string, unknown>;
      expect(payload).toMatchObject({ sub: users.ambos.id, tenantId, type: 'staff', roles: [Ventas, Soporte], role: Ventas });
    });
  });

  describe('sincronización de `role` y `roles` en la base (CP-3532)', () => {
    it('CP-3532 — escribir solo `role` deja `roles = [role]`; escribir `roles` deja `role` = el principal; vacío no se puede', async () => {
      const { tenantId } = await agency('disparador', {});
      const legacy = await createUserDirect(prisma, tenantId, { email: 'legacy@disparador.test', role: Ventas });
      expect(legacy).toMatchObject({ role: Ventas, roles: [Ventas] });

      await prisma.baseClient.$executeRaw`UPDATE users SET role = 'Soporte' WHERE id = ${legacy.id}`;
      expect(await prisma.baseClient.user.findUnique({ where: { id: legacy.id }, select: { role: true, roles: true } })).toEqual({
        role: Soporte,
        roles: [Soporte],
      });

      const multi = await prisma.baseClient.user.update({ where: { id: legacy.id }, data: { roles: [Lectura, Ventas, Liquidaciones] } });
      expect(multi.role).toBe(Liquidaciones);
      expect(multi.roles).toEqual([Lectura, Ventas, Liquidaciones]);

      const created = await createUserDirect(prisma, tenantId, { email: 'nuevo@disparador.test', roles: [Marketing, Gerente] });
      expect(created).toMatchObject({ role: Gerente, roles: [Marketing, Gerente] });

      await expect(prisma.baseClient.$executeRaw`UPDATE users SET roles = '{}' WHERE id = ${legacy.id}`).rejects.toThrow(/users_roles_not_empty/);

      const invitation = await prisma.baseClient.userInvitation.create({
        data: { email: 'inv@disparador.test', role: Marketing, tenantId, invitedByUserId: legacy.id, token: 'hash-de-prueba', expiresAt: new Date(Date.now() + 86_400_000) },
      });
      expect(invitation.roles).toEqual([Marketing]);
      await expect(prisma.baseClient.$executeRaw`UPDATE user_invitations SET roles = '{}' WHERE id = ${invitation.id}`).rejects.toThrow(
        /user_invitations_roles_not_empty/,
      );
    });

    it('CP-3546 — la base rechaza una lista de roles con un nulo o con un rol repetido, también en las invitaciones', async () => {
      const { tenantId } = await agency('lista', {});
      const user = await createUserDirect(prisma, tenantId, { email: 'lista@lista.test', roles: [Ventas] });
      await expect(prisma.baseClient.$executeRaw`UPDATE users SET roles = ARRAY['Ventas', NULL]::"UserRole"[] WHERE id = ${user.id}`).rejects.toThrow(/users_roles_not_empty/);
      await expect(prisma.baseClient.$executeRaw`UPDATE users SET roles = '{Ventas,Ventas}' WHERE id = ${user.id}`).rejects.toThrow(/users_roles_not_empty/);
      await expect(createUserDirect(prisma, tenantId, { email: 'dup@lista.test', roles: [Gerente, Gerente] })).rejects.toThrow(/users_roles_not_empty/);
      const invitation = await prisma.baseClient.userInvitation.create({
        data: { email: 'inv@lista.test', role: Ventas, tenantId, invitedByUserId: user.id, token: 'hash-lista', expiresAt: new Date(Date.now() + 86_400_000) },
      });
      await expect(prisma.baseClient.$executeRaw`UPDATE user_invitations SET roles = '{Soporte,Soporte}' WHERE id = ${invitation.id}`).rejects.toThrow(
        /user_invitations_roles_not_empty/,
      );
      expect(await prisma.baseClient.user.findUnique({ where: { id: user.id }, select: { roles: true } })).toEqual({ roles: [Ventas] });
    });

    it('CP-3532 — aceptar una invitación crea el usuario con los roles de la invitación', async () => {
      const { admin } = await agency('acepta', {});
      const invite = await http().post('/api/users/invite').set(auth(admin.accessToken)).send({ email: 'nueva@acepta.test', role: Soporte }).expect(201);
      const token = invite.body.token as string;
      await http()
        .post('/api/users/accept-invitation')
        .send({ token, password: PASSWORD, firstName: 'Nueva', lastName: 'Persona' })
        .expect((res) => expect([200, 201]).toContain(res.status));
      const created = await prisma.baseClient.user.findFirst({ where: { email: 'nueva@acepta.test' } });
      expect(created).toMatchObject({ roles: [Soporte], role: Soporte });
    });
  });

  describe('asignar varios roles (CP-3541)', () => {
    // Espera a la primera fila y después un margen fijo: la fila genérica del interceptor se escribe sin esperar la
    // respuesta, así que una regresión que duplique la fila aparece en el conteo y no se escapa por llegar tarde.
    async function auditRows(tenantId: string, entityId: string) {
      for (let i = 0; i < 40; i++) {
        const found = await prisma.baseClient.auditLog.count({ where: { tenantId, entity: 'User', entityId } });
        if (found) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 300));
      return prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'User', entityId }, orderBy: { createdAt: 'asc' } });
    }

    it('CP-3541 — el Admin asigna varios roles: rigen desde el pedido siguiente y la auditoría guarda antes y después', async () => {
      const { tenantId, admin, users } = await agency('asigna', { vendedor: [Ventas] });
      await get(users.vendedor.token, '/liquidaciones/rent-differences/pending-review').expect(403);

      const res = await http()
        .patch(`/api/users/${users.vendedor.id}/roles`)
        .set(auth(admin.accessToken))
        .send({ roles: [Ventas, Liquidaciones] })
        .expect(200);
      expect(res.body).toEqual({ id: users.vendedor.id, email: 'vendedor@asigna.test', roles: [Liquidaciones, Ventas], role: Liquidaciones });
      await get(users.vendedor.token, '/liquidaciones/rent-differences/pending-review').expect(200);

      const rows = await auditRows(tenantId, users.vendedor.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: 'UPDATE',
        userId: admin.user.id,
        changes: { operation: 'role-change', before: { roles: [Ventas] }, after: { roles: [Liquidaciones, Ventas] } },
      });

      expect(rows[0].ipAddress).toBeTruthy();

      // El mismo conjunto en otro orden no es un cambio: responde igual y no deja ninguna fila más (ni la genérica).
      await http().patch(`/api/users/${users.vendedor.id}/roles`).set(auth(admin.accessToken)).send({ roles: [Liquidaciones, Ventas] }).expect(200);
      expect(await auditRows(tenantId, users.vendedor.id)).toHaveLength(1);

      const team = await get(admin.accessToken, '/users').expect(200);
      expect(team.body.find((m: { id: string }) => m.id === users.vendedor.id)).toMatchObject({ roles: [Liquidaciones, Ventas], role: Liquidaciones });
    });

    it('CP-3541 — valida la lista (vacía, repetida, desconocida o ausente: 400), solo el Admin la cambia y no deja a la inmobiliaria sin Admin', async () => {
      const { admin, users } = await agency('valida', { gerente: [Gerente], otro: [Ventas] });
      const patch = (token: string, id: string, body: unknown) => http().patch(`/api/users/${id}/roles`).set(auth(token)).send(body as object);
      for (const body of [{ roles: [] }, { roles: [Ventas, Ventas] }, { roles: ['Inquilino'] }, {}, { role: Ventas }]) {
        const res = await patch(admin.accessToken, users.otro.id, body);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
      }
      await patch(users.gerente.token, users.otro.id, { roles: [Gerente] }).expect(403);
      // La escalada canónica: un Gerente no se da Admin ni suma Liquidaciones a sí mismo.
      await patch(users.gerente.token, users.gerente.id, { roles: [Admin] }).expect(403);
      await patch(users.gerente.token, users.gerente.id, { roles: [Gerente, Liquidaciones] }).expect(403);
      expect(await prisma.baseClient.user.findUnique({ where: { id: users.gerente.id }, select: { roles: true } })).toEqual({ roles: [Gerente] });

      const alone = await patch(admin.accessToken, admin.user.id, { roles: [Gerente, Ventas] });
      expect(alone.status).toBe(409);
      expect(alone.body.error).toBe('LAST_ADMIN');
      // Conservar Admin entre otros roles no es quitarlo.
      await patch(admin.accessToken, admin.user.id, { roles: [Admin, Ventas] }).expect(200);

      const outsider = await agency('ajena', {});
      const foreign = await patch(outsider.admin.accessToken, users.otro.id, { roles: [Gerente] });
      expect(foreign.status).toBe(404);
      expect(foreign.body.error).toBe('USER_NOT_FOUND');
    });

    it('CP-3541 — el cambio de un solo rol (`PATCH /users/:id`) también queda auditado con antes y después', async () => {
      const { tenantId, admin, users } = await agency('alias', { vendedor: [Ventas, Soporte] });
      await http().patch(`/api/users/${users.vendedor.id}`).set(auth(admin.accessToken)).send({ role: Gerente }).expect(200);
      const rows = await auditRows(tenantId, users.vendedor.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].changes).toMatchObject({ operation: 'role-change', before: { roles: [Ventas, Soporte] }, after: { roles: [Gerente] } });
    });

    it('CP-3549 — el alias de un solo rol rechaza con código si además trae `roles`', async () => {
      const { admin, users } = await agency('aliasroles', { vendedor: [Ventas] });
      const res = await http().patch(`/api/users/${users.vendedor.id}`).set(auth(admin.accessToken)).send({ role: Ventas, roles: [Admin, Ventas] });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('ROLES_NOT_ACCEPTED_HERE');
      expect(await prisma.baseClient.user.findUnique({ where: { id: users.vendedor.id }, select: { roles: true } })).toEqual({ roles: [Ventas] });
    });
  });

  describe('invitar con varios roles (CP-3542)', () => {
    it('CP-3542 — la invitación guarda los roles, el equipo los muestra y el usuario los recibe al aceptar', async () => {
      const { admin } = await agency('invita', {});
      const invite = await http()
        .post('/api/users/invite')
        .set(auth(admin.accessToken))
        .send({ email: 'doble@invita.test', roles: [Marketing, Soporte] })
        .expect(201);
      expect(invite.body).toMatchObject({ roles: [Soporte, Marketing], role: Soporte });
      const team = await get(admin.accessToken, '/users').expect(200);
      expect(team.body.find((m: { email: string }) => m.email === 'doble@invita.test')).toMatchObject({ status: 'invited', roles: [Soporte, Marketing] });

      await http()
        .post('/api/users/accept-invitation')
        .send({ token: invite.body.token, password: PASSWORD, firstName: 'Doble', lastName: 'Rol' })
        .expect((res) => expect([200, 201]).toContain(res.status));
      const login = await http().post('/api/auth/login').send({ email: 'doble@invita.test', password: PASSWORD }).expect(200);
      expect(login.body.user).toMatchObject({ roles: [Soporte, Marketing], role: Soporte });

      const bad = await http().post('/api/users/invite').set(auth(admin.accessToken)).send({ email: 'x@invita.test', roles: [] });
      expect(bad.status).toBe(400);
    });
  });
});
