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
import { UserRole, PropertyType } from '@realfy/shared';
import { MediaService } from '../../src/common/media/media.service';
import { TicketNotificationService } from '../../src/modules/tickets/ticket-notification.service';

const PASSWORD = 'Password123!';

/**
 * Backoffice de tickets: transiciones con precondición, usuarios asignables,
 * asignación, listado ordenado por grupo con filtros y categorías recreadas.
 */
describe('Tickets backoffice (e2e)', () => {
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
  const post = (token: string, path: string, body: object = {}) =>
    http().post(`/api${path}`).set(auth(token)).send(body);
  const patch = (token: string, path: string, body: object = {}) =>
    http().patch(`/api${path}`).set(auth(token)).send(body);
  const del = (token: string, path: string) => http().delete(`/api${path}`).set(auth(token));

  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    const tenantId = admin.user.tenantId as string;
    const tokens: Record<string, string> = { [UserRole.Admin]: admin.accessToken };
    const ids: Record<string, string> = { [UserRole.Admin]: admin.user.id };
    for (const role of [UserRole.Soporte, UserRole.Lectura, UserRole.Ventas]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      const user = await createUserDirect(prisma, tenantId, { email, password: PASSWORD, role, firstName: role });
      ids[role] = user.id;
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    const property = (
      await post(admin.accessToken, '/properties', { title: 'Unidad de prueba', type: PropertyType.Departamento }).expect(201)
    ).body.id as string;
    return { tenantId, tokens, ids, property };
  }

  const newTicket = async (token: string, propertyId: string, extra: Record<string, unknown> = {}) =>
    (await post(token, '/tickets', { propertyId, title: 'Pérdida en la cocina', priority: 'Alta', ...extra }).expect(201))
      .body;

  const createProvider = async (token: string) =>
    (await post(token, '/providers', { firstName: 'Carlos', lastName: 'Plomero', rubros: ['Plomería'], coverageZones: ['CABA'] }).expect(201))
      .body.id as string;

  describe('transiciones con precondición', () => {
    it('CP-1520 rechaza ProveedorAsignado sin proveedor y lo admite con proveedor', async () => {
      const { tokens, property } = await agency('tr-prov');
      const admin = tokens[UserRole.Admin];
      const ticket = await newTicket(admin, property);

      const res = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'ProveedorAsignado' }).expect(409);
      expect(res.body.error).toBe('TICKET_NEEDS_PROVIDER');

      const providerId = await createProvider(admin);
      const assigned = await post(admin, `/tickets/${ticket.id}/assign-provider`, { providerId }).expect(200);
      expect(assigned.body.status).toBe('ProveedorAsignado');
    });

    it('CP-1521 rechaza PendienteAutorizacion sin estimado y Presupuestado y PresupuestoAprobado siempre', async () => {
      const { tokens, property } = await agency('tr-flow');
      const admin = tokens[UserRole.Admin];
      const ticket = await newTicket(admin, property);

      const pending = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'PendienteAutorizacion' }).expect(409);
      expect(pending.body.error).toBe('TICKET_NEEDS_ESTIMATE');

      const quoted = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'Presupuestado' }).expect(409);
      expect(quoted.body.error).toBe('TICKET_USE_OWN_FLOW');

      // Con un presupuesto cargado el caso pasa a Presupuestado por su propio flujo.
      const providerId = await createProvider(admin);
      await post(admin, `/tickets/${ticket.id}/quotes`, { providerId, amount: '5000', currency: 'ARS' }).expect(201);
      const detail = await get(admin, `/tickets/${ticket.id}`).expect(200);
      expect(detail.body.status).toBe('Presupuestado');

      const approved = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'PresupuestoAprobado' }).expect(409);
      expect(approved.body.error).toBe('TICKET_USE_OWN_FLOW');
    });

    it('CP-1522 con estimado cargado se puede pedir la autorización por el cambio genérico', async () => {
      const { tokens, property } = await agency('tr-est');
      const admin = tokens[UserRole.Admin];
      const ticket = await newTicket(admin, property);
      await prisma.baseClient.ticket.update({ where: { id: ticket.id }, data: { estimatedAmount: 1000 } });
      const res = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'PendienteAutorizacion' }).expect(200);
      expect(res.body.status).toBe('PendienteAutorizacion');
      const needs = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'Presupuestado' }).expect(409);
      expect(needs.body.error).toBe('TICKET_USE_OWN_FLOW');
    });

    it('CP-1548 un ticket reabierto no salta a Presupuestado ni a PresupuestoAprobado con los datos de la vuelta anterior', async () => {
      const { tokens, property } = await agency('tr-reab');
      const admin = tokens[UserRole.Admin];
      const ticket = await newTicket(admin, property);
      const providerId = await createProvider(admin);
      const person = (await post(admin, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id as string;

      const quote = (await post(admin, `/tickets/${ticket.id}/quotes`, { providerId, amount: '5000', currency: 'ARS' }).expect(201)).body;
      await post(admin, `/tickets/${ticket.id}/quotes/${quote.id}/approve`, { approvedByPersonId: person, channel: 'Mail' }).expect(200);
      await post(admin, `/tickets/${ticket.id}/transition`, { status: 'EnProgreso' }).expect(200);
      await post(admin, `/tickets/${ticket.id}/transition`, { status: 'Resuelto' }).expect(200);
      await post(admin, `/tickets/${ticket.id}/transition`, { status: 'Reabierto' }).expect(200);

      // Quedan el proveedor, el costo y el presupuesto aprobado de antes: no habilitan el salto.
      const jump = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'Presupuestado' }).expect(409);
      expect(jump.body.error).toBe('TICKET_USE_OWN_FLOW');

      // El presupuesto nuevo sí lleva a Presupuestado, y sin aprobarlo no hay PresupuestoAprobado.
      await post(admin, `/tickets/${ticket.id}/quotes`, { providerId, amount: '9000', currency: 'ARS' }).expect(201);
      expect((await get(admin, `/tickets/${ticket.id}`).expect(200)).body.status).toBe('Presupuestado');
      const approve = await post(admin, `/tickets/${ticket.id}/transition`, { status: 'PresupuestoAprobado' }).expect(409);
      expect(approve.body.error).toBe('TICKET_USE_OWN_FLOW');
    });
  });

  describe('usuarios asignables y asignación', () => {
    it('CP-1523 Soporte obtiene los usuarios asignables (activos, con id, nombre y rol) y reasigna', async () => {
      const { tenantId, tokens, ids, property } = await agency('asig');
      await createUserDirect(prisma, tenantId, {
        email: 'baja@asig.test',
        password: PASSWORD,
        role: UserRole.Soporte,
        isActive: false,
      });
      const ticket = await newTicket(tokens[UserRole.Admin], property);

      const list = await get(tokens[UserRole.Soporte], '/tickets/assignable-users').expect(200);
      const emails = (list.body as any[]).map((u) => u.id);
      expect(emails).toContain(ids[UserRole.Admin]);
      expect(emails).toContain(ids[UserRole.Soporte]);
      expect(emails).not.toContain(ids[UserRole.Lectura]);
      expect(emails).not.toContain(ids[UserRole.Ventas]);
      expect(list.body).toHaveLength(2);
      expect(Object.keys(list.body[0]).sort()).toEqual(['firstName', 'id', 'lastName', 'role', 'roles']);

      const res = await patch(tokens[UserRole.Soporte], `/tickets/${ticket.id}`, {
        assignedToUserId: ids[UserRole.Admin],
      }).expect(200);
      expect(res.body.assignedTo.id).toBe(ids[UserRole.Admin]);
    });

    it('CP-1524 Lectura no lista usuarios asignables', async () => {
      const { tokens } = await agency('asig-lec');
      await get(tokens[UserRole.Lectura], '/tickets/assignable-users').expect(403);
    });

    it('CP-1525 asignar pasa Abierto a Asignado y avisa al asignado', async () => {
      const { tokens, ids, property } = await agency('asig-notif');
      const ticket = await newTicket(tokens[UserRole.Admin], property);
      expect(ticket.status).toBe('Abierto');

      const res = await patch(tokens[UserRole.Admin], `/tickets/${ticket.id}`, {
        assignedToUserId: ids[UserRole.Soporte],
      }).expect(200);
      expect(res.body.status).toBe('Asignado');

      // El aviso se manda sin hacer esperar la respuesta: se espera a que aparezca.
      let mine: any[] = [];
      for (let i = 0; i < 20 && mine.length === 0; i++) {
        const notifs = await get(tokens[UserRole.Soporte], '/notifications').expect(200);
        mine = (notifs.body.items as any[]).filter((n) => n.entityId === ticket.id);
        if (mine.length === 0) await new Promise((r) => setTimeout(r, 100));
      }
      expect(mine).toHaveLength(1);
      expect(mine[0].type).toBe('TicketStatusChanged');
    });

    it('CP-1526 asignarse a uno mismo no genera aviso', async () => {
      const { tokens, ids, property } = await agency('asig-self');
      const ticket = await newTicket(tokens[UserRole.Admin], property);
      await patch(tokens[UserRole.Admin], `/tickets/${ticket.id}`, { assignedToUserId: ids[UserRole.Admin] }).expect(200);
      await new Promise((r) => setTimeout(r, 300));
      const notifs = await get(tokens[UserRole.Admin], '/notifications').expect(200);
      expect((notifs.body.items as any[]).filter((n) => n.entityId === ticket.id)).toHaveLength(0);
    });

    it('CP-1527 un asignado inexistente, inactivo, de otra inmobiliaria o sin rol de gestión da 4xx claro', async () => {
      const { tenantId, tokens, ids, property } = await agency('asig-bad');
      const other = await agency('asig-other');
      const inactive = await createUserDirect(prisma, tenantId, {
        email: 'inactivo@asig-bad.test',
        password: PASSWORD,
        role: UserRole.Soporte,
        isActive: false,
      });
      const ticket = await newTicket(tokens[UserRole.Admin], property);
      const admin = tokens[UserRole.Admin];

      const ghost = await patch(admin, `/tickets/${ticket.id}`, {
        assignedToUserId: '99999999-9999-4999-8999-999999999999',
      }).expect(404);
      expect(ghost.body.error).toBe('USER_NOT_FOUND');

      const off = await patch(admin, `/tickets/${ticket.id}`, { assignedToUserId: inactive.id }).expect(400);
      expect(off.body.error).toBe('USER_INACTIVE');

      const foreign = await patch(admin, `/tickets/${ticket.id}`, {
        assignedToUserId: other.ids[UserRole.Admin],
      }).expect(404);
      expect(foreign.body.error).toBe('USER_NOT_FOUND');

      const viewer = await patch(admin, `/tickets/${ticket.id}`, { assignedToUserId: ids[UserRole.Lectura] }).expect(400);
      expect(viewer.body.error).toBe('USER_CANNOT_MANAGE_TICKETS');

      // Tampoco en el alta.
      await post(admin, '/tickets', {
        propertyId: property,
        title: 'x',
        assignedToUserId: '99999999-9999-4999-8999-999999999999',
      }).expect(404);
    });
  });

  describe('listado', () => {
    it('CP-1528 ordena globalmente por vencidos, abiertos y cerrados, y pagina sobre ese orden', async () => {
      const { tokens, property } = await agency('lista');
      const admin = tokens[UserRole.Admin];
      const past = new Date(Date.now() - 3 * 3600_000);
      const future = new Date(Date.now() + 48 * 3600_000);

      const closed = await newTicket(admin, property, { title: 'cerrado', priority: 'Urgente' });
      const open = await newTicket(admin, property, { title: 'abierto', priority: 'Baja' });
      const lateLow = await newTicket(admin, property, { title: 'vencido-bajo', priority: 'Media' });
      const lateUrgent = await newTicket(admin, property, { title: 'vencido-urgente', priority: 'Urgente' });
      await prisma.baseClient.ticket.update({ where: { id: closed.id }, data: { status: 'Cerrado' } });
      await prisma.baseClient.ticket.update({ where: { id: open.id }, data: { slaDeadline: future } });
      await prisma.baseClient.ticket.update({ where: { id: lateLow.id }, data: { slaDeadline: past } });
      await prisma.baseClient.ticket.update({ where: { id: lateUrgent.id }, data: { slaDeadline: past } });

      const all = await get(admin, '/tickets?limit=10').expect(200);
      expect(all.body.data.map((t: any) => t.title)).toEqual([
        'vencido-urgente',
        'vencido-bajo',
        'abierto',
        'cerrado',
      ]);
      expect(all.body.data.map((t: any) => t.group)).toEqual(['overdue', 'overdue', 'open', 'closed']);
      expect(all.body.meta.total).toBe(4);
      expect(all.body.meta.groupTotals).toEqual({ overdue: 2, open: 1, closed: 1 });

      const first = await get(admin, '/tickets?limit=3&page=1').expect(200);
      const second = await get(admin, '/tickets?limit=3&page=2').expect(200);
      expect(first.body.data.map((t: any) => t.title)).toEqual(['vencido-urgente', 'vencido-bajo', 'abierto']);
      expect(second.body.data.map((t: any) => t.title)).toEqual(['cerrado']);
      expect(second.body.meta.totalPages).toBe(2);

      const mid = await get(admin, '/tickets?limit=2&page=2').expect(200);
      expect(mid.body.data.map((t: any) => t.title)).toEqual(['abierto', 'cerrado']);
    });

    it('CP-1529 filtra por responsable, propiedad, categoría y texto', async () => {
      const { tokens, ids, property } = await agency('filtros');
      const admin = tokens[UserRole.Admin];
      const other = (
        await post(admin, '/properties', { title: 'Otra unidad', type: PropertyType.Departamento }).expect(201)
      ).body.id as string;
      const category = (await post(admin, '/ticket-categories', { name: 'Plomería' }).expect(201)).body;

      const a = await newTicket(admin, property, {
        title: 'Canilla que gotea',
        description: 'En la cocina',
        assignedToUserId: ids[UserRole.Soporte],
        categoryId: category.id,
      });
      const b = await newTicket(admin, other, { title: 'Timbre roto', description: 'Hall de entrada' });

      const byUser = await get(admin, `/tickets?assignedToUserId=${ids[UserRole.Soporte]}`).expect(200);
      expect(byUser.body.data.map((t: any) => t.id)).toEqual([a.id]);
      const byProp = await get(admin, `/tickets?propertyId=${other}`).expect(200);
      expect(byProp.body.data.map((t: any) => t.id)).toEqual([b.id]);
      const byCat = await get(admin, `/tickets?categoryId=${category.id}`).expect(200);
      expect(byCat.body.data.map((t: any) => t.id)).toEqual([a.id]);
      const byTitle = await get(admin, '/tickets?q=canilla').expect(200);
      expect(byTitle.body.data.map((t: any) => t.id)).toEqual([a.id]);
      const byDescription = await get(admin, '/tickets?q=HALL').expect(200);
      expect(byDescription.body.data.map((t: any) => t.id)).toEqual([b.id]);
      const none = await get(admin, '/tickets?q=inexistente').expect(200);
      expect(none.body.meta.total).toBe(0);
    });
  });

  describe('adjuntos del comentario', () => {
    it('CP-1549 rechaza con un código claro una imagen HEIC y no deja el comentario', async () => {
      const { tokens, property } = await agency('adj');
      const admin = tokens[UserRole.Admin];
      const ticket = await newTicket(admin, property);
      const res = await http()
        .post(`/api/tickets/${ticket.id}/comments`)
        .set(auth(admin))
        .field('content', 'foto')
        .attach('file', Buffer.from('heic'), { filename: 'a.heic', contentType: 'image/heic' })
        .expect(400);
      expect(res.body.error).toBe('UNSUPPORTED_IMAGE_TYPE');
      const comments = await get(admin, `/tickets/${ticket.id}/comments`).expect(200);
      expect(comments.body).toHaveLength(0);
    });

    /** Un ticket abierto por el personal para un inquilino (con persona creadora) y el almacenamiento y los avisos simulados. */
    async function withTenantTicket(tag: string, visibleToTenant: boolean) {
      const ctx = await agency(tag);
      const admin = ctx.tokens[UserRole.Admin];
      const person = (await post(admin, '/persons', { firstName: 'Ines', lastName: 'Sintética' }).expect(201)).body.id as string;
      const ticket = await newTicket(admin, ctx.property, { visibleToTenant });
      await prisma.baseClient.ticket.update({ where: { id: ticket.id }, data: { createdByPersonId: person } });
      jest.spyOn(app.get(MediaService), 'processAndUpload').mockResolvedValue({
        originalKey: 'k/original.jpg',
        thumbnailKey: 'k/thumb.jpg',
        url: 'https://almacen.test/k/original.jpg',
        thumbnailUrl: 'https://almacen.test/k/thumb.jpg',
        width: 10,
        height: 10,
        sizeBytes: 5,
      });
      const notify = jest.spyOn(app.get(TicketNotificationService), 'notifyOnComment').mockResolvedValue(undefined);
      return { admin, ticket, notify };
    }
    const comment = (admin: string, id: string, internalNote: 'true' | 'false') =>
      http()
        .post(`/api/tickets/${id}/comments`)
        .set(auth(admin))
        .field('content', 'Mirá la foto')
        .field('internalNote', internalNote)
        .attach('file', Buffer.from('png'), { filename: 'a.png', contentType: 'image/png' });

    afterEach(() => jest.restoreAllMocks());

    it('CP-1549 un comentario con imagen enviado como visible queda visible, con su adjunto, y avisa al inquilino una vez', async () => {
      const { admin, ticket, notify } = await withTenantTicket('adj-vis', true);
      const res = await comment(admin, ticket.id, 'false').expect(201);
      expect(res.body.internalNote).toBe(false);
      expect(res.body.attachments).toHaveLength(1);
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('CP-1549 un comentario con imagen enviado como interno no avisa; en un ticket interno siempre es interno', async () => {
      const visible = await withTenantTicket('adj-int', true);
      const internal = await comment(visible.admin, visible.ticket.id, 'true').expect(201);
      expect(internal.body.internalNote).toBe(true);
      expect(visible.notify).not.toHaveBeenCalled();

      const hidden = await withTenantTicket('adj-hid', false);
      const forced = await comment(hidden.admin, hidden.ticket.id, 'false').expect(201);
      expect(forced.body.internalNote).toBe(true);
      expect(hidden.notify).not.toHaveBeenCalled();
    });

    it('CP-1549 las fotos del alta heredan la visibilidad del ticket y no avisan al inquilino', async () => {
      const photo = (admin: string, id: string) =>
        http()
          .post(`/api/tickets/${id}/photos`)
          .set(auth(admin))
          .attach('file', Buffer.from('png'), { filename: 'a.png', contentType: 'image/png' });

      const visible = await withTenantTicket('adj-alta-v', true);
      const a = await photo(visible.admin, visible.ticket.id).expect(201);
      await photo(visible.admin, visible.ticket.id).expect(201);
      expect(a.body.internalNote).toBe(false);
      expect(a.body.attachments).toHaveLength(1);
      expect(visible.notify).not.toHaveBeenCalled();

      const hidden = await withTenantTicket('adj-alta-i', false);
      const b = await photo(hidden.admin, hidden.ticket.id).expect(201);
      expect(b.body.internalNote).toBe(true);
      expect(hidden.notify).not.toHaveBeenCalled();

      // Sin archivo, o de otro rol, no pasa.
      await http().post(`/api/tickets/${hidden.ticket.id}/photos`).set(auth(hidden.admin)).expect(400);
    });
  });

  describe('categorías', () => {
    it('CP-1530 recrear una categoría dada de baja (pausada) la reactiva; una activa sigue dando DUPLICATE_CATEGORY', async () => {
      const { tokens } = await agency('cat');
      const admin = tokens[UserRole.Admin];
      const created = (await post(admin, '/ticket-categories', { name: 'Electricidad', color: '#111111' }).expect(201)).body;
      const duplicada = await post(admin, '/ticket-categories', { name: 'Electricidad' }).expect(400);
      // CP-3498: el nombre viaja aparte, para que la pantalla lo escriba en su idioma.
      expect(duplicada.body).toMatchObject({ error: 'DUPLICATE_CATEGORY', params: { name: 'Electricidad' } });

      // Dar de baja es pausar (PATCH); eliminar (DELETE) libera el nombre y crea otra (CP-3618).
      await patch(admin, `/ticket-categories/${created.id}`, { isActive: false }).expect(200);
      const hidden = await get(admin, '/ticket-categories').expect(200);
      expect(hidden.body).toHaveLength(0);

      const again = await post(admin, '/ticket-categories', { name: 'Electricidad', color: '#222222' }).expect(201);
      expect(again.body.id).toBe(created.id);
      expect(again.body.isActive).toBe(true);
      expect(again.body.color).toBe('#222222');
      const list = await get(admin, '/ticket-categories').expect(200);
      expect(list.body).toHaveLength(1);
    });

    it('CP-1530 al reactivar conserva el orden y el icono que el cliente no manda, y null los borra', async () => {
      const { tokens } = await agency('cat2');
      const admin = tokens[UserRole.Admin];
      const created = (await post(admin, '/ticket-categories', { name: 'Gas', icon: 'flame', color: '#333333', sortOrder: 7 }).expect(201)).body;
      await patch(admin, `/ticket-categories/${created.id}`, { isActive: false }).expect(200);
      const same = (await post(admin, '/ticket-categories', { name: 'Gas' }).expect(201)).body;
      expect(same).toMatchObject({ id: created.id, isActive: true, icon: 'flame', color: '#333333', sortOrder: 7 });

      await patch(admin, `/ticket-categories/${created.id}`, { isActive: false }).expect(200);
      const cleared = (await post(admin, '/ticket-categories', { name: 'Gas', icon: null, sortOrder: 2 }).expect(201)).body;
      expect(cleared).toMatchObject({ icon: null, color: '#333333', sortOrder: 2 });
    });
  });
});
