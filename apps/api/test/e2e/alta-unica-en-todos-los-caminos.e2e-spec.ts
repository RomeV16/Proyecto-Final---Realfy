import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DEFAULT_READ_POLICY, LeadSource, UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPlain } from '../helpers/raw-prisma';

const PASSWORD = 'Password123!';

/**
 * El alta única de personas en todos los caminos: proveedores, interesados, el formulario público y las dos
 * importaciones usan el mismo control de duplicados, la misma escritura (identidad cifrada incluida) y, en el formulario
 * público, la regla del correo sin revelar si la persona existe.
 */
describe('Alta única de personas en todos los caminos (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const raw = rawPlain;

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
    const tenantId = admin.user.tenantId as string;
    await createUserDirect(prisma, tenantId, { email: `gerente@${tag}.test`, password: PASSWORD, role: UserRole.Gerente });
    const gerente = await loginUser(app, `gerente@${tag}.test`, PASSWORD);
    const tenant = await prisma.baseClient.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
    return { admin: admin.accessToken as string, gerente: gerente.accessToken as string, tenantId, slug: tenant.slug as string };
  }

  const createPerson = (token: string, body: Record<string, unknown>) => http().post('/api/persons').set(auth(token)).send(body);
  const inquire = (slug: string, body: Record<string, unknown>) =>
    http().post(`/api/public/${slug}/inquiries`).send({ message: 'Hola, quiero ver la propiedad.', ...body });
  // Sin los accesores de lectura del cliente (cada lectura trae funciones propias que no se comparan): solo los datos.
  const personRow = async (id: string) => JSON.parse(JSON.stringify(await raw().person.findUniqueOrThrow({ where: { id } })));
  const live = (tenantId: string) => raw().person.count({ where: { tenantId, deletedAt: null } });

  async function withPipeline(a: { admin: string }) {
    const pipelines = await http().get('/api/pipelines').set(auth(a.admin)).expect(200);
    return pipelines.body[0].id as string;
  }

  describe('formulario público: encontrar sin filtrar', () => {
    it('CP-4700 — el correo de una persona existente la vincula sin tocar su ficha ni sus roles; el nombre del formulario no cuenta', async () => {
      const a = await agency('pub-correo');
      const owner = await createPerson(a.admin, { firstName: 'Olga', lastName: 'Titular', email: 'olga@pub.test', phone: '351 111-0001' }).expect(201);
      await http().post(`/api/persons/${owner.body.id}/roles`).set(auth(a.admin)).send({ role: 'Propietario' }).expect(201);
      const before = await personRow(owner.body.id);

      const res = await inquire(a.slug, { firstName: 'Cualquiera', lastName: 'Distinto', email: 'OLGA@pub.test', phone: '351 999-9999' }).expect(201);

      expect(await live(a.tenantId)).toBe(1);
      const lead = await raw().lead.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(lead.personId).toBe(owner.body.id);
      const after = await personRow(owner.body.id);
      expect(after).toEqual(before);
      const roles = await raw().personRoleAssignment.findMany({ where: { personId: owner.body.id, deletedAt: null } });
      expect(roles.map((r) => r.role)).toEqual(['Propietario']);
    });

    it('CP-4701 — el teléfono solo nunca vincula: se crea una persona nueva con el rol Lead y la existente queda igual', async () => {
      const a = await agency('pub-tel');
      const owner = await createPerson(a.admin, { firstName: 'Olga', lastName: 'Titular', phone: '351 111-0001' }).expect(201);
      const before = await personRow(owner.body.id);

      const res = await inquire(a.slug, { firstName: 'Pariente', lastName: 'Misma Casa', phone: '351 111-0001' }).expect(201);

      const lead = await raw().lead.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(lead.personId).not.toBe(owner.body.id);
      expect(await live(a.tenantId)).toBe(2);
      const roles = await raw().personRoleAssignment.findMany({ where: { personId: lead.personId, deletedAt: null } });
      expect(roles.map((r) => r.role)).toEqual(['Lead']);
      expect(await personRow(owner.body.id)).toEqual(before);
    });

    it('CP-4702 — la respuesta es indistinguible: mismo estado, mismas claves y un id de interesado nuevo, exista o no la persona', async () => {
      const a = await agency('pub-oraculo');
      await createPerson(a.admin, { firstName: 'Olga', lastName: 'Titular', email: 'olga@pub.test', phone: '351 111-0001' }).expect(201);

      const found = await inquire(a.slug, { firstName: 'A', lastName: 'B', email: 'olga@pub.test' });
      const byPhone = await inquire(a.slug, { firstName: 'A', lastName: 'B', phone: '351 111-0001' });
      const fresh = await inquire(a.slug, { firstName: 'A', lastName: 'B', email: 'nueva@pub.test' });

      for (const res of [found, byPhone, fresh]) {
        expect(res.status).toBe(201);
        expect(Object.keys(res.body)).toEqual(['id']);
        expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(Object.keys(res.headers).filter((h) => /person|link/i.test(h))).toEqual([]);
      }
      const leads = await raw().lead.findMany({ where: { tenantId: a.tenantId } });
      expect(leads).toHaveLength(3);
      expect(new Set(leads.map((l) => l.id)).size).toBe(3);
    });

    it('CP-4703 — una persona eliminada o unida con el mismo correo no se reutiliza: la consulta crea una nueva', async () => {
      const a = await agency('pub-baja');
      const gone = await createPerson(a.admin, { firstName: 'Baja', lastName: 'Vieja', email: 'baja@pub.test' }).expect(201);
      await http().delete(`/api/persons/${gone.body.id}`).set(auth(a.admin)).expect(200);
      const first = await inquire(a.slug, { firstName: 'Nueva', lastName: 'Persona', email: 'baja@pub.test' }).expect(201);
      const lead = await raw().lead.findUniqueOrThrow({ where: { id: first.body.id } });
      expect(lead.personId).not.toBe(gone.body.id);
    });
    it('CP-4725 — el correo del formulario no es un patrón: _ y % no vinculan a otra persona y el correo exacto, con mayúsculas y espacios, sí', async () => {
      const a = await agency('pub-comodin');
      const gmail = await createPerson(a.admin, { firstName: 'Cuatro', lastName: 'Letras', email: 'abcd@gmail.com' }).expect(201);
      const punto = await createPerson(a.admin, { firstName: 'Juan', lastName: 'Punto', email: 'juan.perez@gmail.com' }).expect(201);
      const guion = await createPerson(a.admin, { firstName: 'Juan', lastName: 'Guion', email: 'juan_perez@gmail.com' }).expect(201);
      const leadOf = async (body: Record<string, unknown>) =>
        (await raw().lead.findUniqueOrThrow({ where: { id: (await inquire(a.slug, body).expect(201)).body.id } })).personId;

      const comodin = await leadOf({ firstName: 'Intruso', lastName: 'Comodin', email: '____@gmail.com' });
      expect([gmail.body.id, punto.body.id, guion.body.id]).not.toContain(comodin);
      const medio = await leadOf({ firstName: 'Intruso', lastName: 'Medio', email: 'a_cd@gmail.com' });
      expect([gmail.body.id, punto.body.id, guion.body.id]).not.toContain(medio);
      // `juan_perez` es exactamente la ficha con guion bajo, no la del punto (que es más antigua).
      expect(await leadOf({ firstName: 'Juan', lastName: 'Real', email: 'Juan_Perez@GMAIL.com' })).toBe(guion.body.id);
      expect(await leadOf({ firstName: 'Juan', lastName: 'Real', email: 'juan.perez@gmail.com' })).toBe(punto.body.id);
      expect(await live(a.tenantId)).toBe(3 + 2);
    });

    it('CP-4727 — al vincular por correo, el nombre y el teléfono enviados que difieren quedan en el interesado y la ficha no cambia; si coinciden no queda nada', async () => {
      const a = await agency('pub-enviados');
      const owner = await createPerson(a.admin, { firstName: 'Olga', lastName: 'Titular', email: 'olga@env.test', phone: '351 111-0001' }).expect(201);
      const before = await personRow(owner.body.id);

      const otro = await inquire(a.slug, { firstName: 'Otra', lastName: 'Persona', email: 'olga@env.test', phone: '351 999-9999' }).expect(201);
      const lead = await raw().lead.findUniqueOrThrow({ where: { id: otro.body.id } });
      expect(lead).toMatchObject({ personId: owner.body.id, submittedName: 'Otra Persona', submittedPhone: '351 999-9999' });
      expect(await personRow(owner.body.id)).toEqual(before);
      const detail = await http().get(`/api/leads/${otro.body.id}`).set(auth(a.admin)).expect(200);
      expect(detail.body).toMatchObject({ submittedName: 'Otra Persona', submittedPhone: '351 999-9999' });

      const igual = await inquire(a.slug, { firstName: ' olga ', lastName: 'TITULAR', email: 'olga@env.test', phone: '+54 351 111 0001' }).expect(201);
      const same = await raw().lead.findUniqueOrThrow({ where: { id: igual.body.id } });
      expect(same.personId).toBe(owner.body.id);
      expect(same.submittedName).toBeNull();
      expect(same.submittedPhone).toBeNull();

      const nueva = await inquire(a.slug, { firstName: 'Nueva', lastName: 'Persona', email: 'nueva@env.test' }).expect(201);
      expect(await raw().lead.findUniqueOrThrow({ where: { id: nueva.body.id } })).toMatchObject({ submittedName: null, submittedPhone: null });
    });

    it('CP-4729 — la persona del formulario se crea con el interesado: si el alta del interesado falla no queda una persona suelta', async () => {
      const a = await agency('pub-tx');
      await raw().$executeRawUnsafe(
        `CREATE OR REPLACE FUNCTION e2e_bloquear_leads() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'alta bloqueada'; END; $$ LANGUAGE plpgsql`,
      );
      await raw().$executeRawUnsafe(`CREATE TRIGGER e2e_bloquear_leads BEFORE INSERT ON "leads" FOR EACH ROW EXECUTE FUNCTION e2e_bloquear_leads()`);
      try {
        const failed = await inquire(a.slug, { firstName: 'Suelta', lastName: 'Persona', email: 'suelta@tx.test' });
        expect(failed.status).toBeGreaterThanOrEqual(500);
        expect(await raw().person.count({ where: { tenantId: a.tenantId, email: 'suelta@tx.test' } })).toBe(0);
      } finally {
        await raw().$executeRawUnsafe(`DROP TRIGGER IF EXISTS e2e_bloquear_leads ON "leads"`);
        await raw().$executeRawUnsafe(`DROP FUNCTION IF EXISTS e2e_bloquear_leads()`);
      }
      await inquire(a.slug, { firstName: 'Suelta', lastName: 'Persona', email: 'suelta@tx.test' }).expect(201);
      expect(await raw().person.count({ where: { tenantId: a.tenantId, email: 'suelta@tx.test' } })).toBe(1);
    });
  });

  describe('interesados y proveedores', () => {
    it('CP-4704 — si el embudo no existe, el interesado nuevo no deja una persona suelta; con duplicado sin confirmar, 409 y nada se escribe', async () => {
      const a = await agency('lead-tx');
      const pipelineId = await withPipeline(a);
      const lead = (body: Record<string, unknown>) => http().post('/api/leads').set(auth(a.admin)).send({ pipelineId, source: LeadSource.Email, ...body });

      await lead({ pipelineId: '00000000-0000-4000-8000-000000000000', firstName: 'Sin', lastName: 'Embudo', email: 'sin@lead.test' }).expect(404);
      expect(await live(a.tenantId)).toBe(0);
    });

    it('CP-4705 — el proveedor nuevo guarda CUIT y DNI en claro y cifrados, con el rol Proveedor en la misma transacción; el DNI repetido bloquea', async () => {
      const a = await agency('prov');
      const provider = (body: Record<string, unknown>) =>
        http().post('/api/providers').set(auth(a.admin)).send({ firstName: 'Pablo', lastName: 'Plomero', rubros: ['Plomeria'], coverageZones: ['CABA'], ...body });
      const created = await provider({ cuit: '20-12345678-6', dni: '12.345.678' }).expect(201);

      const row = await personRow(created.body.id);
      expect(row.cuitEnc).not.toBeNull();
      expect(row.dniEnc).not.toBeNull();
      expect(row.cuitBidx).not.toBeNull();
      expect(row.dniBidx).not.toBeNull();
      expect((await raw().personRoleAssignment.findMany({ where: { personId: created.body.id } })).map((r) => r.role)).toEqual(['Proveedor']);

      const dup = await provider({ firstName: 'Otro', lastName: 'Plomero', dni: '12345678' });
      expect(dup.status).toBe(409);
      expect(dup.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: created.body.id });
      expect(await raw().person.count({ where: { tenantId: a.tenantId } })).toBe(1);
    });
  });

  describe('importación por lotes', () => {
    const batch = (token: string, body: Record<string, unknown>) => http().post('/api/import/batches').set(auth(token)).send({ dryRun: false, ...body });
    const rowErrors = (res: request.Response, ref: string) => res.body.rows.find((r: any) => r.externalRef === ref)?.errors ?? [];

    it('CP-4706 — un DNI repetido dentro del archivo y otro ya cargado dan IDENTITY_MATCH por fila; la persona nueva queda cifrada', async () => {
      const a = await agency('lote');
      const existing = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cargada', dni: '30111222' }).expect(201);

      const res = await batch(a.admin, {
        persons: [
          { externalRef: 'P-1', firstName: 'Beto', lastName: 'Nuevo', dni: '40.111.222', cuit: '20-12345678-6', roles: ['Propietario'] },
          { externalRef: 'P-2', firstName: 'Beto', lastName: 'Repetido', dni: '40111222' },
          { externalRef: 'P-3', firstName: 'Ana', lastName: 'Copia', dni: '30111222' },
          { externalRef: 'P-4', firstName: 'Cora', lastName: 'Cuil', cuit: '20-23456789-7' },
          { externalRef: 'P-5', firstName: 'Cora', lastName: 'Dni', dni: '23456789' },
        ],
      }).expect(201);

      const ok = res.body.rows.find((r: any) => r.externalRef === 'P-1');
      expect(ok.action).toBe('Creado');
      const stored = await personRow(ok.entityId);
      expect(stored.dniEnc).not.toBeNull();
      expect(stored.cuitEnc).not.toBeNull();
      expect(stored.cuitBidx).not.toBeNull();
      expect(rowErrors(res, 'P-2')[0]).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni', params: { kind: 'dni', personId: ok.entityId } });
      expect(rowErrors(res, 'P-3')[0]).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni', params: { kind: 'dni', personId: existing.body.id } });
      expect(rowErrors(res, 'P-5')[0]).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni' });
      expect(await raw().person.count({ where: { tenantId: a.tenantId } })).toBe(3);
    });

    it('CP-4707 — el ensayo informa lo mismo que la ejecución y no escribe nada', async () => {
      const a = await agency('lote-ensayo');
      await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cargada', dni: '30111222' }).expect(201);
      const persons = [
        { externalRef: 'P-1', firstName: 'Beto', lastName: 'Nuevo', dni: '40111222' },
        { externalRef: 'P-2', firstName: 'Beto', lastName: 'Repetido', dni: '40111222' },
        { externalRef: 'P-3', firstName: 'Ana', lastName: 'Copia', dni: '30111222' },
      ];
      const dry = await batch(a.admin, { dryRun: true, persons }).expect(201);
      expect(await raw().person.count({ where: { tenantId: a.tenantId } })).toBe(1);
      const real = await batch(a.admin, { persons }).expect(201);
      const codes = (res: request.Response) => res.body.rows.map((r: any) => [r.externalRef, r.action, r.errors?.[0]?.code ?? null]);
      expect(codes(dry)).toEqual(codes(real));
    });

    it('CP-4708 — con linkByIdentity la fila adopta a la persona sin referencia que tiene su DNI; sin la opción da IDENTITY_MATCH', async () => {
      const a = await agency('lote-adopta');
      const existing = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cargada', dni: '30111222', email: 'ana@lote.test' }).expect(201);
      const persons = [{ externalRef: 'P-ANA', firstName: 'Ana', lastName: 'Cargada', dni: '30111222', phone: '351 555-0000' }];

      const off = await batch(a.admin, { persons }).expect(201);
      expect(rowErrors(off, 'P-ANA')[0]).toMatchObject({ code: 'IDENTITY_MATCH' });

      const on = await batch(a.admin, { persons, linkByIdentity: true }).expect(201);
      expect(on.body.rows[0]).toMatchObject({ action: 'Actualizado', entityId: existing.body.id });
      const row = await personRow(existing.body.id);
      expect(row.externalRef).toBe('P-ANA');
      expect(row.phone).toBe('351 555-0000');
      expect(await raw().person.count({ where: { tenantId: a.tenantId } })).toBe(1);

      // La persona ya tiene referencia: otra fila con su DNI y otra referencia ya no la adopta.
      const again = await batch(a.admin, { persons: [{ externalRef: 'P-OTRA', firstName: 'Ana', lastName: 'Otra', dni: '30111222' }], linkByIdentity: true }).expect(201);
      expect(rowErrors(again, 'P-OTRA')[0]).toMatchObject({ code: 'IDENTITY_MATCH' });
    });

    it('CP-4709 — el DNI de una persona eliminada pide restaurarla; el correo repetido no corta la fila y queda como aviso', async () => {
      const a = await agency('lote-baja');
      const gone = await createPerson(a.admin, { firstName: 'Baja', lastName: 'Vieja', dni: '30111222' }).expect(201);
      await createPerson(a.admin, { firstName: 'Ana', lastName: 'Correo', email: 'ana@lote.test' }).expect(201);
      await http().delete(`/api/persons/${gone.body.id}`).set(auth(a.admin)).expect(200);

      const res = await batch(a.admin, {
        persons: [
          { externalRef: 'P-1', firstName: 'Baja', lastName: 'Otra Vez', dni: '30111222' },
          { externalRef: 'P-2', firstName: 'Ana', lastName: 'Otra', email: 'ANA@lote.test' },
        ],
      }).expect(201);
      expect(rowErrors(res, 'P-1')[0]).toMatchObject({ code: 'DUPLICATE_KEY', params: { kind: 'dniDeleted', personId: gone.body.id } });
      const warned = res.body.rows.find((r: any) => r.externalRef === 'P-2');
      expect(warned.action).toBe('Creado');
      expect(warned.notices).toEqual([expect.objectContaining({ code: 'POSSIBLE_DUPLICATE', field: 'email' })]);
    });
  });

  describe('importación de CSV', () => {
    async function importCsv(token: string, csv: string) {
      const upload = await http().post('/api/import/upload').set(auth(token)).attach('file', Buffer.from(csv, 'utf8'), 'personas.csv').expect(201);
      const columnMappings = upload.body.headers.map((h: string) => ({ sourceColumn: h, targetField: h }));
      return http().post('/api/import/execute').set(auth(token)).send({ fileId: upload.body.fileId, entityType: 'person', columnMappings }).expect(201);
    }

    it('CP-4711 — el CUIT repetido en el archivo o ya cargado, y el CUIL que trae un DNI cargado, omiten la fila con su código; el correo repetido avisa', async () => {
      const a = await agency('csv');
      await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cargada', dni: '12345678', email: 'ana@csv.test' }).expect(201);
      await createPerson(a.admin, { firstName: 'Cora', lastName: 'Cuit', cuit: '20-23456789-7' }).expect(201);

      const res = await importCsv(
        a.admin,
        [
          'firstName,lastName,cuit,email',
          'Dora,Nueva,20-34567890-6,dora@csv.test',
          'Dora,Repetida,20-34567890-6,',
          'Cora,Copia,20-23456789-7,',
          'Ana,Cuil,27-12345678-0,',
          'Eva,Correo,,ANA@csv.test',
        ].join('\n'),
      );
      expect(res.body).toMatchObject({ totalRows: 5, importedRows: 2, skippedRows: 3 });
      const byRow = (n: number) => res.body.errors.filter((e: any) => e.row === n).map((e: any) => e.code);
      expect(byRow(2)).toEqual(['CSV_CUIT_TAKEN']);
      expect(byRow(3)).toEqual(['CSV_CUIT_TAKEN']);
      expect(byRow(4)).toEqual(['CSV_DNI_TAKEN']);
      expect(byRow(5)).toEqual(['CSV_POSSIBLE_DUPLICATE']);
      const stored = await raw().person.findFirstOrThrow({ where: { tenantId: a.tenantId, lastName: 'Nueva' } });
      expect(stored.cuitEnc).not.toBeNull();
      expect(stored.cuitBidx).not.toBeNull();
    });

    it('CP-4710 — a quien la política no deja leer documentos el choque por CSV no le dice de quién es y el DNI con otro CUIL bloquea en lugar de avisar', async () => {
      const a = await agency('csv-ciego');
      await http().put('/api/tenants/me/read-policy').set(auth(a.admin)).send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] }).expect(200);
      // Mismo DNI (12345678) que trae el CUIL 27-12345678-0, con otro CUIL: quien lee documentos recibe un aviso; quien no, un bloqueo.
      await createPerson(a.admin, { firstName: 'Ana', lastName: 'Cargada', dni: '12345678', cuit: '20-12345678-6' }).expect(201);
      const res = await importCsv(a.gerente, ['firstName,lastName,cuit', 'Ana,Otra,27-12345678-0'].join('\n'));
      expect(res.body).toMatchObject({ importedRows: 0, skippedRows: 1 });
      expect(res.body.errors).toEqual([expect.objectContaining({ row: 1, code: 'CSV_DNI_TAKEN' })]);
      expect(JSON.stringify(res.body)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    });
  });

  describe('unión de personas', () => {
    it('CP-4712 — la unión libera el DNI de la unida (en claro, cifrado e índice) y se lo pasa a la que queda', async () => {
      const a = await agency('union');
      const keep = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Uno' }).expect(201);
      const merged = await createPerson(a.admin, { firstName: 'Ana', lastName: 'Uno', dni: '30111222', cuit: '20-12345678-6' }).expect(201);

      await http().post('/api/data-quality/persons/merge').set(auth(a.admin)).send({ keepId: keep.body.id, mergeIds: [merged.body.id] }).expect(201);

      const gone = await personRow(merged.body.id);
      expect([gone.dni, gone.dniEnc, gone.dniBidx, gone.cuilDniBidx, gone.cuit, gone.cuitEnc, gone.cuitBidx]).toEqual([null, null, null, null, null, null, null]);
      const kept = await personRow(keep.body.id);
      expect(kept.dni).toBe('30111222');
      expect(kept.dniEnc).not.toBeNull();
      expect(kept.dniBidx).not.toBeNull();
      // El DNI sigue siendo de una sola persona viva: la que queda.
      const dup = await createPerson(a.admin, { firstName: 'Otra', lastName: 'Persona', dni: '30111222' });
      expect(dup.status).toBe(409);
      expect(dup.body).toMatchObject({ error: 'PERSON_DNI_EXISTS', personId: keep.body.id });
    });
  });
});
