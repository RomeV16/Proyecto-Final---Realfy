import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
} from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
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
    // La persona eliminada no se lista como proveedor con ningún filtro.
    for (const qs of ['', '?isActive=true', '?isActive=false']) {
      const res = await request(app.getHttpServer()).get(`/api/providers${qs}`).set(auth(user.accessToken)).expect(200);
      expect(idsOf(res.body)).not.toContain(baja.body.id);
    }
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

  it('CP-1477 — una propiedad con contrato en Borrador no se elimina; sin contrato se elimina y sus servicios conservan su estado', async () => {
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
    // El servicio no se apaga: los procesos lo ignoran por su propiedad, y uno pausado a mano se distingue.
    const raw = await prisma.baseClient.service.findUnique({ where: { id: servicio.body.id } });
    expect(raw!.isActive).toBe(true);
  });

  it('CP-1478 — el panel y la analítica del embudo no cuentan lo eliminado', async () => {
    const user = await admin('admin@eliminados-panel.test');
    const token = user.accessToken;
    const vigente = await propiedad(token, 'Vigente');
    const baja = await propiedad(token, 'Eliminada');
    for (const p of [vigente, baja]) {
      // El panel cuenta la cartera de alquiler: cada propiedad tiene su operación de alquiler.
      await prisma.baseClient.propertyOperation.create({
        data: { tenantId: user.user.tenantId, propertyId: p.id, operationType: 'Alquiler', state: 'Disponible' },
      });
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

  // ─── Revisión: proveedores, vencidos, ventas, leads y altas ──

  it('CP-1487 — un proveedor pausado sigue en el listado y uno eliminado no, con cualquier filtro', async () => {
    const user = await admin('admin@eliminados-pausa.test');
    const token = user.accessToken;
    const nuevo = (lastName: string) =>
      http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Pro', lastName, rubros: ['Plomería'], coverageZones: ['CABA'] })
        .expect(201);
    const activo = (await nuevo('Activo')).body;
    const pausado = (await nuevo('Pausado')).body;
    const baja = (await nuevo('Eliminado')).body;
    await http().patch(`/api/providers/${pausado.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    await http().delete(`/api/providers/${baja.id}`).set(auth(token)).expect(200);

    const list = async (qs = '') =>
      idsOf((await http().get(`/api/providers${qs}`).set(auth(token)).expect(200)).body);
    const porDefecto = await list();
    expect(porDefecto).toEqual(expect.arrayContaining([activo.id, pausado.id]));
    expect(porDefecto).not.toContain(baja.id);
    // "Solo activos" sigue filtrando por el perfil.
    const soloActivos = await list('?isActive=true');
    expect(soloActivos).toContain(activo.id);
    expect(soloActivos).not.toContain(pausado.id);
    expect(await list('?isActive=false')).toEqual([pausado.id]);
  });

  it('CP-1487 — la persona que además es proveedor y tiene un contrato abierto: eliminarla da 409, dejar de ser proveedor no', async () => {
    const user = await admin('admin@eliminados-prov-contrato.test');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenio', PersonRole.Propietario);
    const property = await propiedad(token);
    const proveedor = (
      await http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Inq', lastName: 'Proveedor', rubros: ['Gas'], coverageZones: ['CABA'] })
        .expect(201)
    ).body;
    await http().post(`/api/persons/${proveedor.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }).expect(201);
    await http().post('/api/contracts').set(auth(token)).send(contratoBody(property.id, owner.id, proveedor.id)).expect(201);
    // Eliminar a la persona entera sigue bloqueado por su contrato abierto.
    const person = await http().delete(`/api/persons/${proveedor.id}`).set(auth(token));
    expect([person.status, person.body.error]).toEqual([409, 'PERSON_HAS_OPEN_CONTRACTS']);
    // Dejar de ser proveedor es otra cosa: la persona tiene otros roles, sigue activa y su contrato no lo impide.
    const res = await http().delete(`/api/providers/${proveedor.id}`).set(auth(token));
    expect([res.status, res.body.scope]).toEqual([200, 'profile']);
    const after = await http().get(`/api/persons/${proveedor.id}`).set(auth(token)).expect(200);
    expect(after.body.isActive).toBe(true);
  });

  it('CP-1484 — un contrato Vencido bloquea la baja de sus partes y de su propiedad', async () => {
    const user = await admin('admin@eliminados-vencido.test');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenio', PersonRole.Propietario);
    const tenant = await persona(token, 'Inquilino', PersonRole.Inquilino);
    const property = await propiedad(token, 'Casa Vencida');
    const contrato = await http().post('/api/contracts').set(auth(token)).send(contratoBody(property.id, owner.id, tenant.id)).expect(201);
    await prisma.baseClient.contract.update({ where: { id: contrato.body.id }, data: { status: 'Vencido' } });

    const persona409 = await http().delete(`/api/persons/${tenant.id}`).set(auth(token));
    expect([persona409.status, persona409.body.error]).toEqual([409, 'PERSON_HAS_OPEN_CONTRACTS']);
    expect(persona409.body.contracts[0]).toMatchObject({ id: contrato.body.id, status: 'Vencido', property: 'Casa Vencida' });
    const propiedad409 = await http().delete(`/api/properties/${property.id}`).set(auth(token));
    expect([propiedad409.status, propiedad409.body.error]).toEqual([409, 'PROPERTY_HAS_ACTIVE_CONTRACTS']);
  });

  it('CP-1486 — una venta abierta bloquea la baja y setParties solo exige activas a las partes nuevas', async () => {
    const user = await admin('admin@eliminados-venta.test');
    const token = user.accessToken;
    const vendedor = await persona(token, 'Vendedor');
    const propiedadVenta = await propiedad(token, 'Casa en venta');
    const venta = (
      await http()
        .post('/api/sales-operations')
        .set(auth(token))
        .send({ propertyId: propiedadVenta.id, parties: [{ role: 'Vendedor', personId: vendedor.id, sharePct: '100' }] })
        .expect(201)
    ).body;

    const p = await http().delete(`/api/persons/${vendedor.id}`).set(auth(token));
    expect([p.status, p.body.error]).toEqual([409, 'PERSON_HAS_OPEN_SALES']);
    const pr = await http().delete(`/api/properties/${propiedadVenta.id}`).set(auth(token));
    expect([pr.status, pr.body.error]).toEqual([409, 'PROPERTY_HAS_OPEN_SALES']);

    // La parte existente se da de baja por fuera (datos viejos): editar la operación no falla por ella.
    await rawPrisma().person.update({ where: { id: vendedor.id }, data: { isActive: false, deletedAt: new Date() } });
    const mismaParte = { parties: [{ role: 'Vendedor', personId: vendedor.id, sharePct: '100' }] };
    await http().put(`/api/sales-operations/${venta.id}/parties`).set(auth(token)).send(mismaParte).expect(200);

    const eliminado = await persona(token, 'Comprador eliminado');
    await rawPrisma().person.update({ where: { id: eliminado.id }, data: { isActive: false, deletedAt: new Date() } });
    const nueva = await http()
      .put(`/api/sales-operations/${venta.id}/parties`)
      .set(auth(token))
      .send({ parties: [...mismaParte.parties, { role: 'Comprador', personId: eliminado.id, sharePct: '100' }] });
    expect([nueva.status, nueva.body.error]).toEqual([409, 'PERSON_INACTIVE']);
  });

  it('CP-1489 — un lead sin personId no se engancha a una persona eliminada con el mismo mail', async () => {
    const user = await admin('admin@eliminados-lead-mail.test');
    const token = user.accessToken;
    const pipelines = await http().get('/api/pipelines').set(auth(token)).expect(200);
    const vieja = await http()
      .post('/api/persons')
      .set(auth(token))
      .send({ firstName: 'Dup', lastName: 'Unida', email: 'dup@eliminados.test' })
      .expect(201);
    await http().delete(`/api/persons/${vieja.body.id}`).set(auth(token)).expect(200);

    const lead = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ firstName: 'Dup', lastName: 'Nueva', email: 'dup@eliminados.test', pipelineId: pipelines.body[0].id, source: 'WebInquiry' })
      .expect(201);
    expect(lead.body.personId).not.toBe(vieja.body.id);
    const nueva = await prisma.baseClient.person.findUnique({ where: { id: lead.body.personId } });
    expect(nueva!.isActive).toBe(true);
  });

  it('CP-1489 — la consulta del formulario público tampoco usa una persona eliminada', async () => {
    const user = await admin('admin@eliminados-publico.test');
    const token = user.accessToken;
    const slug = 'inmobiliaria-eliminados-publico';
    await http().patch(`/api/tenants/${user.user.tenantId}`).set(auth(token)).send({ slug }).expect(200);
    const vieja = await http()
      .post('/api/persons')
      .set(auth(token))
      .send({ firstName: 'Lucia', lastName: 'Vieja', email: 'lucia@eliminados.test' })
      .expect(201);
    await http().delete(`/api/persons/${vieja.body.id}`).set(auth(token)).expect(200);

    const consulta = await http()
      .post(`/api/public/${slug}/inquiries`)
      .send({ firstName: 'Lucia', lastName: 'Gomez', email: 'lucia@eliminados.test', message: 'Hola, quisiera una visita.' })
      .expect(201);
    const lead = await prisma.baseClient.lead.findUnique({ where: { id: consulta.body.id } });
    expect(lead!.personId).not.toBe(vieja.body.id);
  });

  it('CP-1489 — isActive=all trae activos y eliminados para los históricos', async () => {
    const user = await admin('admin@eliminados-all.test');
    const token = user.accessToken;
    const viva = await persona(token, 'Viva');
    const baja = await persona(token, 'Baja');
    await http().delete(`/api/persons/${baja.id}`).set(auth(token)).expect(200);
    const props = [await propiedad(token, 'Viva'), await propiedad(token, 'Baja')];
    await http().delete(`/api/properties/${props[1].id}`).set(auth(token)).expect(200);

    const personas = idsOf((await http().get('/api/persons?isActive=all').set(auth(token)).expect(200)).body);
    expect(personas).toEqual(expect.arrayContaining([viva.id, baja.id]));
    const propiedades = idsOf((await http().get('/api/properties?isActive=all').set(auth(token)).expect(200)).body);
    expect(propiedades).toEqual(expect.arrayContaining([props[0].id, props[1].id]));
  });

  it('CP-1488 — servicios y titularidades sobre una propiedad eliminada dan 409', async () => {
    const user = await admin('admin@eliminados-servicio.test');
    const token = user.accessToken;
    const property = await propiedad(token, 'Casa con servicios');
    const servicio = (
      await http()
        .post('/api/services')
        .set(auth(token))
        .send({ propertyId: property.id, serviceType: 'Gas', providerName: 'ECOGAS', amount: 1000, currency: 'ARS', dueDay: 10 })
        .expect(201)
    ).body;
    const titular = await persona(token, 'Titular');
    // Un servicio pausado a mano antes de la baja: reactivarlo después sería procesarlo sobre lo eliminado.
    await http().patch(`/api/services/${servicio.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    await http().delete(`/api/properties/${property.id}`).set(auth(token)).expect(200);

    const alta = await http()
      .post('/api/services')
      .set(auth(token))
      .send({ propertyId: property.id, serviceType: 'Agua', providerName: 'AySA', amount: 500, currency: 'ARS', dueDay: 12 });
    expect([alta.status, alta.body.error]).toEqual([409, 'PROPERTY_INACTIVE']);
    const reactivar = await http().patch(`/api/services/${servicio.id}`).set(auth(token)).send({ isActive: true });
    expect([reactivar.status, reactivar.body.error]).toEqual([409, 'PROPERTY_INACTIVE']);
    const rol = await http()
      .post(`/api/persons/${titular.id}/roles`)
      .set(auth(token))
      .send({ role: PersonRole.Propietario, propertyId: property.id });
    expect([rol.status, rol.body.error]).toEqual([409, 'PROPERTY_INACTIVE']);
  });

  it('CP-1489 — la planilla de un mes pasado conserva el servicio de una propiedad eliminada y el panel no cuenta sus tickets', async () => {
    const user = await admin('admin@eliminados-planilla.test');
    const token = user.accessToken;
    const property = await propiedad(token, 'Casa vieja');
    const servicio = (
      await http()
        .post('/api/services')
        .set(auth(token))
        .send({ propertyId: property.id, serviceType: 'Gas', providerName: 'ECOGAS', amount: 1000, currency: 'ARS', dueDay: 10 })
        .expect(201)
    ).body;
    await http().post('/api/tickets').set(auth(token)).send({ propertyId: property.id, title: 'Gotera' }).expect(201);
    await prisma.baseClient.serviceBill.create({
      data: {
        tenantId: user.user.tenantId,
        serviceId: servicio.id,
        period: new Date('2026-05-01T00:00:00.000Z'),
        installmentLabel: '05/2026',
        amount: '1000.00',
      },
    });
    const abiertos = async () =>
      (await http().get('/api/dashboard/stats').set(auth(token)).expect(200)).body;
    expect(JSON.stringify(await abiertos())).toContain('Gotera');

    // Un reclamo abierto bloquea una baja nueva (CP-1775): la propiedad queda eliminada como la
    // convierte el despliegue, con el reclamo de antes todavía abierto.
    expect((await http().delete(`/api/properties/${property.id}`).set(auth(token)).expect(409)).body.error).toBe('PROPERTY_HAS_OPEN_TICKETS');
    await rawPrisma().property.update({ where: { id: property.id }, data: { isActive: false, deletedAt: new Date() } });

    const mayo = await http().get('/api/service-bills/sheet?period=2026-05').set(auth(token)).expect(200);
    expect(JSON.stringify(mayo.body)).toContain(servicio.id);
    const junio = await http().get('/api/service-bills/sheet?period=2026-06').set(auth(token)).expect(200);
    expect(JSON.stringify(junio.body)).not.toContain(servicio.id);
    const stats = await abiertos();
    expect(JSON.stringify(stats)).not.toContain('Gotera');
  });
});
