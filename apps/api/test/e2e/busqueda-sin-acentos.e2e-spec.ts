import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { LeadSource, PropertyType } from '@realfy/shared';

const PASSWORD = 'Password123!';

/** Los buscadores de personas, propiedades, interesados y proveedores no distinguen acentos, eñes ni mayúsculas. */
describe('Búsqueda sin acentos (e2e)', () => {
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
  const get = (token: string, path: string) => http().get(`/api${path}`).set('Authorization', `Bearer ${token}`);
  const post = (token: string, path: string, body: object = {}) =>
    http().post(`/api${path}`).set('Authorization', `Bearer ${token}`).send(body);
  const q = (s: string) => encodeURIComponent(s);
  const ids = (res: request.Response) => (res.body.items ?? res.body.data).map((i: any) => i.id).sort();

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: 'Prueba' });
    return admin.accessToken as string;
  }

  async function seed(token: string) {
    const gomez = (await post(token, '/persons', { firstName: 'José María', lastName: 'Gómez' }).expect(201)).body.id as string;
    const nunez = (await post(token, '/persons', { firstName: 'Ñandú', lastName: 'NÚÑEZ' }).expect(201)).body.id as string;
    const otra = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Lopez' }).expect(201)).body.id as string;
    return { gomez, nunez, otra };
  }

  it('CP-3950 — personas: «Gomez» encuentra «Gómez», «nunez» a «NÚÑEZ», con mayúsculas y espacios dobles', async () => {
    const token = await agency('bsa-1');
    const { gomez, nunez } = await seed(token);
    for (const s of ['Gomez', 'GÓMEZ', 'gómez', 'jose gomez', 'gomez   maria', '  gomez ']) {
      expect(ids(await get(token, `/persons?search=${q(s)}`).expect(200))).toEqual([gomez]);
    }
    for (const s of ['nunez', 'Núñez', 'nandu nunez', 'ÑANDÚ']) {
      expect(ids(await get(token, `/persons?search=${q(s)}`).expect(200))).toEqual([nunez]);
    }
    expect((await get(token, `/persons?search=${q('gomes')}`).expect(200)).body.total).toBe(0);
  });

  it('CP-3951 — personas: el nombre cambiado se busca con el nuevo y no con el viejo, y la respuesta no trae searchText', async () => {
    const token = await agency('bsa-2');
    const { otra } = await seed(token);
    await http().patch(`/api/persons/${otra}`).set('Authorization', `Bearer ${token}`).send({ lastName: 'Muñoz' }).expect(200);
    expect(ids(await get(token, `/persons?search=${q('munoz')}`).expect(200))).toEqual([otra]);
    expect((await get(token, `/persons?search=${q('lopez')}`).expect(200)).body.total).toBe(0);
    const list = await get(token, `/persons?search=${q('munoz')}`).expect(200);
    expect(list.body.items[0]).not.toHaveProperty('searchText');
    expect((await get(token, `/persons/${otra}`).expect(200)).body).not.toHaveProperty('searchText');
  });

  it('CP-3952 — personas: el correo, el teléfono y los comodines siguen igual que antes', async () => {
    const token = await agency('bsa-3');
    const p = (await post(token, '/persons', { firstName: 'Ana_Maria', lastName: 'Ríos', email: 'rios@prueba.test', phone: '5555-0101' }).expect(201)).body.id;
    expect(ids(await get(token, `/persons?search=${q('RIOS@prueba')}`).expect(200))).toEqual([p]);
    expect(ids(await get(token, `/persons?search=${q('5555-0101')}`).expect(200))).toEqual([p]);
    expect(ids(await get(token, `/persons?search=${q('Ana_Maria')}`).expect(200))).toEqual([p]);
    expect((await get(token, `/persons?search=${q('%')}`).expect(200)).body.total).toBe(0);
  });

  it('CP-3953 — propiedades: la dirección se busca sin acentos, eñes ni mayúsculas', async () => {
    const token = await agency('bsa-4');
    const a = (await post(token, '/properties', { title: 'Depto  luminoso', type: PropertyType.Departamento, street: 'Avenida Córdoba', number: '1500', city: 'Rosario' }).expect(201)).body;
    const b = (await post(token, '/properties', { title: 'Casa', type: PropertyType.Casa, street: 'Peña', number: '20', city: 'Neuquén' }).expect(201)).body;
    expect(ids(await get(token, `/properties?search=${q('cordoba 1500')}`).expect(200))).toEqual([a.id]);
    expect(ids(await get(token, `/properties?search=${q('AVENIDA CÓRDOBA')}`).expect(200))).toEqual([a.id]);
    expect(ids(await get(token, `/properties?search=${q('depto luminoso')}`).expect(200))).toEqual([a.id]);
    expect(ids(await get(token, `/properties?search=${q('pena neuquen')}`).expect(200))).toEqual([b.id]);
    expect((await get(token, `/properties?search=${q('pena rosario')}`).expect(200)).body.total).toBe(0);
    expect(a).not.toHaveProperty('searchText');
  });

  it('CP-3954 — interesados: se buscan por el nombre de la persona sin acentos y por las notas', async () => {
    const token = await agency('bsa-5');
    const pipelines = (await get(token, '/pipelines').expect(200)).body as { id: string }[];
    const lead = async (firstName: string, lastName: string, email: string, notes?: string) =>
      (await post(token, '/leads', { firstName, lastName, email, pipelineId: pipelines[0].id, source: LeadSource.WebInquiry, notes }).expect(201)).body.id as string;
    const gomez = await lead('José', 'Gómez', 'gomez@correo.test');
    const nunez = await lead('Ñandú', 'Núñez', 'nunez@correo.test', 'Quiere cochera');
    expect(ids(await get(token, `/leads?search=${q('gomez')}`).expect(200))).toEqual([gomez]);
    expect(ids(await get(token, `/leads?search=${q('NUNEZ jose')}`).expect(200))).toEqual([]);
    expect(ids(await get(token, `/leads?search=${q('nandu  nunez')}`).expect(200))).toEqual([nunez]);
    expect(ids(await get(token, `/leads?search=${q('cochera')}`).expect(200))).toEqual([nunez]);
  });

  it('CP-3955 — proveedores: se buscan por nombre y apellido sin acentos, eñes ni mayúsculas', async () => {
    const token = await agency('bsa-6');
    const prov = async (firstName: string, lastName: string) =>
      (await post(token, '/providers', { firstName, lastName, rubros: ['Plomería'], coverageZones: ['CABA'] }).expect(201)).body.id as string;
    const a = await prov('Cañete', 'Gómez');
    await prov('Otro', 'Pérez');
    expect(ids(await get(token, `/providers?search=${q('canete gomez')}`).expect(200))).toEqual([a]);
    expect(ids(await get(token, `/providers?search=${q('GÓMEZ')}`).expect(200))).toEqual([a]);
    expect(ids(await get(token, `/providers?search=${q('perez')}`).expect(200))).toHaveLength(1);
    expect((await get(token, `/providers?search=${q('nadie')}`).expect(200)).body.meta.total).toBe(0);
  });

  it('CP-3956 — interesados y proveedores: «%» y «_» se buscan como texto y no como comodín', async () => {
    const token = await agency('bsa-7');
    const pipelines = (await get(token, '/pipelines').expect(200)).body as { id: string }[];
    await post(token, '/leads', { firstName: 'Ana', lastName: 'Rios', email: 'ana@correo.test', pipelineId: pipelines[0].id, source: LeadSource.WebInquiry }).expect(201);
    await post(token, '/providers', { firstName: 'Pro', lastName: 'Veedor', rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201);
    for (const s of ['%', '_']) {
      expect((await get(token, `/leads?search=${q(s)}`).expect(200)).body.total).toBe(0);
      expect((await get(token, `/providers?search=${q(s)}`).expect(200)).body.meta.total).toBe(0);
    }
  });
});
