import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AdjustmentPeriod, AdjustmentType, ContractType, DEFAULT_READ_POLICY, PersonRole, PropertyType, UserRole } from '@realfy/shared';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PiiService } from '../../src/common/pii/pii.service';
import { seedPerson } from '../../src/common/pii/pii.testing';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, createUserDirect, loginUser, registerUser, setupTestApp, teardownTestApp } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const CBU = '0170099220000067797370';

/**
 * Lectura de lo cifrado, coincidencias por índice ciego y únicos de identidad (ADR-0027, PR3). El CUIT, el DNI y los datos
 * de una cuenta se leen descifrados en toda lectura (también anidada); los duplicados se deciden por `cuitBidx` y
 * `dniBidx`; dos altas simultáneas con el mismo documento dan un 201 y un 409, nunca un 500.
 */
describe('Datos personales cifrados: lectura e identidad por índice ciego (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pii: PiiService;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const raw = rawPrisma;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    pii = app.get(PiiService);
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
    const login = async (role: UserRole) => {
      await createUserDirect(prisma, tenantId, { email: `${role.toLowerCase()}@${tag}.test`, password: PASSWORD, role });
      return (await loginUser(app, `${role.toLowerCase()}@${tag}.test`, PASSWORD)).accessToken as string;
    };
    return { admin: admin.accessToken as string, tenantId, ventas: await login(UserRole.Ventas) };
  }

  const create = (token: string, body: Record<string, unknown>) =>
    http().post('/api/persons').set(auth(token)).send({ firstName: 'Ana', lastName: 'Pérez', ...body });
  const flags = async (id: string) =>
    (await raw().$queryRaw<Array<{ identityConflict: boolean; dniShared: boolean; dniBidx: string | null; cuitBidx: string | null }>>`
      SELECT "identityConflict", "dniShared", "dniBidx", "cuitBidx" FROM persons WHERE id = ${id}`)[0];
  const seed = (tenantId: string, extra: Record<string, unknown>) =>
    seedPerson(prisma.baseClient, pii, { tenantId, firstName: 'Sembrada', lastName: String(Math.random()).slice(2, 8), ...extra });
  /** Una persona con solo lo cifrado: el texto en claro nace vacío. */
  const seedSealed = async (tenantId: string, input: { cuit?: string; dni?: string }, extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    const columns = await pii.identityData(prisma.baseClient, tenantId, id, input);
    return raw().person.create({ data: { id, tenantId, firstName: 'Cifrada', lastName: id.slice(0, 6), ...columns, cuit: null, dni: null, ...extra } });
  };

  /** Una fila como la deja un escritor anterior: texto en claro sin cifrado (por SQL, la única forma que queda de escribirlo). */
  const legacyPerson = async (tenantId: string, data: { firstName: string; lastName: string; cuit?: string; dni?: string; createdAt?: Date }) => {
    const id = randomUUID();
    await raw().$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cuit, dni, "createdAt", "updatedAt")
      VALUES (${id}, ${tenantId}, ${data.firstName}, ${data.lastName}, ${data.cuit ?? null}, ${data.dni ?? null}, ${data.createdAt ?? new Date()}, now())`;
    return { id };
  };

  describe('lectura transparente', () => {
    it('CP-4490 — con el texto en claro vacío, el CUIT y el DNI salen descifrados por la API, por select, por include anidado y por baseClient', async () => {
      const a = await agency('lectura');
      const sealed = await seedSealed(a.tenantId, { cuit: '20-12345678-6', dni: '12.345.678' });
      const accountId = randomUUID();
      await raw().personBankAccount.create({
        data: {
          id: accountId,
          tenantId: a.tenantId,
          personId: sealed.id,
          currency: 'ARS',
          isDefault: true,
          ...(await pii.bankAccountData(a.tenantId, accountId, { cbu: CBU, alias: 'ana.perez', holder: 'Ana Pérez' })),
          cbu: null,
          alias: null,
          holder: null,
        },
      });
      const [bare] = await raw().$queryRaw<Array<{ cuit: string | null }>>`SELECT cuit FROM persons WHERE id = ${sealed.id}`;
      expect(bare.cuit).toBeNull();

      const detail = (await http().get(`/api/persons/${sealed.id}`).set(auth(a.admin)).expect(200)).body;
      expect(detail).toMatchObject({ cuit: '20-12345678-6', dni: '12.345.678' });
      expect(detail.bankAccounts[0]).toMatchObject({ cbu: CBU, alias: 'ana.perez', holder: 'Ana Pérez' });

      const selected = await prisma.baseClient.person.findFirst({ where: { id: sealed.id }, select: { cuit: true } });
      expect(selected!.cuit).toBe('20-12345678-6');
      const viaAccount = await prisma.baseClient.personBankAccount.findFirst({
        where: { personId: sealed.id },
        select: { cbu: true, person: { select: { dni: true } } },
      });
      expect([viaAccount!.cbu, viaAccount!.person.dni]).toEqual([CBU, '12.345.678']);
      const base = await prisma.baseClient.person.findFirst({ where: { id: sealed.id }, include: { bankAccounts: true } });
      expect(base).toMatchObject({ cuit: '20-12345678-6', dni: '12.345.678' });
      expect(base!.bankAccounts[0]).toMatchObject({ cbu: CBU });
      await prisma.baseClient.$transaction(async (tx: any) => {
        expect((await tx.person.findFirst({ where: { id: sealed.id }, select: { dni: true } })).dni).toBe('12.345.678');
      });
    });

    it('CP-4491 — contract → persons → person incluido trae el documento descifrado', async () => {
      const a = await agency('anidado');
      const owner = await seedSealed(a.tenantId, { cuit: '20-12345678-6' });
      const tenant = await seedSealed(a.tenantId, { dni: '30111222' });
      await raw().personRoleAssignment.create({ data: { tenantId: a.tenantId, personId: tenant.id, role: PersonRole.Inquilino } });
      const property = await http().post('/api/properties').set(auth(a.admin)).send({ title: 'Anidado', type: PropertyType.Departamento }).expect(201);
      const contract = await http()
        .post('/api/contracts')
        .set(auth(a.admin))
        .send({
          propertyId: property.body.id,
          contractType: ContractType.Alquiler,
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2028-12-31T00:00:00.000Z',
          rentAmount: '100000.00',
          adjustmentType: AdjustmentType.IPC,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          guarantees: [],
          persons: [
            { personId: owner.id, role: PersonRole.Propietario },
            { personId: tenant.id, role: PersonRole.Inquilino },
          ],
        })
        .expect(201);
      const nested = await prisma.baseClient.contract.findFirst({
        where: { id: contract.body.id },
        include: { persons: { include: { person: true } }, lessors: { include: { person: true } } },
      });
      expect(nested!.persons.map((p: any) => p.person.dni)).toEqual(['30111222']);
      expect(nested!.lessors.map((l: any) => l.person.cuit)).toEqual(['20-12345678-6']);
    });

    it('CP-4492 — un cuitEnc manipulado, o copiado de otra fila, da 500 DATA_INTEGRITY_ERROR y no null', async () => {
      const a = await agency('manipulado');
      const one = await seed(a.tenantId, { cuit: '20-12345678-6' });
      const two = await seed(a.tenantId, { cuit: '27-98765432-1' });
      await http().get(`/api/persons/${one.id}`).set(auth(a.admin)).expect(200);
      // Copiado de otra fila de la misma inmobiliaria: los datos asociados llevan el id de la fila.
      await raw().$executeRaw`UPDATE persons SET "cuitEnc" = (SELECT "cuitEnc" FROM persons WHERE id = ${two.id}) WHERE id = ${one.id}`;
      const copied = await http().get(`/api/persons/${one.id}`).set(auth(a.admin));
      expect(copied.status).toBe(500);
      expect(copied.body.error).toBe('DATA_INTEGRITY_ERROR');
      expect(JSON.stringify(copied.body)).not.toContain('20-12345678-6');

      // Un byte cambiado.
      await raw().$executeRaw`UPDATE persons SET "cuitEnc" = set_byte("cuitEnc", 30, get_byte("cuitEnc", 30) # 1) WHERE id = ${two.id}`;
      const tampered = await http().get(`/api/persons/${two.id}`).set(auth(a.admin));
      expect(tampered.status).toBe(500);
      expect(tampered.body.error).toBe('DATA_INTEGRITY_ERROR');
    });

    it('CP-4493 — una fila todavía sin cifrar (pendiente del relleno) no devuelve el texto en claro: la única fuente es el cifrado; el relleno lo cifra y lo vacía', async () => {
      const a = await agency('pendiente');
      const pending = await legacyPerson(a.tenantId, { firstName: 'Pen', lastName: 'Diente', cuit: '20-12345678-6' });
      const detail = (await http().get(`/api/persons/${pending.id}`).set(auth(a.admin)).expect(200)).body;
      expect(detail.cuit).toBeNull();
      await app.get(PiiBackfillService).run();
      expect((await http().get(`/api/persons/${pending.id}`).set(auth(a.admin)).expect(200)).body.cuit).toBe('20-12345678-6');
    });
  });

  describe('únicos de identidad y concurrencia', () => {
    it('CP-4494 — dos altas a la vez con el mismo DNI dan un 201 y un 409 PERSON_DNI_EXISTS, nunca un 500', async () => {
      const a = await agency('carrera-dni');
      for (let round = 0; round < 3; round += 1) {
        const dni = `3011122${round}`;
        const results = await Promise.all([create(a.admin, { dni, lastName: 'Uno' }), create(a.admin, { dni: dni.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3'), lastName: 'Dos' })]);
        const statuses = results.map((r) => r.status).sort((x, y) => x - y);
        expect(statuses).toEqual([201, 409]);
        const loser = results.find((r) => r.status === 409)!;
        expect(loser.body.error).toBe('PERSON_DNI_EXISTS');
        expect(loser.body.personId).toBe(results.find((r) => r.status === 201)!.body.id);
      }
    });

    it('CP-4495 — lo mismo con el CUIT escrito en dos formatos', async () => {
      const a = await agency('carrera-cuit');
      const results = await Promise.all([create(a.admin, { cuit: '20-12345678-6', lastName: 'Uno' }), create(a.admin, { cuit: '20123456786', lastName: 'Dos' })]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toMatch(/^PERSON_(CUIT|DNI)_EXISTS$/);
    });

    it('CP-4496 — para un rol sin lectura de documentos, el 409 de la carrera llega sin id', async () => {
      const a = await agency('carrera-oculta');
      await http().put('/api/tenants/me/read-policy').set(auth(a.admin)).send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] }).expect(200);
      const results = await Promise.all([create(a.ventas, { dni: '30111222', lastName: 'Uno' }), create(a.ventas, { dni: '30111222', lastName: 'Dos' })]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.error).toBe('PERSON_DNI_EXISTS');
      expect(loser.body.personId).toBeUndefined();
    });

    it('CP-4497 — un par LE/LC confirmado se crea con dniShared y un tercero con ese DNI se bloquea', async () => {
      const a = await agency('lele');
      const first = await create(a.admin, { dni: '5.123.456', cuit: '20-05123456-2', lastName: 'Varón' }).expect(201);
      const warned = await create(a.admin, { dni: '5.123.456', cuit: '27-05123456-7', lastName: 'Mujer' });
      expect(warned.status).toBe(409);
      expect(warned.body.error).toBe('PERSON_POSSIBLE_DUPLICATE');
      const second = await create(a.admin, { dni: '5.123.456', cuit: '27-05123456-7', lastName: 'Mujer', acknowledgeDuplicates: [first.body.id] }).expect(201);
      expect(await flags(second.body.id)).toMatchObject({ dniShared: true, identityConflict: false });
      expect(await flags(first.body.id)).toMatchObject({ dniShared: false, identityConflict: false });
      const third = await create(a.admin, { dni: '5123456', lastName: 'Tercero' });
      expect(third.status).toBe(409);
      expect(third.body.error).toBe('PERSON_DNI_EXISTS');
    });

    it('CP-4498 — los dos únicos tienen predicado y no dejan repetir un índice entre las filas sin marcar', async () => {
      const a = await agency('indices');
      const one = await seed(a.tenantId, { dni: '30111222' });
      const index = (await flags(one.id)).dniBidx!;
      await expect(
        raw().$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", "dniBidx", "updatedAt") VALUES (gen_random_uuid(), ${a.tenantId}, 'X', 'Y', ${index}, now())`,
      ).rejects.toThrow(/23505|already exists/);
      // Con la marca de conflicto la fila queda fuera del único.
      await raw().$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", "dniBidx", "identityConflict", "updatedAt") VALUES (gen_random_uuid(), ${a.tenantId}, 'X', 'Y', ${index}, true, now())`;
      const defs = await raw().$queryRaw<Array<{ name: string; pred: string | null }>>`
        SELECT c.relname AS name, pg_get_expr(ix.indpred, ix.indrelid) AS pred FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid
        WHERE c.relname IN ('persons_cuitBidx_unique', 'persons_dniBidx_unique') AND ix.indisunique ORDER BY c.relname`;
      expect(defs.map((d) => d.name)).toEqual(['persons_cuitBidx_unique', 'persons_dniBidx_unique']);
      expect(defs.every((d) => !!d.pred)).toBe(true);
    });
  });

  describe('unión, marcas y restauración', () => {
    it('CP-4499 — al unir, la persona que se une queda sin DNI ni índices y la que queda abre su DNI', async () => {
      const a = await agency('union');
      const keep = await seed(a.tenantId, { lastName: 'Conservada' });
      const merged = await seed(a.tenantId, { lastName: 'Unida', dni: '12345678', cuit: '20-12345678-6' });
      await http().post('/api/data-quality/persons/merge').set(auth(a.admin)).send({ keepId: keep.id, mergeIds: [merged.id] }).expect(201);
      const [gone] = await raw().$queryRaw<Array<Record<string, unknown>>>`
        SELECT dni, cuit, "dniEnc", "cuitEnc", "dniBidx", "cuitBidx", "cuilDniBidx" FROM persons WHERE id = ${merged.id}`;
      expect(Object.values(gone).every((v) => v === null)).toBe(true);
      const kept = (await http().get(`/api/persons/${keep.id}`).set(auth(a.admin)).expect(200)).body;
      expect(kept).toMatchObject({ dni: '12345678', cuit: '20-12345678-6' });
      const [row] = await raw().$queryRaw<Array<{ dniEnc: Buffer | null }>>`SELECT "dniEnc" FROM persons WHERE id = ${keep.id}`;
      expect(pii.open('dni', a.tenantId, keep.id, row.dniEnc!)).toBe('12345678');
      // El DNI liberado no choca: se puede cargar de nuevo a otra persona.
      await create(a.admin, { dni: '12345678', lastName: 'Otra' }).expect(409);
    });

    it('CP-4500 — una ficha identityConflict se edita sin tocar el DNI, y corregirle el DNI le quita la marca', async () => {
      const a = await agency('marcas');
      const original = await seed(a.tenantId, { dni: '30111222' });
      const dup = await seed(a.tenantId, { dni: '30111222', identityConflict: true, firstName: 'Duplicada' });
      expect(await flags(dup.id)).toMatchObject({ identityConflict: true });
      await http().patch(`/api/persons/${dup.id}`).set(auth(a.admin)).send({ notes: 'sin tocar el DNI' }).expect(200);
      expect(await flags(dup.id)).toMatchObject({ identityConflict: true });
      // Corregir el DNI de la ficha marcada la saca del conflicto.
      const taken = await http().patch(`/api/persons/${dup.id}`).set(auth(a.admin)).send({ dni: '12345678' }).expect(200);
      expect(taken.body.dni).toBe('12345678');
      expect(await flags(dup.id)).toMatchObject({ identityConflict: false });
      expect((await flags(dup.id)).dniBidx).not.toBe((await flags(original.id)).dniBidx);
    });

    it('CP-4501 — restaurar una persona cuyo CUIT ya tiene otra viva responde PERSON_RESTORE_CONFLICT (por índice)', async () => {
      const a = await agency('restaurar');
      const gone = await seed(a.tenantId, { cuit: '20-12345678-6' });
      await http().delete(`/api/persons/${gone.id}`).set(auth(a.admin)).expect(200);
      // Otra viva con el mismo CUIT, cargada fuera del único (como las de antes).
      await seed(a.tenantId, { cuit: '20123456786', identityConflict: true });
      const res = await http().post(`/api/persons/${gone.id}/restore`).set(auth(a.admin));
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('PERSON_RESTORE_CONFLICT');
    });
  });

  describe('importación y unión con DNI compartido', () => {
    it('CP-4514 — una fila de importación con el DNI de otra persona viva se omite con el error del DNI, y la que trae otro DNI entra', async () => {
      const a = await agency('importar');
      await seed(a.tenantId, { dni: '12.345.678', lastName: 'Existente' });
      const res = await http()
        .post('/api/import/batches')
        .set(auth(a.admin))
        .send({
          dryRun: false,
          persons: [
            { externalRef: 'P-1', firstName: 'Cris', lastName: 'Repetida', dni: '12345678' },
            { externalRef: 'P-2', firstName: 'Dora', lastName: 'Nueva', dni: '30111222' },
          ],
          properties: [],
          contracts: [],
        })
        .expect(201);
      const row = (ref: string) => res.body.rows.find((r: any) => r.externalRef === ref);
      expect(row('P-1').errors[0]).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni' });
      expect(row('P-2').errors ?? []).toEqual([]);
      expect(await raw().person.count({ where: { tenantId: a.tenantId } })).toBe(2);
    });

    it('CP-4515 — al unir, un DNI que otra persona viva ya tiene se copia a la conservada, se informa y la ficha queda como conflicto de identidad', async () => {
      const a = await agency('union-compartida');
      const keep = await seed(a.tenantId, { lastName: 'Conservada' });
      const viva = await seed(a.tenantId, { dni: '30111222', lastName: 'Viva' });
      const dup = await seed(a.tenantId, { dni: '30111222', lastName: 'Duplicada', identityConflict: true });
      const res = await http().post('/api/data-quality/persons/merge').set(auth(a.admin)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
      expect(res.body.fillShared).toEqual([{ field: 'dni', sharedWithPersonId: viva.id }]);
      expect((await http().get(`/api/persons/${keep.id}`).set(auth(a.admin)).expect(200)).body.dni).toBe('30111222');
      expect(await flags(keep.id)).toMatchObject({ identityConflict: true });
      expect(await flags(viva.id)).toMatchObject({ identityConflict: false });
    });

    it('CP-4517 — al unir, la conservada marcada sale de identityConflict si nadie más tiene su documento; si lo comparte con otra viva, lo conserva', async () => {
      const a = await agency('union-resuelve');
      const original = await seed(a.tenantId, { dni: '30111222', lastName: 'Original', createdAt: new Date('2026-01-01T00:00:00Z') });
      const marcada = await seed(a.tenantId, { dni: '30111222', lastName: 'Marcada', identityConflict: true });
      await http().post('/api/data-quality/persons/merge').set(auth(a.admin)).send({ keepId: marcada.id, mergeIds: [original.id] }).expect(201);
      expect(await flags(marcada.id)).toMatchObject({ identityConflict: false });
      const detector = await http().get('/api/data-quality/identity-conflict').set(auth(a.admin)).expect(200);
      expect(JSON.stringify(detector.body)).not.toContain(marcada.id);

      // Con una tercera viva que todavía tiene el mismo DNI, la marca se conserva.
      const b = await agency('union-sigue');
      const first = await seed(b.tenantId, { dni: '30999888', lastName: 'Primera', createdAt: new Date('2026-01-01T00:00:00Z') });
      const second = await seed(b.tenantId, { dni: '30999888', lastName: 'Segunda', identityConflict: true });
      const third = await seed(b.tenantId, { lastName: 'Tercera' });
      await http().post('/api/data-quality/persons/merge').set(auth(b.admin)).send({ keepId: second.id, mergeIds: [third.id] }).expect(201);
      expect(await flags(second.id)).toMatchObject({ identityConflict: true });
      expect(await flags(first.id)).toMatchObject({ identityConflict: false });
    });

    it('CP-4517 — quitar el CUIT de una ficha dniShared con el DNI repetido la deja como conflicto de identidad', async () => {
      const a = await agency('quita-cuit');
      await seed(a.tenantId, { dni: '30444555', cuit: '20-30444555-6', lastName: 'Primera', createdAt: new Date('2026-01-01T00:00:00Z') });
      const shared = await seed(a.tenantId, { dni: '30444555', cuit: '27-30444555-2', lastName: 'Compartida', dniShared: true });
      await http().patch(`/api/persons/${shared.id}`).set(auth(a.admin)).send({ cuit: null }).expect(200);
      expect(await flags(shared.id)).toMatchObject({ dniShared: false, identityConflict: true });
    });
  });

  describe('búsqueda por documento', () => {
    it('CP-4502 — un DNI con puntos, un CUIL de 11 dígitos y un documento con letras encuentran; un fragmento ya no', async () => {
      const a = await agency('busqueda');
      const dniOnly = await seed(a.tenantId, { dni: '12.345.678', lastName: 'SoloDni' });
      const cuitOnly = await seed(a.tenantId, { cuit: '27-30111222-5', lastName: 'SoloCuit' });
      const passport = await seed(a.tenantId, { dni: 'AAB-123456', lastName: 'Pasaporte' });
      const search = async (text: string) => ((await http().get('/api/persons').query({ search: text }).set(auth(a.admin)).expect(200)).body.items as any[]).map((p) => p.id);
      expect(await search('12.345.678')).toEqual([dniOnly.id]);
      expect(await search('12345678')).toEqual([dniOnly.id]);
      expect(await search('12 345 678')).toEqual([dniOnly.id]);
      // El CUIL de 11 dígitos con el mismo DNI en el medio encuentra a quien se cargó solo con DNI.
      expect(await search('20-12345678-6')).toEqual([dniOnly.id]);
      expect(await search('27-30111222-5')).toEqual([cuitOnly.id]);
      expect(await search('30111222')).toEqual([cuitOnly.id]);
      expect(await search('aab123456')).toEqual([passport.id]);
      // Un fragmento ya no encuentra por documento.
      expect(await search('5678')).toEqual([]);
      expect(await search('2345')).toEqual([]);
    });

    it('CP-4503 — Ventas, con la política restringida, no encuentra por DNI ni por CUIT', async () => {
      const a = await agency('busqueda-ventas');
      await http().put('/api/tenants/me/read-policy').set(auth(a.admin)).send({ ...DEFAULT_READ_POLICY, 'persons.document': ['Admin'] }).expect(200);
      await seed(a.tenantId, { dni: '12345678', cuit: '20-12345678-6' });
      const found = async (token: string, text: string) => (await http().get('/api/persons').query({ search: text }).set(auth(token)).expect(200)).body.items.length;
      expect(await found(a.admin, '12345678')).toBe(1);
      expect(await found(a.ventas, '12345678')).toBe(0);
      expect(await found(a.ventas, '20-12345678-6')).toBe(0);
    });
  });

  describe('relleno y calidad de datos', () => {
    it('CP-4504 — al rellenar una fila que choca con otra ya indexada, el relleno marca la más nueva de las dos', async () => {
      const a = await agency('relleno');
      const older = await legacyPerson(a.tenantId, { firstName: 'Vieja', lastName: 'Ficha', dni: '12345678', createdAt: new Date('2026-01-01T00:00:00Z') });
      const newer = await legacyPerson(a.tenantId, { firstName: 'Nueva', lastName: 'Ficha', dni: '12.345.678', createdAt: new Date('2026-06-01T00:00:00Z') });
      const backfill = app.get(PiiBackfillService);
      const report = await backfill.run();
      expect(report.failed).toBe(0);
      expect(await flags(older.id)).toMatchObject({ identityConflict: false });
      expect(await flags(newer.id)).toMatchObject({ identityConflict: true });
      expect((await backfill.verify()).mismatches).toEqual([]);
      // La más nueva ya llegó indexada y la más vieja se rellena después: se marca igual la más nueva.
      const older2 = await legacyPerson(a.tenantId, { firstName: 'Antes', lastName: 'Ficha', dni: '98765432', createdAt: new Date('2026-01-01T00:00:00Z') });
      const newer2 = await seed(a.tenantId, { dni: '98.765.432' });
      await raw().$executeRaw`UPDATE persons SET "createdAt" = '2026-07-01T00:00:00Z' WHERE id = ${newer2.id}`;
      await backfill.run();
      expect(await flags(older2.id)).toMatchObject({ identityConflict: false });
      expect(await flags(newer2.id)).toMatchObject({ identityConflict: true });
    });

    it('CP-4505 — el detector identity-conflict lista las fichas marcadas y duplicate-dni no cuenta los pares dniShared', async () => {
      const a = await agency('calidad');
      await seed(a.tenantId, { dni: '5123456', cuit: '20-05123456-2', lastName: 'Varon' });
      await seed(a.tenantId, { dni: '5123456', cuit: '27-05123456-7', lastName: 'Mujer', dniShared: true });
      const base = await seed(a.tenantId, { dni: '30111222', lastName: 'Base' });
      const dup = await seed(a.tenantId, { dni: '30111222', lastName: 'Duplicada', identityConflict: true });
      const dupDni = (await http().get('/api/data-quality/duplicate-dni').set(auth(a.admin)).expect(200)).body;
      expect(dupDni.items.map((f: any) => f.members.map((m: any) => m.id).sort())).toEqual([[base.id, dup.id].sort()]);
      const conflicts = (await http().get('/api/data-quality/identity-conflict').set(auth(a.admin)).expect(200)).body;
      expect(conflicts.items).toHaveLength(1);
      expect(conflicts.items[0]).toMatchObject({ check: 'identity-conflict', entityId: dup.id });
      expect(conflicts.items[0].members.map((m: any) => m.id).sort()).toEqual([base.id, dup.id].sort());
      const summary = (await http().get('/api/data-quality').set(auth(a.admin)).expect(200)).body;
      expect(summary.checks.find((c: any) => c.check === 'identity-conflict').count).toBe(1);
    });

    it('CP-4506 — un proveedor con el CUIT de una persona existente la reutiliza por índice, escrito como se escriba', async () => {
      const a = await agency('proveedor');
      const person = await seed(a.tenantId, { cuit: '30-71234567-1', personType: 'Juridica', lastName: 'Existente' });
      const provider = await http()
        .post('/api/providers')
        .set(auth(a.admin))
        .send({ firstName: 'Taller', lastName: 'Existente', personType: 'Juridica', cuit: '30712345671', rubros: ['Plomería'], coverageZones: ['CABA'] })
        .expect(201);
      expect(provider.body.id).toBe(person.id);
    });
  });
});
