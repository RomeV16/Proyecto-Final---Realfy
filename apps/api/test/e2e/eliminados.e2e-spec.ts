import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PropertyType } from '@realfy/shared';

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
});
