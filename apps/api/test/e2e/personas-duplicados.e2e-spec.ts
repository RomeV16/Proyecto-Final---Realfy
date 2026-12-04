import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DEFAULT_READ_POLICY, LeadSource, PersonRole, UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';

const PASSWORD = 'Password123!';

/**
 * Duplicados en el alta (observación del profesor; decisión del responsable de producto): CUIT y DNI repetidos
 * bloquean, correo y teléfono repetidos solo advierten y para seguir hay que confirmar con los ids exactos. El alta de
 * persona, la de proveedor y la de interesado usan el mismo control.
 */
describe('Duplicados de personas (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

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

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
    await createUserDirect(prisma, admin.user.tenantId, { email: `ventas@${tag}.test`, password: PASSWORD, role: UserRole.Ventas });
    const ventas = await loginUser(app, `ventas@${tag}.test`, PASSWORD);
    await createUserDirect(prisma, admin.user.tenantId, { email: `lectura@${tag}.test`, password: PASSWORD, role: UserRole.Lectura });
    const lectura = await loginUser(app, `lectura@${tag}.test`, PASSWORD);
    return { admin: admin.accessToken, tenantId: admin.user.tenantId as string, ventas: ventas.accessToken, lectura: lectura.accessToken };
  }

  /**
   * El interceptor deja la fila de auditoría de cada escritura sin esperar a la respuesta: con la máquina cargada llega después.
   * Antes de tomar la cuenta de referencia se espera a que deje de crecer.
   */
  async function settledAuditCount(tenantId: string): Promise<number> {
    let last = -1;
    for (let i = 0; i < 40; i++) {
      const now = await prisma.baseClient.auditLog.count({ where: { tenantId } });
      if (now === last) return now;
      last = now;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return last;
  }

  const createPerson = (token: string, body: Record<string, unknown>) => http().post('/api/persons').set(auth(token)).send(body);

  describe('DNI repetido bloquea (CP-3644)', () => {
    it('CP-3644 — el mismo DNI escrito distinto, o cruzado con el que trae un CUIL, responde 409 PERSON_DNI_EXISTS con la persona', async () => {
      const a = await agency('dni');
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Original', dni: '12.345.678' }).expect(201);

      for (const dni of ['12345678', '012345678', '12 345 678']) {
        const res = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Copia', dni });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: ana.body.id });
      }
      // Un CUIL de persona física trae el DNI en el medio: choca con el DNI cargado.
      const byCuil = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cuil', cuit: '27-12345678-0' });
      expect(byCuil.status).toBe(409);
      expect(byCuil.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: ana.body.id });

      // Y al revés: alguien cargado solo con CUIL bloquea el DNI.
      const beto = await createPerson(a.admin, { firstName: 'Beto', lastName: 'Cuil', cuit: '20-23456789-7' }).expect(201);
      const byDni = await createPerson(a.admin, { firstName: 'Beto', lastName: 'Dni', dni: '23456789' });
      expect(byDni.status).toBe(409);
      expect(byDni.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: beto.body.id });

      // Una persona jurídica (30-) no lleva DNI: su CUIT no se cruza con un DNI; un DNI de relleno tampoco se compara.
      await createPerson(a.admin, { firstName: 'Firma', lastName: 'SA', personType: 'Juridica', cuit: '30-34567890-1' }).expect(201);
      await createPerson(a.admin, { firstName: 'Otra', lastName: 'Persona', dni: '34567890' }).expect(201);
      await createPerson(a.admin, { firstName: 'Relleno', lastName: 'Uno', dni: '1' }).expect(201);
      await createPerson(a.admin, { firstName: 'Relleno', lastName: 'Dos', dni: '1' }).expect(201);
    });

    it('CP-3644 — a quien no lee documentos el 409 no le dice quién es; la edición controla el DNI solo si cambia', async () => {
      const a = await agency('dniventas');
      await http()
        .put('/api/tenants/me/read-policy')
        .set(auth(a.admin))
        .send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] })
        .expect(200);
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Original', dni: '12345678' }).expect(201);
      const hidden = await createPerson(a.ventas, { firstName: 'Ana', lastName: 'Copia', dni: '12345678' });
      expect(hidden.status).toBe(409);
      expect(hidden.body.error).toBe('PERSON_DNI_EXISTS');
      expect(hidden.body).not.toHaveProperty('personId');

      const beto = await createPerson(a.admin, { firstName: 'Beto', lastName: 'Otro', dni: '23456789' }).expect(201);
      const taken = await http().patch(`/api/persons/${beto.body.id}`).set(auth(a.admin)).send({ dni: '12.345.678' });
      expect(taken.status).toBe(409);
      expect(taken.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: ana.body.id });
      await http().patch(`/api/persons/${ana.body.id}`).set(auth(a.admin)).send({ dni: '12345678', notes: 'sigue' }).expect(200);
    });
  });

  describe('correo y teléfono repetidos advierten (CP-3645)', () => {
    it('CP-3645 — el alta con el correo o el teléfono de otra persona pide confirmar con sus ids; confirmado, sigue', async () => {
      const a = await agency('contacto');
      const ana = await createPerson(a.admin, {
        firstName: 'Ana',
        lastName: 'Familia',
        email: 'Casa@Ejemplo.test',
        phone: '+54 9 11 1234-5678',
        roles: [PersonRole.Inquilino],
      }).expect(201);

      const warned = await createPerson(a.ventas, { firstName: 'Beto', lastName: 'Familia', email: 'CASA@ejemplo.test' });
      expect(warned.status).toBe(409);
      expect(warned.body).toMatchObject({
        error: 'PERSON_POSSIBLE_DUPLICATE',
        warnings: [{ personId: ana.body.id, displayName: 'Ana Familia', field: 'email', roles: [PersonRole.Inquilino], deleted: false }],
      });

      const byPhone = await createPerson(a.ventas, { firstName: 'Ceci', lastName: 'Familia', phone: '011 15 1234 5678' });
      expect(byPhone.status).toBe(409);
      expect(byPhone.body.warnings).toEqual([expect.objectContaining({ personId: ana.body.id, field: 'phone' })]);

      // Confirmar con otro id no alcanza.
      const wrong = await createPerson(a.ventas, {
        firstName: 'Beto',
        lastName: 'Familia',
        email: 'casa@ejemplo.test',
        acknowledgeDuplicates: ['00000000-0000-4000-8000-000000000000'],
      });
      expect(wrong.status).toBe(409);
      const ok = await createPerson(a.ventas, {
        firstName: 'Beto',
        lastName: 'Familia',
        email: 'casa@ejemplo.test',
        acknowledgeDuplicates: [ana.body.id],
      }).expect(201);
      expect(ok.body.id).not.toBe(ana.body.id);
      expect(await prisma.baseClient.person.count({ where: { tenantId: a.tenantId } })).toBe(2);
    });

    it('CP-3645 — una persona eliminada no advierte; la edición advierte solo si cambia el correo o el teléfono', async () => {
      const a = await agency('contacto2');
      const gone = await createPerson(a.admin, { firstName: 'Ida', lastName: 'Eliminada', email: 'ida@ejemplo.test' }).expect(201);
      await http().delete(`/api/persons/${gone.body.id}`).set(auth(a.admin)).expect(200);
      await createPerson(a.admin, { firstName: 'Nueva', lastName: 'Persona', email: 'ida@ejemplo.test' }).expect(201);

      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Tel', phone: '1112345678' }).expect(201);
      const beto = await createPerson(a.admin, { firstName: 'Beto', lastName: 'Tel', phone: '1187654321' }).expect(201);
      const change = await http().patch(`/api/persons/${beto.body.id}`).set(auth(a.admin)).send({ phone: '+54 11 1234 5678' });
      expect(change.status).toBe(409);
      expect(change.body.warnings).toEqual([expect.objectContaining({ personId: ana.body.id, field: 'phone' })]);
      await http()
        .patch(`/api/persons/${beto.body.id}`)
        .set(auth(a.admin))
        .send({ phone: '+54 11 1234 5678', acknowledgeDuplicates: [ana.body.id] })
        .expect(200);
      // Guardar la ficha sin cambiar el teléfono compartido no vuelve a preguntar.
      await http().patch(`/api/persons/${beto.body.id}`).set(auth(a.admin)).send({ phone: '1112345678', notes: 'x' }).expect(200);
    });
  });

  describe('consulta de coincidencias (CP-3646)', () => {
    it('CP-3646 — POST /persons/match devuelve lo que bloquea y lo que advierte, sin escribir ni auditar', async () => {
      const a = await agency('match');
      await http().put('/api/tenants/me/read-policy').set(auth(a.admin)).send({ ...DEFAULT_READ_POLICY, 'persons.document': Object.values(UserRole) }).expect(200);
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Match', dni: '12345678', email: 'ana@match.test' }).expect(201);
      const before = await settledAuditCount(a.tenantId);

      const res = await http()
        .post('/api/persons/match')
        .set(auth(a.ventas))
        .send({ dni: '12.345.678', email: 'ANA@match.test' })
        .expect(200);
      expect(res.body).toEqual({
        blocking: [{ personId: ana.body.id, displayName: 'Ana Match', field: 'dni', roles: [], deleted: false }],
        warnings: [{ personId: ana.body.id, displayName: 'Ana Match', field: 'email', roles: [], deleted: false }],
      });
      const own = await http().post('/api/persons/match').set(auth(a.ventas)).send({ dni: '12345678', excludeId: ana.body.id }).expect(200);
      expect(own.body).toEqual({ blocking: [], warnings: [] });

      await http().post('/api/persons/match').set(auth(a.lectura)).send({ dni: '12345678' }).expect(403);
      expect(await settledAuditCount(a.tenantId)).toBe(before);
    });

    it('CP-3646 — a quien no lee documentos, la coincidencia por CUIT o DNI no dice quién es (sí por correo)', async () => {
      const a = await agency('matchoculto');
      await http()
        .put('/api/tenants/me/read-policy')
        .set(auth(a.admin))
        .send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] })
        .expect(200);
      await createPerson(a.admin, { firstName: 'Ana', lastName: 'Oculta', cuit: '27-12345678-0', email: 'ana@oculta.test' }).expect(201);
      const res = await http().post('/api/persons/match').set(auth(a.ventas)).send({ cuit: '27123456780', email: 'ana@oculta.test' }).expect(200);
      // El CUIL bloquea por sí mismo y por el DNI que trae: ninguna de las dos dice quién es.
      expect(res.body.blocking).toEqual([
        { personId: null, displayName: null, field: 'cuit', roles: [], deleted: false },
        { personId: null, displayName: null, field: 'dni', roles: [], deleted: false },
      ]);
      expect(res.body.warnings).toEqual([expect.objectContaining({ displayName: 'Ana Oculta', field: 'email' })]);
    });

    it('CP-3662 — a quien no lee documentos, excludeId no sirve para averiguar de quién es un DNI o un CUIT', async () => {
      const a = await agency('matchexcluye');
      await http()
        .put('/api/tenants/me/read-policy')
        .set(auth(a.admin))
        .send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] })
        .expect(200);
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Excluida', dni: '28999888', cuit: '27-28999888-3' }).expect(201);
      const sinId = await http().post('/api/persons/match').set(auth(a.ventas)).send({ dni: '28999888' }).expect(200);
      expect(sinId.body.blocking).toHaveLength(1);
      for (const query of [{ dni: '28999888' }, { cuit: '27289998883' }]) {
        const res = await http()
          .post('/api/persons/match')
          .set(auth(a.ventas))
          .send({ ...query, excludeId: ana.body.id })
          .expect(200);
        // Con o sin excludeId, la respuesta es la misma: alguien lo tiene, y no se sabe quién.
        expect(res.body.blocking.length).toBeGreaterThan(0);
        expect(res.body.blocking.every((m: { personId: string | null }) => m.personId === null)).toBe(true);
      }
      // Quien sí lo lee sigue pudiendo excluir su propia ficha.
      const own = await http().post('/api/persons/match').set(auth(a.admin)).send({ dni: '28999888', excludeId: ana.body.id }).expect(200);
      expect(own.body.blocking).toEqual([]);
    });
  });

  describe('mismo DNI con CUIL distintos (CP-3668)', () => {
    it('CP-3668 — a quien lee documentos, dos personas con el mismo DNI y CUIL distintos: avisa, se confirma por id y se crea', async () => {
      const a = await agency('cuildistinto');
      const varon = await createPerson(a.admin, { firstName: 'Juan', lastName: 'Libreta', dni: '12345678', cuit: '20-12345678-6' }).expect(201);
      const base = { firstName: 'Julia', lastName: 'Libreta', dni: '12.345.678' };
      // Mismo DNI sin CUIL: bloquea. Con un CUIL distinto: solo advierte.
      const sinCuil = await createPerson(a.admin, base);
      expect(sinCuil.status).toBe(409);
      expect(sinCuil.body.error).toBe('PERSON_DNI_EXISTS');
      const aviso = await createPerson(a.admin, { ...base, cuit: '27-12345678-0' });
      expect(aviso.status).toBe(409);
      expect(aviso.body).toMatchObject({ error: 'PERSON_POSSIBLE_DUPLICATE', warnings: [expect.objectContaining({ field: 'dni' })] });
      await createPerson(a.admin, { ...base, cuit: '27-12345678-0', acknowledgeDuplicates: [varon.body.id] }).expect(201);
    });

    it('CP-3668 — a quien no lee documentos el DNI repetido bloquea aunque el CUIL difiera, sin decir de quién es, y confirmar ids no lo destraba (CP-3943)', async () => {
      const a = await agency('cuilventas');
      await http()
        .put('/api/tenants/me/read-policy')
        .set(auth(a.admin))
        .send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] })
        .expect(200);
      const varon = await createPerson(a.admin, { firstName: 'Juan', lastName: 'Libreta', dni: '12345678', cuit: '20-12345678-6' }).expect(201);
      const body = { firstName: 'Julia', lastName: 'Libreta', dni: '12.345.678', cuit: '27-12345678-0' };
      const blocked = await createPerson(a.ventas, body);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toBe('PERSON_DNI_EXISTS');
      expect(blocked.body).not.toHaveProperty('personId');
      // CP-3943: confirmar el id real o uno cualquiera da la misma respuesta, así no se prueban ids a ciegas.
      const withReal = await createPerson(a.ventas, { ...body, acknowledgeDuplicates: [varon.body.id] });
      const withRandom = await createPerson(a.ventas, { ...body, acknowledgeDuplicates: ['5c1f2d7e-3b0a-4c55-9a52-0a1b2c3d4e5f'] });
      expect(withReal.status).toBe(409);
      const stable = ({ correlationId, timestamp, ...rest }: Record<string, unknown>) => rest;
      expect(stable(withReal.body)).toEqual(stable(withRandom.body));
      expect(stable(withReal.body)).toEqual(stable(blocked.body));
      expect(await prisma.baseClient.person.count({ where: { tenantId: a.tenantId } })).toBe(1);
      // El match tampoco advierte: bloquea, sin id.
      const match = await http().post('/api/persons/match').set(auth(a.ventas)).send({ dni: '12345678', cuit: '27-12345678-0' }).expect(200);
      expect(match.body.warnings).toEqual([]);
      expect(match.body.blocking).toEqual([expect.objectContaining({ field: 'dni', personId: null })]);
      // Un Admin sí puede confirmar.
      await createPerson(a.admin, { ...body, acknowledgeDuplicates: [varon.body.id] }).expect(201);
    });

    it('CP-3941 — el DNI con guiones o con el prefijo «DNI» coincide con el cargado de otra forma', async () => {
      const a = await agency('dniforma');
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Original', dni: '12345678' }).expect(201);
      for (const dni of ['12-345-678', 'DNI 12.345.678', ' 12 345 678']) {
        const res = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Copia', dni });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: ana.body.id });
      }
      const other = await createPerson(a.admin, { firstName: 'Beto', lastName: 'Guiones', dni: '23-456-789' }).expect(201);
      const dup = await http().post('/api/persons/match').set(auth(a.admin)).send({ dni: 'DNI: 23456789' }).expect(200);
      expect(dup.body.blocking).toEqual([expect.objectContaining({ personId: other.body.id, field: 'dni' })]);
    });

    it('CP-3942 — editar solo el DNI de quien tiene CUIL: el match con ownCuit advierte (no bloquea) como la API', async () => {
      const a = await agency('owncuit');
      await createPerson(a.admin, { firstName: 'Juan', lastName: 'Libreta', dni: '12345678', cuit: '20-12345678-6' }).expect(201);
      const julia = await createPerson(a.admin, { firstName: 'Julia', lastName: 'Libreta', dni: '34567890', cuit: '27-34567890-0' }).expect(201);
      const res = await http()
        .post('/api/persons/match')
        .set(auth(a.admin))
        .send({ dni: '12345678', ownCuit: '27-34567890-0', excludeId: julia.body.id })
        .expect(200);
      expect(res.body.blocking).toEqual([]);
      expect(res.body.warnings).toEqual([expect.objectContaining({ field: 'dni' })]);
    });
  });

  describe('proveedores e interesados usan el mismo control (CP-3647, CP-3648)', () => {
    it('CP-3647 — un proveedor nuevo con el DNI de otra persona se bloquea y con su correo pide confirmar', async () => {
      const a = await agency('prov');
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Plomera', dni: '12345678', email: 'plomeria@prov.test' }).expect(201);
      const provider = (body: Record<string, unknown>) =>
        http().post('/api/providers').set(auth(a.admin)).send({ firstName: 'Ana', lastName: 'Plomera', rubros: ['Plomeria'], coverageZones: ['CABA'], ...body });

      const dni = await provider({ dni: '12.345.678' });
      expect(dni.status).toBe(409);
      expect(dni.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: ana.body.id });

      const email = await provider({ email: 'plomeria@prov.test' });
      expect(email.status).toBe(409);
      expect(email.body).toMatchObject({ error: 'PERSON_POSSIBLE_DUPLICATE', warnings: [expect.objectContaining({ personId: ana.body.id })] });
      await provider({ email: 'plomeria@prov.test', acknowledgeDuplicates: [ana.body.id] }).expect(201);
    });

    it('CP-3648 — un interesado con el correo de otra persona ya no se vincula en silencio: se elige usarla o confirmar que es otra', async () => {
      const a = await agency('lead');
      const pipelines = await http().get('/api/pipelines').set(auth(a.admin)).expect(200);
      const pipelineId = pipelines.body[0].id as string;
      const ana = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Interesada', email: 'ana@lead.test' }).expect(201);
      const lead = (body: Record<string, unknown>) =>
        http().post('/api/leads').set(auth(a.ventas)).send({ pipelineId, source: LeadSource.Email, ...body });

      const warned = await lead({ firstName: 'Ana', lastName: 'Interesada', email: 'ANA@lead.test' });
      expect(warned.status).toBe(409);
      expect(warned.body).toMatchObject({ error: 'PERSON_POSSIBLE_DUPLICATE', warnings: [expect.objectContaining({ personId: ana.body.id, field: 'email' })] });
      expect(await prisma.baseClient.lead.count({ where: { tenantId: a.tenantId } })).toBe(0);
      expect(await prisma.baseClient.person.count({ where: { tenantId: a.tenantId } })).toBe(1);

      const linked = await lead({ personId: ana.body.id }).expect(201);
      expect(linked.body.personId).toBe(ana.body.id);
      const other = await lead({ firstName: 'Ana', lastName: 'Otra', email: 'ana@lead.test', acknowledgeDuplicates: [ana.body.id] }).expect(201);
      expect(other.body.personId).not.toBe(ana.body.id);
    });
  });
});
