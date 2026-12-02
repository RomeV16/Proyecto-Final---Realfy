import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createPortalInvitation,
  portalSetPassword,
  portalLogin,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import type { FakeObjectStorage } from '../helpers/fake-object-storage';
import {
  PersonRole,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
  PropertyType,
  TicketStatus,
} from '@realfy/shared';

describe('Portal Tickets (e2e)', () => {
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

  // ─── Helpers ──────────────────────────────────────────

  async function createProperty(token: string) {
    const res = await request(app.getHttpServer())
      .post('/api/properties')
      .set('Authorization', `Bearer ${token}`)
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

  async function createPersonWithRole(
    token: string,
    overrides: { firstName: string; lastName: string; role: PersonRole; email?: string },
  ) {
    const personRes = await request(app.getHttpServer())
      .post('/api/persons')
      .set('Authorization', `Bearer ${token}`)
      .send({
        firstName: overrides.firstName,
        lastName: overrides.lastName,
        email: overrides.email ?? `${overrides.firstName.toLowerCase()}@test.com`,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/persons/${personRes.body.id}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role: overrides.role })
      .expect(201);

    return personRes.body;
  }

  /**
   * Full setup: register staff, create property, propietario, inquilino,
   * contract, portal credential, login, and a ticket category.
   */
  async function setupPortalWithContract(emailPrefix: string) {
    const staff = await registerUser(app, {
      email: `${emailPrefix}-staff@test.com`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Staff',
    });

    const property = await createProperty(staff.accessToken);

    const propietario = await createPersonWithRole(staff.accessToken, {
      firstName: 'Carlos',
      lastName: 'Propietario',
      role: PersonRole.Propietario,
      email: `${emailPrefix}-prop@test.com`,
    });

    const inquilino = await createPersonWithRole(staff.accessToken, {
      firstName: 'Ana',
      lastName: 'Inquilina',
      role: PersonRole.Inquilino,
      email: `${emailPrefix}-inq@test.com`,
    });

    const contractRes = await request(app.getHttpServer())
      .post('/api/contracts')
      .set('Authorization', `Bearer ${staff.accessToken}`)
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
        notes: 'Contrato test',
        persons: [
          { personId: propietario.id, role: PersonRole.Propietario },
          { personId: inquilino.id, role: PersonRole.Inquilino },
        ],
        guarantees: [],
      })
      .expect(201);

    // Create portal invitation and set password
    const invitation = await createPortalInvitation(
      app,
      staff.accessToken,
      inquilino.id,
    );

    await portalSetPassword(app, invitation.token, 'PortalPass123!');

    const loginResult = await portalLogin(
      app,
      `${emailPrefix}-inq@test.com`,
      'PortalPass123!',
    );

    // Create a ticket category
    const tenantId = staff.user.tenantId;
    const category = await prisma.baseClient.ticketCategory.create({
      data: {
        tenantId,
        name: 'Plomería',
        icon: '🔧',
        color: '#3b82f6',
        isActive: true,
        sortOrder: 1,
      },
    });

    return {
      staff,
      property,
      propietario,
      inquilino,
      contract: contractRes.body,
      portalTokens: loginResult.tokens,
      inquilinoEmail: `${emailPrefix}-inq@test.com`,
      category,
      tenantId,
    };
  }

  // ─── Ticket Creation ──────────────────────────────────

  describe('Ticket creation', () => {
    it('inquilino creates ticket for own property → 201 with createdByPersonId set', async () => {
      const setup = await setupPortalWithContract('tc-create');

      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Pérdida de agua en baño',
          description: 'Sale agua del caño debajo del lavatorio.',
          categoryId: setup.category.id,
        })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.title).toBe('Pérdida de agua en baño');
      expect(res.body.description).toBe('Sale agua del caño debajo del lavatorio.');
      expect(res.body.status).toBe(TicketStatus.Abierto);
      expect(res.body.createdByPersonId).toBe(setup.inquilino.id);
      expect(res.body.createdByPerson).toBeDefined();
      expect(res.body.createdByPerson.firstName).toBe('Ana');
    });

    it('CP-1774 — un reclamo nuevo sobre la propiedad eliminada del contrato da 409 PROPERTY_INACTIVE y no se crea', async () => {
      const setup = await setupPortalWithContract('tc-baja');
      await rawPrisma().property.update({ where: { id: setup.property.id }, data: { isActive: false, deletedAt: new Date() } });
      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({ propertyId: setup.property.id, title: 'Gotera', description: 'Gotea el techo.' })
        .expect(409);
      expect(res.body).toMatchObject({ error: 'PROPERTY_INACTIVE', propertyId: setup.property.id });
      expect(await prisma.baseClient.ticket.count({ where: { propertyId: setup.property.id } })).toBe(0);
    });

    it('inquilino creates ticket with valid category → category association persisted', async () => {
      const setup = await setupPortalWithContract('tc-cat');

      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Canilla rota',
          categoryId: setup.category.id,
        })
        .expect(201);

      expect(res.body.categoryId).toBe(setup.category.id);
      expect(res.body.category).toBeDefined();
      expect(res.body.category.name).toBe('Plomería');
    });

    it('inquilino creates ticket for property NOT in their contracts → 403', async () => {
      const setup = await setupPortalWithContract('tc-403');

      // Create another property not linked to the inquilino
      const otherProperty = await createProperty(setup.staff.accessToken);

      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: otherProperty.id,
          title: 'Should not work',
        })
        .expect(403);

      expect(res.body.error).toBe('PORTAL_ACCESS_DENIED');
    });

    it('inquilino creates ticket without auth → 401', async () => {
      const setup = await setupPortalWithContract('tc-noauth');

      await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .send({
          propertyId: setup.property.id,
          title: 'No auth',
        })
        .expect(401);
    });
  });

  // ─── Ticket Listing ───────────────────────────────────

  describe('Ticket listing', () => {
    it('inquilino lists tickets → sees only tickets on their properties', async () => {
      const setup = await setupPortalWithContract('tl-list');

      // Create a ticket via portal
      await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Reclamo inquilino',
        })
        .expect(201);

      // Create a ticket on a different property via staff (not linked to this inquilino)
      const otherProperty = await createProperty(setup.staff.accessToken);
      await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({
          propertyId: otherProperty.id,
          title: 'Reclamo en otra propiedad',
          priority: 'Media',
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].title).toBe('Reclamo inquilino');
      expect(res.body.meta.total).toBe(1);
    });
  });

  // ─── Ticket Detail ────────────────────────────────────

  describe('Ticket detail', () => {
    it('inquilino views ticket detail → sees full data with timeline', async () => {
      const setup = await setupPortalWithContract('td-detail');

      const createRes = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Humedad en techo',
          description: 'Mancha de humedad en dormitorio.',
        })
        .expect(201);

      const ticketId = createRes.body.id;

      const res = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      expect(res.body.id).toBe(ticketId);
      expect(res.body.title).toBe('Humedad en techo');
      expect(res.body.property).toBeDefined();
      expect(res.body.createdByPerson).toBeDefined();
      expect(res.body.comments).toBeInstanceOf(Array);
    });

    it('inquilino can\'t access ticket on property not in their contracts → 404', async () => {
      const setup = await setupPortalWithContract('td-403');

      // Create a ticket on a different property via staff
      const otherProperty = await createProperty(setup.staff.accessToken);
      const staffTicketRes = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({
          propertyId: otherProperty.id,
          title: 'Staff ticket on other property',
          priority: 'Media',
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${staffTicketRes.body.id}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(404);

      expect(res.body.error).toBe('TICKET_NOT_FOUND');
    });
  });

  // ─── Comments ─────────────────────────────────────────

  describe('Comments', () => {
    it('inquilino adds comment → 201, comment has personId set', async () => {
      const setup = await setupPortalWithContract('tc-comment');

      const ticketRes = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Problema eléctrico',
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticketRes.body.id}/comments`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({ content: 'Se cortó la luz en la cocina' })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.content).toBe('Se cortó la luz en la cocina');
      expect(res.body.personId).toBe(setup.inquilino.id);
      expect(res.body.person).toBeDefined();
      expect(res.body.person.firstName).toBe('Ana');
    });

    it('inquilino comment appears in ticket detail', async () => {
      const setup = await setupPortalWithContract('tc-comment-timeline');

      const ticketRes = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Puerta trabada',
        })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticketRes.body.id}/comments`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({ content: 'No puedo cerrar la puerta del balcón' })
        .expect(201);

      const detailRes = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticketRes.body.id}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      const portalComments = detailRes.body.comments.filter(
        (c: any) => c.personId === setup.inquilino.id,
      );
      expect(portalComments.length).toBeGreaterThanOrEqual(1);
      expect(portalComments.some((c: any) => c.content === 'No puedo cerrar la puerta del balcón')).toBe(true);
    });
  });

  // ─── Staff Transitions Visible to Inquilino ──────────

  describe('Staff transitions visible to inquilino', () => {
    it('staff transitions ticket → inquilino sees updated status', async () => {
      const setup = await setupPortalWithContract('tt-transition');

      const ticketRes = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({
          propertyId: setup.property.id,
          title: 'Fuga de gas',
        })
        .expect(201);

      const ticketId = ticketRes.body.id;

      // Staff transitions to Asignado
      await request(app.getHttpServer())
        .post(`/api/tickets/${ticketId}/transition`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ status: TicketStatus.Asignado })
        .expect(200);

      // Inquilino fetches detail → should see Asignado
      const detailRes = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      expect(detailRes.body.status).toBe(TicketStatus.Asignado);
    });
  });

  // ─── Cross-Tenant Isolation ───────────────────────────

  describe('Cross-tenant isolation', () => {
    it('inquilino can\'t see tickets from other tenants', async () => {
      const setupA = await setupPortalWithContract('xt-a');

      // Create a ticket for tenant A
      await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setupA.portalTokens.accessToken}`)
        .send({
          propertyId: setupA.property.id,
          title: 'Ticket Tenant A',
        })
        .expect(201);

      // Setup tenant B with its own portal user + contract
      const setupB = await setupPortalWithContract('xt-b');

      // Create a ticket for tenant B
      await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setupB.portalTokens.accessToken}`)
        .send({
          propertyId: setupB.property.id,
          title: 'Ticket Tenant B',
        })
        .expect(201);

      // Tenant A's inquilino should only see their own ticket
      const resA = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${setupA.portalTokens.accessToken}`)
        .expect(200);

      expect(resA.body.data).toHaveLength(1);
      expect(resA.body.data[0].title).toBe('Ticket Tenant A');

      // Tenant B's inquilino should only see their own ticket
      const resB = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${setupB.portalTokens.accessToken}`)
        .expect(200);

      expect(resB.body.data).toHaveLength(1);
      expect(resB.body.data[0].title).toBe('Ticket Tenant B');
    });
  });

  // ─── Reclamos ajenos y notas internas (CP-1460 a CP-1469) ───

  /** Segundo inquilino con contrato propio sobre la misma propiedad y acceso al portal. */
  async function addSecondTenant(setup: Awaited<ReturnType<typeof setupPortalWithContract>>, prefix: string) {
    const token = setup.staff.accessToken;
    const inquilinoB = await createPersonWithRole(token, {
      firstName: 'Bruno',
      lastName: 'Otro',
      role: PersonRole.Inquilino,
      email: `${prefix}-inq-b@test.com`,
    });
    await request(app.getHttpServer())
      .post('/api/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        propertyId: setup.property.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2027-01-02T00:00:00.000Z',
        endDate: '2029-01-01T00:00:00.000Z',
        rentAmount: '160000.00',
        rentCurrency: 'ARS',
        depositAmount: '320000.00',
        depositCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        persons: [
          { personId: setup.propietario.id, role: PersonRole.Propietario },
          { personId: inquilinoB.id, role: PersonRole.Inquilino },
        ],
        guarantees: [],
        // El contrato de A no tiene fin real (ocupa sin fin): el de B decide que termina en su fin pactado (ADR-0023).
        closePrevious: { contractId: setup.contract.id, endsOn: '2027-01-01' },
      })
      .expect(201);
    const invitation = await createPortalInvitation(app, token, inquilinoB.id);
    await portalSetPassword(app, invitation.token, 'PortalPass123!');
    const login = await portalLogin(app, `${prefix}-inq-b@test.com`, 'PortalPass123!');
    return { inquilinoB, tokenB: login.tokens.accessToken as string };
  }

  async function portalCreateTicket(token: string, propertyId: string, title: string) {
    const res = await request(app.getHttpServer())
      .post('/api/portal/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ propertyId, title })
      .expect(201);
    return res.body;
  }

  async function staffComment(staffToken: string, ticketId: string, body: Record<string, unknown>) {
    const res = await request(app.getHttpServer())
      .post(`/api/tickets/${ticketId}/comments`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send(body)
      .expect(201);
    return res.body;
  }

  /** Persona con acceso al portal que figura en el contrato de `setup` con el rol dado. */
  async function addPortalParty(
    setup: Awaited<ReturnType<typeof setupPortalWithContract>>,
    prefix: string,
    role: PersonRole,
  ) {
    const person = await createPersonWithRole(setup.staff.accessToken, {
      firstName: 'Extra',
      lastName: prefix,
      role,
      email: `${prefix}@test.com`,
    });
    await prisma.baseClient.contractPerson.create({
      data: { tenantId: setup.tenantId, contractId: setup.contract.id, personId: person.id, role },
    });
    const invitation = await createPortalInvitation(app, setup.staff.accessToken, person.id);
    await portalSetPassword(app, invitation.token, 'PortalPass123!');
    const login = await portalLogin(app, `${prefix}@test.com`, 'PortalPass123!');
    return { person, token: login.tokens.accessToken as string };
  }

  /** Repite la consulta hasta que se cumple la condición o se acaba el tope. */
  async function eventually<T>(query: () => Promise<T>, done: (v: T) => boolean, timeoutMs = 8000): Promise<T> {
    const end = Date.now() + timeoutMs;
    let value = await query();
    while (!done(value) && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 100));
      value = await query();
    }
    return value;
  }

  async function portalList(token: string) {
    const res = await request(app.getHttpServer())
      .get('/api/portal/tickets')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return res.body.data.map((t: any) => t.id) as string[];
  }

  describe('Reclamos de otras personas de la misma propiedad', () => {
    it('CP-1460: el inquilino B no ve en el listado el reclamo del inquilino A', async () => {
      const setup = await setupPortalWithContract('cp1460');
      const { tokenB } = await addSecondTenant(setup, 'cp1460');
      await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Reclamo de A');

      const res = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);

      expect(res.body.data).toHaveLength(0);
      expect(res.body.meta.total).toBe(0);
    });

    it('CP-1461: abrir, comentar o adjuntar en el reclamo de A responde 404 para B', async () => {
      const setup = await setupPortalWithContract('cp1461');
      const { tokenB } = await addSecondTenant(setup, 'cp1461');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Reclamo de A');

      const detail = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);
      const missing = await request(app.getHttpServer())
        .get('/api/portal/tickets/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);
      expect(detail.body.error).toBe(missing.body.error);

      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ content: 'Intruso' })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${tokenB}`)
        .field('content', 'Intruso con foto')
        .attach('file', Buffer.from('no-es-una-imagen'), { filename: 'a.jpg', contentType: 'image/jpeg' })
        .expect(404);

      const comments = await prisma.baseClient.ticketComment.count({ where: { ticketId: ticket.id } });
      expect(comments).toBe(0);
    });

    it('CP-1462: el reclamo del personal vinculado al contrato de A no le aparece a B, y A sí lo ve', async () => {
      const setup = await setupPortalWithContract('cp1462');
      const { tokenB } = await addSecondTenant(setup, 'cp1462');
      const staffTicket = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({
          propertyId: setup.property.id,
          contractId: setup.contract.id,
          visibleToTenant: true,
          title: 'Reclamo del personal para el contrato de A',
          priority: 'Media',
        })
        .expect(201);

      const listB = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(listB.body.data).toHaveLength(0);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${staffTicket.body.id}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);

      const listA = await request(app.getHttpServer())
        .get('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);
      expect(listA.body.data.map((t: any) => t.id)).toContain(staffTicket.body.id);
    });
  });

  describe('Quién ve cada reclamo según su vínculo (CP-1462)', () => {
    it('CP-1462: un reclamo del personal es interno por defecto: vinculado al contrato no aparece hasta que se marca visible', async () => {
      const setup = await setupPortalWithContract('cp1462-int');
      const created = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ propertyId: setup.property.id, contractId: setup.contract.id, title: 'Interno', priority: 'Media' })
        .expect(201);
      expect(created.body.visibleToTenant).toBe(false);
      const auth = { Authorization: `Bearer ${setup.portalTokens.accessToken}` };

      expect(await portalList(setup.portalTokens.accessToken)).toEqual([]);
      await request(app.getHttpServer()).get(`/api/portal/tickets/${created.body.id}`).set(auth).expect(404);
      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${created.body.id}/comments`)
        .set(auth)
        .send({ content: 'No debería poder' })
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/tickets/${created.body.id}`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ visibleToTenant: true })
        .expect(200);
      expect(await portalList(setup.portalTokens.accessToken)).toEqual([created.body.id]);
      await request(app.getHttpServer()).get(`/api/portal/tickets/${created.body.id}`).set(auth).expect(200);

      await request(app.getHttpServer())
        .patch(`/api/tickets/${created.body.id}`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ visibleToTenant: false })
        .expect(200);
      expect(await portalList(setup.portalTokens.accessToken)).toEqual([]);
    });

    it('CP-1462: el reclamo que abre el inquilino queda visible para él y para sus co-inquilinos', async () => {
      const setup = await setupPortalWithContract('cp1462-own');
      const co = await addPortalParty(setup, 'cp1462-own-b', PersonRole.Inquilino);
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Propio');
      const stored = await prisma.baseClient.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
      expect(stored.visibleToTenant).toBe(true);
      expect(await portalList(setup.portalTokens.accessToken)).toEqual([ticket.id]);
      expect(await portalList(co.token)).toEqual([ticket.id]);
    });

    it('CP-1462: los co-inquilinos del mismo contrato ven el mismo reclamo', async () => {
      const setup = await setupPortalWithContract('cp1462-co');
      const co = await addPortalParty(setup, 'cp1462-co-b', PersonRole.Inquilino);
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Del contrato');

      expect(await portalList(co.token)).toEqual([ticket.id]);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${co.token}`)
        .expect(200);
    });

    it('CP-1462: un reclamo antiguo del portal sin contrato lo ve solo quien lo creó', async () => {
      const setup = await setupPortalWithContract('cp1462-old');
      const co = await addPortalParty(setup, 'cp1462-old-b', PersonRole.Inquilino);
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Antiguo');
      await prisma.baseClient.ticket.update({ where: { id: ticket.id }, data: { contractId: null } });

      expect(await portalList(setup.portalTokens.accessToken)).toEqual([ticket.id]);
      expect(await portalList(co.token)).toEqual([]);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${co.token}`)
        .expect(404);
    });

    it('CP-1462: un reclamo del personal sin contrato no lo ve nadie en el portal', async () => {
      const setup = await setupPortalWithContract('cp1462-nocon');
      const created = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ propertyId: setup.property.id, title: 'Sin contrato', priority: 'Media' })
        .expect(201);
      await prisma.baseClient.ticket.update({ where: { id: created.body.id }, data: { contractId: null } });

      expect(await portalList(setup.portalTokens.accessToken)).toEqual([]);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${created.body.id}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(404);
    });

    it('CP-1462: con el contrato rescindido sigue viendo lo suyo pero no abre reclamos nuevos', async () => {
      const setup = await setupPortalWithContract('cp1462-resc');
      const staffTicket = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({
          propertyId: setup.property.id,
          contractId: setup.contract.id,
          visibleToTenant: true,
          title: 'Del contrato',
          priority: 'Media',
        })
        .expect(201);
      const own = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Propio');
      await prisma.baseClient.contract.update({
        where: { id: setup.contract.id },
        data: { status: ContractStatus.Rescindido, isActive: false },
      });

      expect((await portalList(setup.portalTokens.accessToken)).sort()).toEqual([own.id, staffTicket.body.id].sort());
      const denied = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({ propertyId: setup.property.id, title: 'Nuevo' })
        .expect(403);
      expect(denied.body.error).toBe('PORTAL_ACCESS_DENIED');
    });

    it('CP-1462: el garante del contrato no ve ni abre los reclamos', async () => {
      const setup = await setupPortalWithContract('cp1462-gar');
      const garante = await addPortalParty(setup, 'cp1462-gar-g', PersonRole.Garante);
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Del inquilino');

      expect(await portalList(garante.token)).toEqual([]);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${garante.token}`)
        .expect(404);
      await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${garante.token}`)
        .send({ propertyId: setup.property.id, title: 'No debería' })
        .expect(403);
    });

    it('CP-1462: un inquilino de otra inmobiliaria no ve ni comenta el reclamo', async () => {
      const setupA = await setupPortalWithContract('cp1462-xa');
      const setupB = await setupPortalWithContract('cp1462-xb');
      const ticket = await portalCreateTicket(setupA.portalTokens.accessToken, setupA.property.id, 'De A');

      expect(await portalList(setupB.portalTokens.accessToken)).toEqual([]);
      await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${setupB.portalTokens.accessToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${setupB.portalTokens.accessToken}`)
        .send({ content: 'Ajeno' })
        .expect(404);
    });
  });

  describe('Campos que el portal no devuelve (CP-1468)', () => {
    it('CP-1468: ninguna respuesta del portal trae notas del proveedor, montos ni datos de contacto del personal', async () => {
      const setup = await setupPortalWithContract('cp1468');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Termotanque');
      await prisma.baseClient.ticket.update({
        where: { id: ticket.id },
        data: {
          providerNotes: 'TESTIGO-NOTAS-PROVEEDOR',
          estimatedAmount: '987654.32',
          costAmount: '123456.78',
          costCurrency: 'ARS',
          costPayer: 'Locador',
          preauthorizedAmount: '555555.55',
        },
      });
      await staffComment(setup.staff.accessToken, ticket.id, { content: 'TESTIGO-NOTA-INTERNA', internalNote: true });
      await staffComment(setup.staff.accessToken, ticket.id, { content: 'Visible', internalNote: false });

      const auth = { Authorization: `Bearer ${setup.portalTokens.accessToken}` };
      const created = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set(auth)
        .send({ propertyId: setup.property.id, title: 'Otro reclamo' })
        .expect(201);
      const comment = await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set(auth)
        .send({ content: 'Un comentario' })
        .expect(201);
      const list = await request(app.getHttpServer()).get('/api/portal/tickets').set(auth).expect(200);
      const detail = await request(app.getHttpServer()).get(`/api/portal/tickets/${ticket.id}`).set(auth).expect(200);

      for (const body of [created.body, comment.body, list.body, detail.body]) {
        const json = JSON.stringify(body);
        for (const testigo of [
          'TESTIGO',
          '987654',
          '123456.78',
          '555555',
          'providerNotes',
          'costAmount',
          'estimatedAmount',
          'preauthorized',
          'costPayer',
          'providerId',
          'imputedAt',
          'passwordHash',
          '@test.com',
        ]) {
          expect(json).not.toContain(testigo);
        }
      }
      // Y lo que el portal sí muestra sigue ahí.
      expect(detail.body.title).toBe('Termotanque');
      expect(detail.body.slaDeadline).toBeTruthy();
      expect(detail.body.comments.map((c: any) => c.content)).toEqual(['Visible', 'Un comentario']);
      expect(detail.body.property.title).toBeDefined();
    });
  });

  describe('Notas internas', () => {
    it('CP-1463: el portal no devuelve notas internas ni sus adjuntos y sí lo visible', async () => {
      const setup = await setupPortalWithContract('cp1463');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Humedad');

      const internal = await staffComment(setup.staff.accessToken, ticket.id, {
        content: 'NOTA-INTERNA-SECRETA',
        internalNote: true,
      });
      await staffComment(setup.staff.accessToken, ticket.id, {
        content: 'Mañana pasa el plomero',
        internalNote: false,
      });
      await prisma.baseClient.ticketAttachment.create({
        data: {
          tenantId: setup.tenantId,
          commentId: internal.id,
          url: 'https://archivos.prueba.test/secreta.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
        },
      });

      const res = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      const contents = res.body.comments.map((c: any) => c.content);
      expect(contents).toEqual(['Mañana pasa el plomero']);
      expect(JSON.stringify(res.body)).not.toContain('NOTA-INTERNA-SECRETA');
      expect(JSON.stringify(res.body)).not.toContain('secreta.jpg');
    });

    it('CP-1464: al comentar, el personal elige la visibilidad y por defecto es interna', async () => {
      const setup = await setupPortalWithContract('cp1464');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Gotera');

      const byDefault = await staffComment(setup.staff.accessToken, ticket.id, { content: 'Sin elegir' });
      const visible = await staffComment(setup.staff.accessToken, ticket.id, {
        content: 'Para el inquilino',
        internalNote: false,
      });
      expect(byDefault.internalNote).toBe(true);
      expect(visible.internalNote).toBe(false);

      // Con el cuerpo multipart el booleano llega como texto.
      const multipart = await request(app.getHttpServer())
        .post(`/api/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .field('content', 'Por multipart')
        .field('internalNote', 'false')
        .expect(201);
      expect(multipart.body.internalNote).toBe(false);
      await prisma.baseClient.ticketComment.delete({ where: { id: multipart.body.id } });

      const list = await request(app.getHttpServer())
        .get(`/api/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .expect(200);
      expect(list.body.map((c: any) => [c.content, c.internalNote])).toEqual([
        ['Sin elegir', true],
        ['Para el inquilino', false],
      ]);
    });

    it('CP-1465: el comentario del inquilino queda visible para él', async () => {
      const setup = await setupPortalWithContract('cp1465');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Puerta');
      const res = await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .send({ content: 'No cierra' })
        .expect(201);
      expect(res.body.internalNote).toBe(false);

      const detail = await request(app.getHttpServer())
        .get(`/api/portal/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);
      expect(detail.body.comments.map((c: any) => c.content)).toEqual(['No cierra']);
    });

    it('CP-1466: solo el comentario visible genera mensaje, a cada inquilino del contrato y sin repetir', async () => {
      const setup = await setupPortalWithContract('cp1466');
      const co = await addPortalParty(setup, 'cp1466-co', PersonRole.Inquilino);
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Ruido');
      await prisma.baseClient.messageOutbox.deleteMany();

      const internal = await staffComment(setup.staff.accessToken, ticket.id, {
        content: 'Contenido solo interno',
        internalNote: true,
      });
      const visible = await staffComment(setup.staff.accessToken, ticket.id, {
        content: 'Contenido para el inquilino',
        internalNote: false,
      });

      // La notificación se encola sin bloquear la respuesta: se reintenta hasta un tope.
      const messages = await eventually(
        () => prisma.baseClient.messageOutbox.findMany({ where: { relatedType: 'TicketComment' } }),
        (rows: any[]) => rows.length >= 2,
      );
      expect(messages.map((m: any) => m.relatedId)).toEqual([visible.id, visible.id]);
      expect(messages.map((m: any) => m.personId).sort()).toEqual([setup.inquilino.id, co.person.id].sort());
      expect(messages.map((m: any) => m.relatedId)).not.toContain(internal.id);
      expect(JSON.stringify(messages)).not.toContain('Contenido solo interno');
    });
  });

  describe('Avisos según la visibilidad del reclamo (CP-1466)', () => {
    it('CP-1466: un reclamo interno no avisa al inquilino aunque el comentario se pida visible; al marcarlo visible, sí', async () => {
      const setup = await setupPortalWithContract('cp1466-int');
      const created = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ propertyId: setup.property.id, contractId: setup.contract.id, title: 'Interno', priority: 'Media' })
        .expect(201);
      await prisma.baseClient.messageOutbox.deleteMany();

      const forced = await staffComment(setup.staff.accessToken, created.body.id, {
        content: 'Pedido visible en un reclamo interno',
        internalNote: false,
      });
      expect(forced.internalNote).toBe(true);

      await request(app.getHttpServer())
        .patch(`/api/tickets/${created.body.id}`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ visibleToTenant: true })
        .expect(200);
      const visible = await staffComment(setup.staff.accessToken, created.body.id, {
        content: 'Ahora sí',
        internalNote: false,
      });

      const messages = await eventually(
        () => prisma.baseClient.messageOutbox.findMany({ where: { relatedType: 'TicketComment' } }),
        (rows: any[]) => rows.length >= 1,
      );
      expect(messages.map((m: any) => m.relatedId)).toEqual([visible.id]);
    });

    it('CP-1466: el aviso de cambio de estado solo sale si el reclamo es visible para el inquilino', async () => {
      const setup = await setupPortalWithContract('cp1466-est');
      const ticket = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Estado');
      await prisma.baseClient.ticket.update({ where: { id: ticket.id }, data: { visibleToTenant: false } });
      await prisma.baseClient.messageOutbox.deleteMany();

      await request(app.getHttpServer())
        .post(`/api/tickets/${ticket.id}/transition`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ status: TicketStatus.Asignado })
        .expect(200);
      // Para no esperar a ciegas por algo que no debe pasar, se provoca un aviso que sí sale después.
      await prisma.baseClient.ticket.update({ where: { id: ticket.id }, data: { visibleToTenant: true } });
      await request(app.getHttpServer())
        .post(`/api/tickets/${ticket.id}/transition`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ status: TicketStatus.EnProgreso })
        .expect(200);

      const messages = await eventually(
        () => prisma.baseClient.messageOutbox.findMany({ where: { relatedType: 'Ticket' } }),
        (rows: any[]) => rows.length >= 1,
      );
      expect(messages).toHaveLength(1);
      expect(messages[0].idempotencyKey).toContain('Asignado->EnProgreso');
    });
  });

  describe('Alta de reclamos desde el portal', () => {
    it('CP-1467: guarda el contrato vigente del inquilino y calcula el plazo de atención', async () => {
      const setup = await setupPortalWithContract('cp1467');
      const created = await portalCreateTicket(setup.portalTokens.accessToken, setup.property.id, 'Termotanque');
      const stored = await prisma.baseClient.ticket.findUniqueOrThrow({ where: { id: created.id } });

      expect(stored.contractId).toBe(setup.contract.id);
      expect(stored.priority).toBe('Media');
      expect(stored.slaDeadline).not.toBeNull();
      expect(stored.slaDeadline!.getTime()).toBeGreaterThan(Date.now());
    });
  });

  // ─── Categories ───────────────────────────────────────

  describe('Categories', () => {
    it('GET /portal/categories returns active categories for tenant', async () => {
      const setup = await setupPortalWithContract('tc-categories');

      const res = await request(app.getHttpServer())
        .get('/api/portal/categories')
        .set('Authorization', `Bearer ${setup.portalTokens.accessToken}`)
        .expect(200);

      expect(res.body).toBeInstanceOf(Array);
      expect(res.body.length).toBeGreaterThanOrEqual(1);

      const cat = res.body.find((c: any) => c.name === 'Plomería');
      expect(cat).toBeDefined();
      expect(cat.id).toBe(setup.category.id);
      expect(cat.icon).toBe('🔧');
    });
  });

  // ─── Fotos: claves y contenido ────────────────────────

  describe('Fotos del portal', () => {
    const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    const storage = () => app.get(OBJECT_STORAGE) as unknown as FakeObjectStorage;
    let before: number;

    beforeEach(() => {
      before = storage().objects.size;
    });

    /** Claves de los objetos privados guardados desde el comienzo de la prueba. */
    const keys = (): string[] => [...storage().objects.keys()].slice(before).map((k) => k.replace(/^private:/, ''));
    const image = () =>
      sharp({ create: { width: 16, height: 16, channels: 3, background: '#336699' } }).png().toBuffer();

    it('CP-1649 — la foto del reclamo y la del comentario se guardan cifradas con claves opacas aunque el nombre sea malicioso', async () => {
      const setup = await setupPortalWithContract('cp1649');
      const png = await image();
      const token = setup.portalTokens.accessToken;

      const created = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${token}`)
        .field('propertyId', setup.property.id)
        .field('title', 'Con foto')
        .attach('file', png, { filename: 'a./properties/x', contentType: 'image/png' })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${created.body.id}/comments`)
        .set('Authorization', `Bearer ${token}`)
        .field('content', 'otra foto')
        .attach('file', png, { filename: '../../properties/y.jpg', contentType: 'image/jpeg' })
        .expect(201);

      expect(keys()).toHaveLength(4);
      for (const key of keys()) {
        expect(key).toMatch(new RegExp(`^v1/${setup.tenantId}/${UUID}$`));
      }
    });

    it('CP-1633 — una foto con cabecera JPEG y datos corruptos da 400 INVALID_IMAGE sin dejar reclamo ni comentario', async () => {
      const setup = await setupPortalWithContract('cp1633');
      const token = setup.portalTokens.accessToken;
      const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), Buffer.from('no es una imagen')]);

      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${token}`)
        .field('propertyId', setup.property.id)
        .field('title', 'Foto rota')
        .attach('file', corrupt, { filename: 'foto.jpg', contentType: 'image/jpeg' })
        .expect(400);
      expect(res.body.error).toBe('INVALID_IMAGE');
      expect(await prisma.baseClient.ticket.count({ where: { title: 'Foto rota' } })).toBe(0);

      const ticket = await portalCreateTicket(token, setup.property.id, 'Sin foto');
      await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${token}`)
        .field('content', 'foto rota')
        .attach('file', corrupt, { filename: 'foto.jpg', contentType: 'image/jpeg' })
        .expect(400);
      expect(await prisma.baseClient.ticketComment.count({ where: { ticketId: ticket.id } })).toBe(0);
      expect(keys()).toHaveLength(0);
    });

    it('CP-1649 — contenido que no es imagen da 400 FILE_TYPE_NOT_ALLOWED sin crear el reclamo ni el comentario', async () => {
      const setup = await setupPortalWithContract('cp1649b');
      const token = setup.portalTokens.accessToken;
      const pdf = Buffer.from('%PDF-1.7\n');

      const res = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${token}`)
        .field('propertyId', setup.property.id)
        .field('title', 'Con PDF')
        .attach('file', pdf, { filename: 'foto.png', contentType: 'image/png' })
        .expect(400);
      expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      expect(await prisma.baseClient.ticket.count({ where: { title: 'Con PDF' } })).toBe(0);

      const ticket = await portalCreateTicket(token, setup.property.id, 'Sin foto');
      const res2 = await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${token}`)
        .field('content', 'html')
        .attach('file', Buffer.from('<html></html>'), { filename: 'foto.jpg', contentType: 'image/jpeg' })
        .expect(400);
      expect(res2.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      expect(await prisma.baseClient.ticketComment.count({ where: { ticketId: ticket.id } })).toBe(0);
      expect(keys()).toHaveLength(0);
    });
  });

  // ─── Adjuntos cifrados: quién abre cada foto ──────────

  describe('Adjuntos de reclamos en el almacén cifrado', () => {
    const MISSING = '00000000-0000-4000-8000-000000000000';
    const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const photo = () => sharp({ create: { width: 640, height: 480, channels: 3, background: '#aa5533' } }).jpeg().toBuffer();
    const storage = () => app.get(OBJECT_STORAGE) as unknown as FakeObjectStorage;
    const staffOpen = (token: string, id: string, query = '') =>
      request(app.getHttpServer()).get(`/api/files/${id}${query}`).set('Authorization', `Bearer ${token}`).buffer(true).parse(binary);
    const portalOpen = (token: string | null, id: string, query = '') => {
      const req = request(app.getHttpServer()).get(`/api/portal/files/${id}${query}`).buffer(true).parse(binary);
      return token ? req.set('Authorization', `Bearer ${token}`) : req;
    };
    const errorOf = (res: request.Response) => {
      const { correlationId: _c, timestamp: _t, ...rest } = JSON.parse(res.body.toString('utf8')) as Record<string, unknown>;
      return rest;
    };

    /** Un comentario del personal con foto, en el ticket indicado. */
    async function staffPhotoComment(token: string, ticketId: string, internalNote: boolean) {
      const res = await request(app.getHttpServer())
        .post(`/api/tickets/${ticketId}/comments`)
        .set('Authorization', `Bearer ${token}`)
        .field('content', internalNote ? 'Nota con foto' : 'Mirá la foto')
        .field('internalNote', String(internalNote))
        .attach('file', await photo(), { filename: 'foto.jpg', contentType: 'image/jpeg' })
        .expect(201);
      return res.body as { id: string; internalNote: boolean; attachments: Array<{ fileId: string; thumbFileId: string }> };
    }

    /** La inmobiliaria A con su inquilino, un segundo inquilino de otro contrato y otra inmobiliaria con el suyo. */
    async function scenario(prefix: string) {
      const setup = await setupPortalWithContract(`${prefix}-a`);
      const { tokenB } = await addSecondTenant(setup, prefix);
      const other = await setupPortalWithContract(`${prefix}-o`);
      return { setup, tokenA: setup.portalTokens.accessToken as string, tokenB, other };
    }

    /** Un reclamo del personal para el contrato de A, visible o no para el inquilino. */
    async function staffTicket(setup: Awaited<ReturnType<typeof setupPortalWithContract>>, visibleToTenant: boolean) {
      const res = await request(app.getHttpServer())
        .post('/api/tickets')
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ propertyId: setup.property.id, contractId: setup.contract.id, visibleToTenant, title: 'Reclamo del personal', priority: 'Media' })
        .expect(201);
      return res.body as { id: string };
    }

    it('CP-3903 — la foto del reclamo se guarda cifrada: el comentario trae fileId y miniatura sin dirección, y el objeto no es la imagen', async () => {
      const { setup, tokenA } = await scenario('cp3903');
      const created = await request(app.getHttpServer())
        .post('/api/portal/tickets')
        .set('Authorization', `Bearer ${tokenA}`)
        .field('propertyId', setup.property.id)
        .field('title', 'Con foto cifrada')
        .attach('file', await photo(), { filename: 'mi foto.jpg', contentType: 'image/jpeg' })
        .expect(201);
      const detail = await request(app.getHttpServer()).get(`/api/portal/tickets/${created.body.id}`).set('Authorization', `Bearer ${tokenA}`).expect(200);
      const [attachment] = detail.body.comments.flatMap((c: any) => c.attachments);
      expect(attachment).toMatchObject({ url: null, thumbnailUrl: null, fileId: expect.any(String), thumbFileId: expect.any(String), mimeType: 'image/jpeg' });

      const row = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: attachment.fileId } });
      expect(row).toMatchObject({ purpose: 'TicketPhoto', dataClass: 'Interno', ownerType: 'Ticket', ownerId: created.body.id, uploadedByPersonId: setup.inquilino.id });
      expect(row.objectKey).toMatch(new RegExp(`^v1/${setup.tenantId}/[0-9a-f-]{36}$`));
      const stored = storage().raw('private', row.objectKey)!;
      expect(stored.subarray(0, 3)).not.toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(JSON.stringify(detail.body)).not.toContain(row.objectKey);
      const thumb = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: attachment.thumbFileId } });
      expect(thumb).toMatchObject({ variant: 'Miniatura', parentId: attachment.fileId });
    });

    it('CP-3904 — matriz de acceso a la foto de un comentario visible: personal de la inmobiliaria, otra inmobiliaria, inquilino dueño, otro inquilino y sin sesión', async () => {
      const { setup, tokenA, tokenB, other } = await scenario('cp3904');
      const ticket = await staffTicket(setup, true);
      const comment = await staffPhotoComment(setup.staff.accessToken, ticket.id, false);
      const { fileId, thumbFileId } = comment.attachments[0];
      expect(thumbFileId).toBeDefined();

      // El personal de la inmobiliaria, por la ruta de siempre.
      const staff = await staffOpen(setup.staff.accessToken, fileId, '?disposition=inline').expect(200);
      expect(staff.headers['content-type']).toBe('image/jpeg');
      expect(staff.headers['content-disposition']).toMatch(/^inline/);
      expect(staff.body.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      await staffOpen(setup.staff.accessToken, fileId, '?variant=thumb').expect(200);

      // Otra inmobiliaria: el mismo 404 que un id que no existe.
      const foreign = await staffOpen(other.staff.accessToken, fileId).expect(404);
      const missing = await staffOpen(other.staff.accessToken, MISSING).expect(404);
      expect(errorOf(foreign)).toEqual(errorOf(missing));
      await portalOpen(other.portalTokens.accessToken, fileId).expect(404);

      // El inquilino del contrato la ve, también la miniatura.
      const own = await portalOpen(tokenA, fileId, '?disposition=inline').expect(200);
      expect(own.body.equals(staff.body)).toBe(true);
      // El portal no deja copias en la caché: el inquilino pierde el acceso en cuanto el reclamo deja de serle visible.
      expect(own.headers['cache-control']).toBe('no-store');
      expect(own.headers['x-content-type-options']).toBe('nosniff');
      await portalOpen(tokenA, fileId, '?variant=thumb').expect(200);

      // Otro inquilino de la misma inmobiliaria y sin sesión.
      const otherTenant = await portalOpen(tokenB, fileId).expect(404);
      expect(errorOf(otherTenant)).toEqual(errorOf(await portalOpen(tokenB, MISSING).expect(404)));
      await portalOpen(tokenB, fileId, '?variant=thumb').expect(404);
      await portalOpen(null, fileId).expect(401);
    });

    it('CP-3905 — la foto de una nota interna no se abre desde el portal ni por id, y el personal sí la ve', async () => {
      const { setup, tokenA } = await scenario('cp3905');
      const ticket = await staffTicket(setup, true);
      const internal = await staffPhotoComment(setup.staff.accessToken, ticket.id, true);
      const { fileId, thumbFileId } = internal.attachments[0];
      expect(thumbFileId).toBeDefined();
      await staffOpen(setup.staff.accessToken, fileId).expect(200);
      await portalOpen(tokenA, fileId).expect(404);
      await portalOpen(tokenA, fileId, '?variant=thumb').expect(404);
      // Ni siquiera el detalle del reclamo la menciona.
      const detail = await request(app.getHttpServer()).get(`/api/portal/tickets/${ticket.id}`).set('Authorization', `Bearer ${tokenA}`).expect(200);
      expect(JSON.stringify(detail.body)).not.toContain(fileId);
    });

    it('CP-3906 — la foto de un reclamo interno (no visible para el inquilino) no se abre desde el portal aunque sea de su contrato', async () => {
      const { setup, tokenA } = await scenario('cp3906');
      const hidden = await staffTicket(setup, false);
      const comment = await staffPhotoComment(setup.staff.accessToken, hidden.id, false);
      expect(comment.internalNote).toBe(true);
      const { fileId } = comment.attachments[0];
      await staffOpen(setup.staff.accessToken, fileId).expect(200);
      await portalOpen(tokenA, fileId).expect(404);
    });

    it('CP-3907 — un comentario del inquilino con foto lo abre su autor y el personal; el otro inquilino no', async () => {
      const { setup, tokenA, tokenB } = await scenario('cp3907');
      const ticket = await portalCreateTicket(tokenA, setup.property.id, 'Humedad');
      const res = await request(app.getHttpServer())
        .post(`/api/portal/tickets/${ticket.id}/comments`)
        .set('Authorization', `Bearer ${tokenA}`)
        .field('content', 'Así quedó')
        .attach('file', await photo(), { filename: 'a.jpg', contentType: 'image/jpeg' })
        .expect(201);
      const { fileId, thumbFileId } = res.body.attachments[0];
      expect(res.body.attachments[0]).toMatchObject({ url: null, thumbnailUrl: null });
      expect(thumbFileId).toBeDefined();
      await portalOpen(tokenA, fileId).expect(200);
      await staffOpen(setup.staff.accessToken, fileId).expect(200);
      await portalOpen(tokenB, fileId).expect(404);
    });

    it('CP-3908 — el registro de accesos guarda a quién se abrió y a quién se rechazó, sin nombres ni contenido', async () => {
      const { setup, tokenA, tokenB } = await scenario('cp3908');
      const ticket = await staffTicket(setup, true);
      const { fileId } = (await staffPhotoComment(setup.staff.accessToken, ticket.id, false)).attachments[0];
      await portalOpen(tokenA, fileId).expect(200);
      await portalOpen(tokenB, fileId).expect(404);
      const rows = await rawPrisma().sensitiveAccessLog.findMany({
        where: { tenantId: setup.tenantId, subjectId: fileId, actorType: 'Portal' },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows.map((r) => [r.outcome, r.reason, r.action])).toEqual([
        ['Granted', null, 'Download'],
        ['Denied', 'NOT_OWNER', 'Download'],
      ]);
      expect(rows[0].actorId).toBe(setup.inquilino.id);
    });

    it('CP-3909 — los adjuntos anteriores, con su dirección y sin fileId, se siguen viendo por el detalle', async () => {
      const { setup, tokenA } = await scenario('cp3909');
      const ticket = await portalCreateTicket(tokenA, setup.property.id, 'Viejo');
      const comment = await staffComment(setup.staff.accessToken, ticket.id, { content: 'Foto de antes', internalNote: false });
      await prisma.baseClient.ticketAttachment.create({
        data: {
          tenantId: setup.tenantId,
          commentId: comment.id,
          url: 'https://archivos.prueba.test/vieja.jpg',
          thumbnailUrl: 'https://archivos.prueba.test/vieja-t.jpg',
          mimeType: 'image/jpeg',
        },
      });
      const portal = await request(app.getHttpServer()).get(`/api/portal/tickets/${ticket.id}`).set('Authorization', `Bearer ${tokenA}`).expect(200);
      const legacy = portal.body.comments.flatMap((c: any) => c.attachments)[0];
      expect(legacy).toMatchObject({ url: 'https://archivos.prueba.test/vieja.jpg', fileId: null, thumbFileId: null });
      const staff = await request(app.getHttpServer()).get(`/api/tickets/${ticket.id}/comments`).set('Authorization', `Bearer ${setup.staff.accessToken}`).expect(200);
      expect(staff.body.flatMap((c: any) => c.attachments)[0]).toMatchObject({ url: 'https://archivos.prueba.test/vieja.jpg', fileId: null });
    });

    it('CP-3910 — el tipo y el tamaño se miden por el contenido: un PDF o un HTML con nombre de foto, un HEIC y una imagen de más de 10 MB no entran, en el personal ni en el portal', async () => {
      const { setup, tokenA } = await scenario('cp3910');
      const ticket = await staffTicket(setup, true);
      const before = storage().objects.size;
      const post = (url: string, token: string, body: Buffer, name: string, type = 'image/jpeg') =>
        request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${token}`).field('content', 'x').attach('file', body, { filename: name, contentType: type });
      const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(32)]);
      for (const [body, code] of [
        [Buffer.from('%PDF-1.7\n'), 'FILE_TYPE_NOT_ALLOWED'],
        [Buffer.from('<html><script>alert(1)</script></html>'), 'FILE_TYPE_NOT_ALLOWED'],
        [heic, 'HEIC_NOT_SUPPORTED'],
      ] as const) {
        const staff = await post(`/api/tickets/${ticket.id}/comments`, setup.staff.accessToken, body, 'foto.jpg').expect(400);
        expect(staff.body.error).toBe(code);
        const portal = await post(`/api/portal/tickets/${ticket.id}/comments`, tokenA, body, 'foto.jpg').expect(400);
        expect(portal.body.error).toBe(code);
      }
      // Una imagen de más de 10 MB: la firma de un JPEG seguida de relleno, en las dos rutas.
      const oversized = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(11 * 1024 * 1024)]);
      const bigStaff = await post(`/api/tickets/${ticket.id}/comments`, setup.staff.accessToken, oversized, 'grande.jpg');
      const bigPortal = await post(`/api/portal/tickets/${ticket.id}/comments`, tokenA, oversized, 'grande.jpg');
      expect([bigStaff.status, bigPortal.status]).toEqual([413, 413]);
      expect(await prisma.baseClient.ticketComment.count({ where: { ticketId: ticket.id } })).toBe(0);
      expect(storage().objects.size).toBe(before);
    });

    it('CP-3930 — revocación: el reclamo pasa a interno después de abrir la foto y el inquilino recibe 404 (y la respuesta no se guarda en caché)', async () => {
      const { setup, tokenA } = await scenario('cp3930');
      const ticket = await staffTicket(setup, true);
      const { attachments } = await staffPhotoComment(setup.staff.accessToken, ticket.id, false);
      const { fileId, thumbFileId } = attachments[0];
      const opened = await portalOpen(tokenA, fileId).expect(200);
      expect(opened.headers['cache-control']).toBe('no-store');
      expect((await portalOpen(tokenA, fileId, '?variant=thumb').expect(200)).headers['cache-control']).toBe('no-store');
      expect(thumbFileId).toBeDefined();

      await request(app.getHttpServer())
        .patch(`/api/tickets/${ticket.id}`)
        .set('Authorization', `Bearer ${setup.staff.accessToken}`)
        .send({ visibleToTenant: false })
        .expect(200);
      await portalOpen(tokenA, fileId).expect(404);
      await portalOpen(tokenA, fileId, '?variant=thumb').expect(404);
      await staffOpen(setup.staff.accessToken, fileId).expect(200);
    });

    it('CP-3931 — el portal no abre propósitos del personal ni documentos de contrato: la foto de una propiedad, un documento de contrato, el Libro IVA y una boleta responden 404', async () => {
      const { setup, tokenA } = await scenario('cp3931');
      const make = (purpose: 'PropertyPhoto' | 'ContractDocument' | 'LibroIva' | 'BillPdf', ownerType: 'Property' | 'Contract' | 'Tenant' | 'BillDocument', ownerId: string, mimeType: string) => {
        const id = randomUUID();
        return rawPrisma()
          .storedFile.create({
            data: {
              id,
              tenantId: setup.tenantId,
              ownerType,
              ownerId,
              purpose,
              dataClass: purpose === 'ContractDocument' ? 'Sensible' : 'Interno',
              objectKey: `v1/${setup.tenantId}/${id}`,
              mimeType,
              sizeBytes: 10,
              storedBytes: 40,
              storedSha256: 'a'.repeat(64),
              dekWrapped: new Uint8Array(67),
              sharedWith: ['Inquilino', 'Propietario'],
            },
          })
          .then((row) => row.id);
      };
      const ids = [
        await make('PropertyPhoto', 'Property', randomUUID(), 'image/jpeg'),
        await make('ContractDocument', 'Contract', randomUUID(), 'application/pdf'),
        await make('LibroIva', 'Tenant', setup.tenantId, 'application/pdf'),
        await make('BillPdf', 'BillDocument', randomUUID(), 'application/pdf'),
      ];
      const missing = errorOf(await portalOpen(tokenA, MISSING).expect(404));
      for (const id of ids) {
        expect(errorOf(await portalOpen(tokenA, id).expect(404))).toEqual(missing);
        await portalOpen(tokenA, id, '?variant=thumb').expect(404);
      }
      const denied = await rawPrisma().sensitiveAccessLog.count({ where: { subjectId: { in: ids }, outcome: 'Denied' } });
      expect(denied).toBeGreaterThanOrEqual(ids.length);
    });

    it('CP-3932 — el rechazo por origen no delata que el archivo existe: quien no es dueño recibe el mismo 404, el dueño el 403', async () => {
      const { setup, tokenA, tokenB } = await scenario('cp3932');
      const ticket = await staffTicket(setup, true);
      const { attachments } = await staffPhotoComment(setup.staff.accessToken, ticket.id, false);
      const { fileId } = attachments[0];
      const crossSite = (token: string, id: string) =>
        portalOpen(token, id).set('Sec-Fetch-Site', 'cross-site');
      const foreign = await crossSite(tokenB, fileId).expect(404);
      const missing = await crossSite(tokenB, MISSING).expect(404);
      expect(errorOf(foreign)).toEqual(errorOf(missing));
      await crossSite(tokenA, fileId).expect(403);
    });

    it('CP-3933 — el reclamo con foto es atómico: si el almacenamiento falla no queda el reclamo, y el reintento no lo duplica', async () => {
      const { setup, tokenA } = await scenario('cp3933');
      const count = () => prisma.baseClient.ticket.count({ where: { propertyId: setup.property.id, title: 'Atómico' } });
      const send = async () =>
        request(app.getHttpServer())
          .post('/api/portal/tickets')
          .set('Authorization', `Bearer ${tokenA}`)
          .field('propertyId', setup.property.id)
          .field('title', 'Atómico')
          .attach('file', await photo(), { filename: 'a.jpg', contentType: 'image/jpeg' });
      const put = jest.spyOn(storage(), 'put').mockRejectedValueOnce(new Error('almacenamiento caído'));
      try {
        expect((await send()).status).toBeGreaterThanOrEqual(500);
      } finally {
        put.mockRestore();
      }
      expect(await count()).toBe(0);
      const ok = await send();
      expect(ok.status).toBe(201);
      expect(await count()).toBe(1);
      const detail = await request(app.getHttpServer()).get(`/api/portal/tickets/${ok.body.id}`).set('Authorization', `Bearer ${tokenA}`).expect(200);
      expect(detail.body.comments.flatMap((c: any) => c.attachments)).toHaveLength(1);
    });
  });
});
