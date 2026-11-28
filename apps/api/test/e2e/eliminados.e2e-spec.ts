import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyType,
} from '@realfy/shared';

describe('Los registros eliminados no aparecen en los listados (e2e)', () => {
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

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function admin(email: string) {
    return registerUser(app, {
      email,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
  }

  const idsOf = (body: any): string[] => (body.items ?? body.data ?? body).map((r: any) => r.id);

  async function expectOculto(token: string, listUrl: string, id: string) {
    // Sin parámetros, como lo pide la web.
    const sin = await request(app.getHttpServer()).get(listUrl).set(auth(token)).expect(200);
    expect(idsOf(sin.body)).not.toContain(id);
    // Con isActive=false aparece solo en la vista de eliminados.
    const inactivos = await request(app.getHttpServer())
      .get(`${listUrl}?isActive=false`)
      .set(auth(token))
      .expect(200);
    expect(idsOf(inactivos.body)).toContain(id);
    const activos = await request(app.getHttpServer())
      .get(`${listUrl}?isActive=true`)
      .set(auth(token))
      .expect(200);
    expect(idsOf(activos.body)).not.toContain(id);
  }

  it('CP-1470 — una persona eliminada deja de listarse sin parámetros', async () => {
    const user = await admin('admin@eliminados-persona.test');
    const viva = await request(app.getHttpServer())
      .post('/api/persons')
      .set(auth(user.accessToken))
      .send({ firstName: 'Ana', lastName: 'Vigente' })
      .expect(201);
    const baja = await request(app.getHttpServer())
      .post('/api/persons')
      .set(auth(user.accessToken))
      .send({ firstName: 'Beto', lastName: 'Eliminado' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/persons/${baja.body.id}`)
      .set(auth(user.accessToken))
      .expect(200);

    const res = await request(app.getHttpServer())
      .get('/api/persons')
      .set(auth(user.accessToken))
      .expect(200);
    expect(idsOf(res.body)).toContain(viva.body.id);
    await expectOculto(user.accessToken, '/api/persons', baja.body.id);
  });

  it('CP-1471 — una propiedad eliminada deja de listarse sin parámetros', async () => {
    const user = await admin('admin@eliminados-propiedad.test');
    const baja = await request(app.getHttpServer())
      .post('/api/properties')
      .set(auth(user.accessToken))
      .send({ title: 'Unidad eliminada', type: PropertyType.Departamento })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/properties/${baja.body.id}`)
      .set(auth(user.accessToken))
      .expect(200);
    await expectOculto(user.accessToken, '/api/properties', baja.body.id);
  });

  it('CP-1472 — un lead eliminado deja de listarse sin parámetros', async () => {
    const user = await admin('admin@eliminados-lead.test');
    const pipelines = await request(app.getHttpServer())
      .get('/api/pipelines')
      .set(auth(user.accessToken))
      .expect(200);
    const baja = await request(app.getHttpServer())
      .post('/api/leads')
      .set(auth(user.accessToken))
      .send({
        firstName: 'Lara',
        lastName: 'Consulta',
        email: 'lara@eliminados.test',
        pipelineId: pipelines.body[0].id,
        source: 'WebInquiry',
      })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/leads/${baja.body.id}`)
      .set(auth(user.accessToken))
      .expect(200);
    await expectOculto(user.accessToken, '/api/leads', baja.body.id);
  });

  it('CP-1473 — un proveedor eliminado deja de listarse sin parámetros', async () => {
    const user = await admin('admin@eliminados-proveedor.test');
    const baja = await request(app.getHttpServer())
      .post('/api/providers')
      .set(auth(user.accessToken))
      .send({
        firstName: 'Carlos',
        lastName: 'Plomero',
        rubros: ['Plomería'],
        coverageZones: ['Buenos Aires'],
      })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/providers/${baja.body.id}`)
      .set(auth(user.accessToken))
      .expect(200);
    await expectOculto(user.accessToken, '/api/providers', baja.body.id);
  });

  // ─── No se puede usar lo eliminado ──────────────────

  const http = () => request(app.getHttpServer());

  async function persona(token: string, firstName: string, role?: PersonRole) {
    const res = await http().post('/api/persons').set(auth(token)).send({ firstName, lastName: 'Prueba' }).expect(201);
    if (role) await http().post(`/api/persons/${res.body.id}/roles`).set(auth(token)).send({ role }).expect(201);
    return res.body;
  }

  async function propiedad(token: string, title = 'Unidad de prueba') {
    const res = await http()
      .post('/api/properties')
      .set(auth(token))
      .send({ title, type: PropertyType.Departamento })
      .expect(201);
    return res.body;
  }

  const contratoBody = (propertyId: string, ownerId: string, tenantId: string) => ({
    propertyId,
    contractType: ContractType.Alquiler,
    status: ContractStatus.Borrador,
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2028-01-01T00:00:00.000Z',
    rentAmount: '150000.00',
    adjustmentType: AdjustmentType.IPC,
    adjustmentPeriod: AdjustmentPeriod.Trimestral,
    persons: [
      { personId: ownerId, role: PersonRole.Propietario },
      { personId: tenantId, role: PersonRole.Inquilino },
    ],
  });

  it('CP-1474 — un contrato no se crea con una persona o una propiedad eliminada', async () => {
    const user = await admin('admin@eliminados-contrato.test');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenio', PersonRole.Propietario);
    const tenant = await persona(token, 'Inquilino', PersonRole.Inquilino);
    const property = await propiedad(token);
    await http().delete(`/api/persons/${tenant.id}`).set(auth(token)).expect(200);

    const conPersona = await http()
      .post('/api/contracts')
      .set(auth(token))
      .send(contratoBody(property.id, owner.id, tenant.id));
    expect(conPersona.status).toBe(409);
    expect(conPersona.body.error).toBe('PERSON_INACTIVE');

    const otro = await persona(token, 'Otro', PersonRole.Inquilino);
    await http().delete(`/api/properties/${property.id}`).set(auth(token)).expect(200);
    const conPropiedad = await http()
      .post('/api/contracts')
      .set(auth(token))
      .send(contratoBody(property.id, owner.id, otro.id));
    expect(conPropiedad.status).toBe(409);
    expect(conPropiedad.body.error).toBe('PROPERTY_INACTIVE');
  });

  it('CP-1475 — ticket, lead, venta y titularidad rechazan lo eliminado con 409', async () => {
    const user = await admin('admin@eliminados-usos.test');
    const token = user.accessToken;
    const property = await propiedad(token);
    const person = await persona(token, 'Titular');
    const pipelines = await http().get('/api/pipelines').set(auth(token)).expect(200);
    await http().delete(`/api/properties/${property.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${person.id}`).set(auth(token)).expect(200);

    const ticket = await http()
      .post('/api/tickets')
      .set(auth(token))
      .send({ propertyId: property.id, title: 'Gotera' });
    expect([ticket.status, ticket.body.error]).toEqual([409, 'PROPERTY_INACTIVE']);

    const venta = await http().post('/api/sales-operations').set(auth(token)).send({ propertyId: property.id });
    expect([venta.status, venta.body.error]).toEqual([409, 'PROPERTY_INACTIVE']);

    const lead = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ personId: person.id, pipelineId: pipelines.body[0].id, source: 'WebInquiry' });
    expect([lead.status, lead.body.error]).toEqual([409, 'PERSON_INACTIVE']);

    const vigente = await propiedad(token, 'Vigente');
    const titularidad = await http()
      .post(`/api/properties/${vigente.id}/ownerships`)
      .set(auth(token))
      .send({ personId: person.id });
    expect([titularidad.status, titularidad.body.error]).toEqual([409, 'PERSON_INACTIVE']);
  });

  it('CP-1476 — una persona con contrato en Borrador no se elimina y el error nombra el contrato', async () => {
    const user = await admin('admin@eliminados-persona-contrato.test');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenio', PersonRole.Propietario);
    const tenant = await persona(token, 'Inquilino', PersonRole.Inquilino);
    const property = await propiedad(token, 'Torre Norte 4B');
    await http().post('/api/contracts').set(auth(token)).send(contratoBody(property.id, owner.id, tenant.id)).expect(201);

    for (const parte of [owner, tenant]) {
      const res = await http().delete(`/api/persons/${parte.id}`).set(auth(token));
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('PERSON_HAS_OPEN_CONTRACTS');
      expect(res.body.message).toContain('Torre Norte 4B');
    }
    const libre = await persona(token, 'Libre');
    await http().delete(`/api/persons/${libre.id}`).set(auth(token)).expect(200);
  });

  it('CP-1477 — una propiedad con contrato en Borrador no se elimina; sin contrato se elimina y apaga sus servicios', async () => {
    const user = await admin('admin@eliminados-propiedad-contrato.test');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenio', PersonRole.Propietario);
    const tenant = await persona(token, 'Inquilino', PersonRole.Inquilino);
    const ocupada = await propiedad(token, 'Ocupada');
    await http().post('/api/contracts').set(auth(token)).send(contratoBody(ocupada.id, owner.id, tenant.id)).expect(201);
    const bloqueo = await http().delete(`/api/properties/${ocupada.id}`).set(auth(token));
    expect(bloqueo.status).toBe(409);
    expect(bloqueo.body.error).toBe('PROPERTY_HAS_ACTIVE_CONTRACTS');

    const libre = await propiedad(token, 'Libre');
    const servicio = await http()
      .post('/api/services')
      .set(auth(token))
      .send({ propertyId: libre.id, serviceType: 'Electricidad', providerName: 'EPEC', amount: 15000, currency: 'ARS', dueDay: 15 })
      .expect(201);
    await http().delete(`/api/properties/${libre.id}`).set(auth(token)).expect(200);
    const raw = await prisma.baseClient.service.findUnique({ where: { id: servicio.body.id } });
    expect(raw!.isActive).toBe(false);
  });

  it('CP-1478 — el panel y la analítica del embudo no cuentan lo eliminado', async () => {
    const user = await admin('admin@eliminados-panel.test');
    const token = user.accessToken;
    const vigente = await propiedad(token, 'Vigente');
    const baja = await propiedad(token, 'Eliminada');
    for (const p of [vigente, baja]) {
      await http()
        .post('/api/services')
        .set(auth(token))
        .send({ propertyId: p.id, serviceType: 'Gas', providerName: 'ECOGAS', amount: 1000, currency: 'ARS', dueDay: 10 })
        .expect(201);
    }
    const antes = await http().get('/api/dashboard/stats').set(auth(token)).expect(200);
    expect([antes.body.totalProperties, antes.body.totalServices]).toEqual([2, 2]);
    await http().delete(`/api/properties/${baja.id}`).set(auth(token)).expect(200);
    const despues = await http().get('/api/dashboard/stats').set(auth(token)).expect(200);
    expect([despues.body.totalProperties, despues.body.totalServices]).toEqual([1, 1]);

    const pipelines = await http().get('/api/pipelines').set(auth(token)).expect(200);
    const crear = (email: string) =>
      http()
        .post('/api/leads')
        .set(auth(token))
        .send({ firstName: 'Lead', lastName: email, email, pipelineId: pipelines.body[0].id, source: 'WebInquiry' })
        .expect(201);
    await crear('a@eliminados-embudo.test');
    const lead = await crear('b@eliminados-embudo.test');
    const total = async () => {
      const res = await http().get('/api/reports/pipelineAnalytics').set(auth(token)).expect(200);
      return res.body.rows.reduce((sum: number, r: any) => sum + Number(r.leadsActuales), 0);
    };
    expect(await total()).toBe(2);
    await http().delete(`/api/leads/${lead.body.id}`).set(auth(token)).expect(200);
    expect(await total()).toBe(1);
  });
});
