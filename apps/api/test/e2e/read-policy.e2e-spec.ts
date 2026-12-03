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
import { DEFAULT_READ_POLICY, READ_RESOURCES, UserRole } from '@realfy/shared';

const CBU = '0000000000000000000001';
const PASSWORD = 'Password123!';
const ALL_ROLES = Object.values(UserRole);
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('Política de lectura por rol (e2e)', () => {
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
  const get = (token: string, path: string) =>
    request(app.getHttpServer()).get(`/api${path}`).set(auth(token));
  const put = (token: string, body: unknown) =>
    request(app.getHttpServer()).put('/api/tenants/me/read-policy').set(auth(token)).send(body as object);

  /** Inmobiliaria con un usuario de cada rol (el Admin es quien se registra). */
  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of ALL_ROLES.filter((r) => r !== UserRole.Admin)) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, {
        email,
        password: PASSWORD,
        role,
      });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId: admin.user.tenantId as string, tokens };
  }

  async function personWithData(token: string) {
    const person = await request(app.getHttpServer())
      .post('/api/persons')
      .set(auth(token))
      .send({
        firstName: 'Ana',
        lastName: 'Prueba',
        dni: '00000001',
        cuit: '20-12345678-6',
        bankName: 'Banco Ficticio',
        cbu: CBU,
      })
      .expect(201);
    return person.body.id as string;
  }

  const policy = (overrides: Record<string, UserRole[]>) => ({ ...DEFAULT_READ_POLICY, ...overrides });

  describe('política por defecto', () => {
    it('CP-258 — sin configurar, cada rol lee como antes salvo el DNI, el CUIT y los archivos de documentos (Admin y Gerente) y las cuentas bancarias (además, Liquidaciones)', async () => {
      const { tokens } = await agency('default');
      const personId = await personWithData(tokens[UserRole.Admin]);

      for (const role of ALL_ROLES) {
        const person = await get(tokens[role], `/persons/${personId}`);
        expect(person.status).toBe(200);
        const documents = role === UserRole.Admin || role === UserRole.Gerente;
        expect([role, person.body.dni]).toEqual([role, documents ? '00000001' : null]);
        expect([role, person.body.cuit]).toEqual([role, documents ? '20-12345678-6' : null]);

        const bankReaders: UserRole[] = [UserRole.Admin, UserRole.Gerente, UserRole.Liquidaciones];
        const readsAccounts = bankReaders.includes(role);
        const accounts = await get(tokens[role], `/persons/${personId}/bank-accounts`);
        expect([role, accounts.status]).toEqual([role, readsAccounts ? 200 : 403]);
        if (!readsAccounts) expect(accounts.body).toMatchObject({ error: 'READ_FORBIDDEN', resource: 'persons.bankAccounts' });
        expect([role, person.body.bankAccounts?.[0]?.cbu ?? null]).toEqual([role, readsAccounts ? CBU : null]);

        for (const path of [
          '/renditions',
          '/invoices',
          '/reports/cashFlow',
          '/audit-logs',
          `/contracts/${MISSING_ID}/commission`,
        ]) {
          const res = await get(tokens[role], path);
          expect(res.body.error).not.toBe('READ_FORBIDDEN');
        }

        const access = await get(tokens[role], '/tenants/me/read-access').expect(200);
        expect(access.body.role).toBe(role);
        const { 'persons.files': files, 'persons.document': document, 'persons.bankAccounts': bank, ...rest } = access.body.resources as Record<string, boolean>;
        expect(Object.values(rest).every(Boolean)).toBe(true);
        expect([role, bank]).toEqual([role, readsAccounts]);
        expect([role, files]).toEqual([role, documents]);
        expect([role, document]).toEqual([role, documents]);
        expect(Object.keys(access.body.resources)).toEqual([...READ_RESOURCES]);
      }

      const stored = await get(tokens[UserRole.Admin], '/tenants/me/read-policy').expect(200);
      expect(stored.body).toEqual(DEFAULT_READ_POLICY);
    });

    it('CP-4302 — con la política por defecto Ventas no recibe el DNI ni el CUIT en la lista, y Admin y Gerente sí', async () => {
      const { tokens } = await agency('lista-defecto');
      const personId = await personWithData(tokens[UserRole.Admin]);
      for (const role of [UserRole.Ventas, UserRole.Liquidaciones, UserRole.Marketing, UserRole.Soporte, UserRole.Lectura]) {
        const list = await get(tokens[role], '/persons').expect(200);
        const row = list.body.items.find((p: { id: string }) => p.id === personId);
        expect([role, row.dni, row.cuit]).toEqual([role, null, null]);
      }
      const admin = await get(tokens[UserRole.Gerente], '/persons').expect(200);
      expect(admin.body.items.find((p: { id: string }) => p.id === personId)).toMatchObject({ dni: '00000001', cuit: '20-12345678-6' });
    });

    it('CP-4303 — una política guardada que ya listaba a Ventas se respeta: el valor por defecto nuevo no la toca', async () => {
      const { tokens } = await agency('guardada-abierta');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await put(tokens[UserRole.Admin], policy({ 'persons.document': ALL_ROLES })).expect(200);
      const ventas = await get(tokens[UserRole.Ventas], `/persons/${personId}`).expect(200);
      expect(ventas.body).toMatchObject({ dni: '00000001', cuit: '20-12345678-6' });
    });

    it('CP-4304 — Ventas edita la dirección de una persona con DNI y el DNI queda igual', async () => {
      const { tokens } = await agency('ventas-edita');
      const personId = await personWithData(tokens[UserRole.Admin]);
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/persons/${personId}`).set(auth(tokens[UserRole.Ventas])).send(body);
      await patch({ address: 'Calle Falsa 123' }).expect(200);
      await patch({ address: 'Calle Falsa 124' }).expect(200);
      const stored = await prisma.baseClient.person.findUnique({ where: { id: personId } });
      expect(stored).toMatchObject({ address: 'Calle Falsa 124', dni: '00000001', cuit: '20-12345678-6' });
    });

    it('CP-4305 — Ventas no puede borrar ni cambiar el DNI o el CUIT cargado: 403 DOCUMENT_READ_REQUIRED y no se guarda nada', async () => {
      const { tokens } = await agency('ventas-bloqueada');
      const personId = await personWithData(tokens[UserRole.Admin]);
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/persons/${personId}`).set(auth(tokens[UserRole.Ventas])).send(body);
      for (const body of [{ dni: null }, { dni: '' }, { dni: '00000002' }, { cuit: null }, { cuit: '20-11111111-2' }, { address: 'X', dni: '99999999' }, { dni: '00000001' }, { cuit: '20123456786' }]) {
        const res = await patch(body);
        expect([JSON.stringify(body), res.status, res.body.error]).toEqual([JSON.stringify(body), 403, 'DOCUMENT_READ_REQUIRED']);
      }
      const stored = await prisma.baseClient.person.findUnique({ where: { id: personId } });
      expect(stored).toMatchObject({ dni: '00000001', cuit: '20-12345678-6', address: null });
      // Un Gerente (lee documentos) sí puede cambiarlo.
      await request(app.getHttpServer()).patch(`/api/persons/${personId}`).set(auth(tokens[UserRole.Gerente])).send({ dni: '00000002' }).expect(200);
    });

    it('CP-4313 — Ventas que manda el mismo DNI o CUIT ya cargado (otro formato incluido) también recibe 403: no se compara, no hay oráculo', async () => {
      const { tokens } = await agency('ventas-oraculo');
      const personId = await personWithData(tokens[UserRole.Admin]);
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/persons/${personId}`).set(auth(tokens[UserRole.Ventas])).send(body);
      const results = [];
      for (const body of [{ dni: '00000001' }, { dni: 'DNI 0.000.001' }, { cuit: '20-12345678-6' }, { cuit: '20123456786' }, { dni: '00000009' }]) {
        const res = await patch(body);
        results.push([res.status, res.body.error]);
      }
      expect(results).toEqual(Array(5).fill([403, 'DOCUMENT_READ_REQUIRED']));
      await patch({ address: 'Calle 1' }).expect(200);
    });

    it('CP-4306 — Ventas puede cargar un DNI en una ficha que no lo tiene; vacío no cambia nada', async () => {
      const { tokens } = await agency('ventas-carga');
      const created = await request(app.getHttpServer())
        .post('/api/persons')
        .set(auth(tokens[UserRole.Ventas]))
        .send({ firstName: 'Luis', lastName: 'Sinpapeles' })
        .expect(201);
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/persons/${created.body.id}`).set(auth(tokens[UserRole.Ventas])).send(body);
      await patch({ dni: null, cuit: '' }).expect(200);
      await patch({ dni: '30111222' }).expect(200);
      const stored = await prisma.baseClient.person.findUnique({ where: { id: created.body.id } });
      expect(stored?.dni).toBe('30111222');
      await patch({ dni: '30111223' }).expect(403);
    });

    it('CP-4307 — lo mismo vale para el proveedor: Ventas no cambia ni borra el CUIT cargado', async () => {
      const { tokens } = await agency('ventas-proveedor');
      const created = await request(app.getHttpServer())
        .post('/api/providers')
        .set(auth(tokens[UserRole.Admin]))
        .send({ firstName: 'Pedro', lastName: 'Plomero', cuit: '20-12345678-6', rubros: ['Plomería'], coverageZones: ['CABA'] })
        .expect(201);
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/providers/${created.body.id}`).set(auth(tokens[UserRole.Ventas])).send(body);
      await patch({ cuit: null }).expect(403);
      await patch({ cuit: '20-11111111-2' }).expect(403);
      await patch({ notes: 'Nota', cuit: '20123456786' }).expect(403);
      await patch({ notes: 'Nota' }).expect(200);
      const stored = await prisma.baseClient.person.findUnique({ where: { id: created.body.id } });
      expect(stored?.cuit).toBe('20-12345678-6');
    });

    it('CP-4308 — la exportación de personas de Ventas sale sin la columna CUIT y la de Gerente la trae', async () => {
      const { tokens } = await agency('exporta');
      await personWithData(tokens[UserRole.Admin]);
      const csv = (token: string) =>
        request(app.getHttpServer()).get('/api/persons/export/csv').set(auth(token)).buffer(true).parse((res, cb) => {
          let data = '';
          res.on('data', (c: Buffer) => (data += c.toString('utf8')));
          res.on('end', () => cb(null, data));
        });
      const ventas = await csv(tokens[UserRole.Ventas]).expect(200);
      expect(String(ventas.body).split('\n')[0]).not.toContain('CUIT');
      expect(String(ventas.body)).not.toContain('20-12345678-6');
      const gerente = await csv(tokens[UserRole.Gerente]).expect(200);
      expect(String(gerente.body).split('\n')[0]).toContain('CUIT');
      expect(String(gerente.body)).toContain('20-12345678-6');
    });
  });

  describe('política personalizada', () => {
    it('CP-259 — sin acceso a cuentas bancarias, Ventas recibe 403 READ_FORBIDDEN', async () => {
      const { tokens } = await agency('cuentas');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await put(tokens[UserRole.Admin], policy({
        'persons.bankAccounts': [UserRole.Admin, UserRole.Liquidaciones],
      })).expect(200);

      const denied = await get(tokens[UserRole.Ventas], `/persons/${personId}/bank-accounts`);
      expect(denied.status).toBe(403);
      expect(denied.body.error).toBe('READ_FORBIDDEN');
      expect(denied.body.resource).toBe('persons.bankAccounts');

      await get(tokens[UserRole.Liquidaciones], `/persons/${personId}/bank-accounts`).expect(200);
      await get(tokens[UserRole.Admin], `/persons/${personId}/bank-accounts`).expect(200);

      const access = await get(tokens[UserRole.Ventas], '/tenants/me/read-access').expect(200);
      expect(access.body.resources['persons.bankAccounts']).toBe(false);
      expect(access.body.resources['persons.document']).toBe(false);
    });

    it('CP-260 — documentos y datos bancarios se enmascaran sin rechazar la persona', async () => {
      const { tokens } = await agency('mascara');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await put(tokens[UserRole.Admin], policy({
        'persons.document': [UserRole.Admin, UserRole.Gerente],
        'persons.bankAccounts': [UserRole.Admin],
      })).expect(200);

      const ventas = await get(tokens[UserRole.Ventas], `/persons/${personId}`);
      expect(ventas.status).toBe(200);
      expect(ventas.body).toMatchObject({
        firstName: 'Ana',
        lastName: 'Prueba',
        dni: null,
        cuit: null,
        bankAccounts: null,
      });

      const list = await get(tokens[UserRole.Ventas], '/persons').expect(200);
      const row = list.body.items.find((p: { id: string }) => p.id === personId);
      expect(row.dni).toBeNull();
      expect(row.firstName).toBe('Ana');

      const gerente = await get(tokens[UserRole.Gerente], `/persons/${personId}`).expect(200);
      expect(gerente.body.dni).toBe('00000001');
      expect(gerente.body.bankAccounts).toBeNull();

      const admin = await get(tokens[UserRole.Admin], `/persons/${personId}`).expect(200);
      expect(admin.body).toMatchObject({ dni: '00000001', cuit: '20-12345678-6' });
      expect(admin.body.bankAccounts[0].cbu).toBe(CBU);

      // la base no se modifica: solo la respuesta
      const stored = await prisma.baseClient.person.findUnique({ where: { id: personId } });
      expect(stored?.dni).toBe('00000001');
    });

    it('CP-261 — facturas, rendiciones, reportes, auditoría y comisión respetan la política', async () => {
      const { tokens } = await agency('recursos');
      await put(tokens[UserRole.Admin], policy({
        renditions: [UserRole.Admin],
        invoices: [UserRole.Admin],
        'reports.financial': [UserRole.Admin],
        audit: [UserRole.Admin],
        'contracts.commission': [UserRole.Admin],
      })).expect(200);

      for (const path of [
        '/renditions',
        '/invoices',
        '/reports/cashFlow',
        '/audit-logs',
        `/contracts/${MISSING_ID}/commission`,
      ]) {
        const denied = await get(tokens[UserRole.Gerente], path);
        expect([path, denied.status, denied.body.error]).toEqual([path, 403, 'READ_FORBIDDEN']);
        const allowed = await get(tokens[UserRole.Admin], path);
        expect([path, allowed.body.error === 'READ_FORBIDDEN']).toEqual([path, false]);
      }
    });
  });

  describe('política guardada que no coincide con los recursos de hoy', () => {
    it('CP-3283 — a una política guardada le falta un recurso (uno nuevo): ese recurso rige con su valor por defecto y el resto como se guardó', async () => {
      const { tokens, tenantId } = await agency('recurso-nuevo');
      const personId = await personWithData(tokens[UserRole.Admin]);
      const { invoices: _nuevo, ...stored } = policy({ 'persons.document': [UserRole.Admin, UserRole.Gerente] });
      await prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { readPolicy: { ...stored, recursoViejo: ['Admin'] } } });

      for (const role of ALL_ROLES.filter((r) => r !== UserRole.Marketing)) {
        const invoices = await get(tokens[role], '/invoices');
        expect([role, invoices.status]).toEqual([role, 200]);
      }
      const ventas = await get(tokens[UserRole.Ventas], `/persons/${personId}`).expect(200);
      expect(ventas.body).toMatchObject({ dni: null, cuit: null });
      const gerente = await get(tokens[UserRole.Gerente], `/persons/${personId}`).expect(200);
      expect(gerente.body.dni).toBe('00000001');
      await request(app.getHttpServer())
        .post('/api/properties')
        .set(auth(tokens[UserRole.Ventas]))
        .send({ title: 'Unidad de prueba', type: 'Departamento' })
        .expect(201);
      const access = await get(tokens[UserRole.Liquidaciones], '/tenants/me/read-access').expect(200);
      expect(access.body.resources.invoices).toBe(true);
    });

    it('CP-3284 — con una forma imposible, el Admin lee y emite; los demás reciben 403 solo en lo que depende de la política', async () => {
      const { tokens, tenantId } = await agency('forma-imposible');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { readPolicy: { invoices: 'todos' } } });

      const A = tokens[UserRole.Admin];
      await get(A, `/persons/${personId}/bank-accounts`).expect(200);
      expect((await get(A, `/persons/${personId}`).expect(200)).body.cuit).toBe('20-12345678-6');
      await get(A, '/invoices').expect(200);
      const emit = await request(app.getHttpServer()).post('/api/invoices/emit').set(auth(A)).send({});
      expect(emit.status).not.toBe(403);

      const L = tokens[UserRole.Liquidaciones];
      const invoices = await get(L, '/invoices');
      expect([invoices.status, invoices.body.error]).toEqual([403, 'READ_FORBIDDEN']);
      const person = await get(L, `/persons/${personId}`);
      expect([person.status, person.body.error]).toEqual([403, 'READ_FORBIDDEN']);
      // Lo que no depende de la política sigue: una lectura sin datos sensibles.
      await get(L, '/properties').expect(200);
      // La web sabe qué mostrar: el Admin, todo; los demás, nada hasta que se corrija la política.
      const adminAccess = await get(A, '/tenants/me/read-access').expect(200);
      expect(Object.values(adminAccess.body.resources).every(Boolean)).toBe(true);
      const otherAccess = await get(L, '/tenants/me/read-access').expect(200);
      expect(Object.values(otherAccess.body.resources).some(Boolean)).toBe(false);
    });
  });

  describe('aislamiento y permisos', () => {
    it('CP-262 — la política de una inmobiliaria no afecta a otra', async () => {
      const a = await agency('aislada-a');
      const b = await agency('aislada-b');
      const personA = await personWithData(a.tokens[UserRole.Admin]);
      const personB = await personWithData(b.tokens[UserRole.Admin]);

      await put(a.tokens[UserRole.Admin], policy({
        'persons.bankAccounts': [UserRole.Admin],
        'persons.document': [UserRole.Admin],
      })).expect(200);

      await get(a.tokens[UserRole.Ventas], `/persons/${personA}/bank-accounts`).expect(403);
      await get(b.tokens[UserRole.Gerente], `/persons/${personB}/bank-accounts`).expect(200);
      const b2 = await get(b.tokens[UserRole.Ventas], `/persons/${personB}`).expect(200);
      expect(b2.body.dni).toBeNull();
      expect((await get(b.tokens[UserRole.Gerente], `/persons/${personB}`).expect(200)).body.dni).toBe('00000001');

      const bPolicy = await get(b.tokens[UserRole.Admin], '/tenants/me/read-policy').expect(200);
      expect(bPolicy.body).toEqual(DEFAULT_READ_POLICY);
      const bRow = await prisma.baseClient.tenant.findUnique({
        where: { id: b.tenantId },
        select: { readPolicy: true },
      });
      expect(bRow?.readPolicy).toBeNull();
    });

    it('CP-263 — solo el Admin lee y cambia la política; se valida lo que se guarda', async () => {
      const { tokens } = await agency('permisos');

      for (const role of ALL_ROLES.filter((r) => r !== UserRole.Admin)) {
        const g = await get(tokens[role], '/tenants/me/read-policy');
        expect([role, g.status, g.body.error]).toEqual([role, 403, 'FORBIDDEN']);
        const p = await put(tokens[role], DEFAULT_READ_POLICY);
        expect([role, p.status, p.body.error]).toEqual([role, 403, 'FORBIDDEN']);
      }

      const noAdmin = await put(tokens[UserRole.Admin], policy({ audit: [UserRole.Gerente] }));
      expect(noAdmin.status).toBe(400);
      expect(noAdmin.body.error).toBe('VALIDATION_ERROR');

      expect((await put(tokens[UserRole.Admin], { ...DEFAULT_READ_POLICY, secretos: ['Admin'] })).status).toBe(400);
      expect((await put(tokens[UserRole.Admin], policy({ audit: ['Admin', 'Dios'] as UserRole[] }))).status).toBe(400);
      expect((await put(tokens[UserRole.Admin], { audit: ['Admin'] })).status).toBe(400);

      const saved = policy({ audit: [UserRole.Admin, UserRole.Gerente] });
      await put(tokens[UserRole.Admin], saved).expect(200);
      const read = await get(tokens[UserRole.Admin], '/tenants/me/read-policy').expect(200);
      expect(read.body).toEqual(saved);

      // volver a abrir todo se aplica de inmediato
      await put(tokens[UserRole.Admin], DEFAULT_READ_POLICY).expect(200);
      expect((await get(tokens[UserRole.Soporte], '/audit-logs')).body.error).not.toBe('READ_FORBIDDEN');
    });

    it('CP-1626 — GET /audit-logs enmascara el contenido sensible según la política de lectura del rol; lo guardado queda completo', async () => {
      const { tokens, tenantId } = await agency('auditoria');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await request(app.getHttpServer())
        .post(`/api/persons/${personId}/bank-accounts`)
        .set(auth(tokens[UserRole.Admin]))
        .send({ currency: 'ARS', bankName: 'Banco Ficticio', cbu: CBU, alias: 'ana.alias' })
        .expect(201);
      await put(tokens[UserRole.Admin], policy({
        'persons.document': [UserRole.Admin],
        'persons.bankAccounts': [UserRole.Admin],
      })).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      const read = async (role: UserRole) =>
        (await get(tokens[role], '/audit-logs?limit=100').expect(200)).body.items as Array<{ entity: string; changes: any }>;
      const text = (items: unknown) => JSON.stringify(items);

      const restricted = await read(UserRole.Gerente);
      expect(restricted.some((i) => i.entity === 'Person')).toBe(true);
      expect(text(restricted)).not.toContain(CBU);
      expect(text(restricted)).not.toContain('00000001');
      expect(text(restricted)).not.toContain('20-12345678-6');
      expect(text(restricted)).not.toContain('ana.alias');
      expect(restricted.find((i) => i.entity === 'Person' && i.changes?.firstName)?.changes).toMatchObject({
        firstName: 'Ana',
        dni: null,
        cuit: null,
        cbu: null,
      });

      const full = await read(UserRole.Admin);
      expect(text(full)).toContain(CBU);
      expect(text(full)).toContain('20-12345678-6');
      expect(text(full)).toContain('ana.alias');
      // Se guarda completo pero sellado (ADR-0027): en la base no queda el valor, y quien puede leerlo lo ve abierto.
      const stored = await prisma.baseClient.auditLog.findMany({ where: { tenantId } });
      expect(JSON.stringify(stored)).not.toContain(CBU);
      expect(JSON.stringify(stored)).toContain('$sealed');
    });

    it('CP-264 — con una política guardada inválida, la lectura sensible se deniega a quien no es Admin', async () => {
      const { tokens, tenantId } = await agency('cerrado');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await prisma.baseClient.tenant.update({
        where: { id: tenantId },
        data: { readPolicy: { audit: 'todos' } },
      });

      // El Admin lee todo por esquema: tampoco la guarda de @ReadResource depende de la política (CP-3282).
      await get(tokens[UserRole.Admin], `/persons/${personId}/bank-accounts`).expect(200);
      const gated = await get(tokens[UserRole.Liquidaciones], `/persons/${personId}/bank-accounts`);
      expect([gated.status, gated.body.error]).toEqual([403, 'READ_FORBIDDEN']);
      // Enmascarar no la consulta para el Admin, que lee todo por esquema (CP-3269); los demás roles reciben 403.
      const asAdmin = await get(tokens[UserRole.Admin], `/persons/${personId}`);
      expect([asAdmin.status, asAdmin.body.dni]).toEqual([200, '00000001']);
      const masked = await get(tokens[UserRole.Ventas], `/persons/${personId}`);
      expect([masked.status, masked.body.error]).toEqual([403, 'READ_FORBIDDEN']);
      // Una lectura sin datos sensibles no necesita la política.
      await get(tokens[UserRole.Ventas], '/properties').expect(200);
      // las rutas sin política siguen funcionando
      await get(tokens[UserRole.Admin], '/tenants/me').expect(200);
    });
  });
  describe('cuentas bancarias, CUIT de facturación y varios roles (PR4)', () => {
    const post = (token: string, path: string, body: object = {}) =>
      request(app.getHttpServer()).post(`/api${path}`).set(auth(token)).send(body);
    const patch = (token: string, path: string, body: object) =>
      request(app.getHttpServer()).patch(`/api${path}`).set(auth(token)).send(body);
    const del = (token: string, path: string) => request(app.getHttpServer()).delete(`/api${path}`).set(auth(token));

    async function accountOf(personId: string) {
      return (await prisma.baseClient.personBankAccount.findFirst({ where: { personId } }))!;
    }

    it('CP-4314 — GET /persons/:id/invoicing-settings: Liquidaciones y Lectura no reciben el CUIT de una persona sin emisor; Admin y Gerente sí', async () => {
      const { tokens } = await agency('fact-cuit');
      const personId = await personWithData(tokens[UserRole.Admin]);
      for (const role of [UserRole.Liquidaciones, UserRole.Lectura]) {
        const res = await get(tokens[role], `/persons/${personId}/invoicing-settings`).expect(200);
        expect([role, res.body.person.cuit, res.body.issuer]).toEqual([role, null, null]);
        expect(JSON.stringify(res.body)).not.toContain('20-12345678-6');
      }
      for (const role of [UserRole.Admin, UserRole.Gerente]) {
        const res = await get(tokens[role], `/persons/${personId}/invoicing-settings`).expect(200);
        expect([role, res.body.person.cuit]).toEqual([role, '20-12345678-6']);
      }
      // Una política guardada que le da la lectura de documentos a Liquidaciones se respeta.
      await put(tokens[UserRole.Admin], policy({ 'persons.document': [UserRole.Admin, UserRole.Liquidaciones] })).expect(200);
      const open = await get(tokens[UserRole.Liquidaciones], `/persons/${personId}/invoicing-settings`).expect(200);
      expect(open.body.person.cuit).toBe('20-12345678-6');
    });

    it('CP-4315 — cuentas bancarias por defecto: Ventas no las lee ni las cambia (403 BANK_ACCOUNTS_READ_REQUIRED) y no se toca nada', async () => {
      const { tokens } = await agency('cuentas-ventas');
      const personId = await personWithData(tokens[UserRole.Admin]);
      const before = await accountOf(personId);
      const ventas = tokens[UserRole.Ventas];
      const detail = await get(ventas, `/persons/${personId}`).expect(200);
      expect(JSON.stringify(detail.body)).not.toContain(CBU);
      expect((await get(ventas, `/persons/${personId}/bank-accounts`)).body.error).toBe('READ_FORBIDDEN');

      const attempts = [
        await post(ventas, `/persons/${personId}/bank-accounts`, { currency: 'USD', cbu: '0000000000000000000009' }),
        await patch(ventas, `/persons/${personId}/bank-accounts/${before.id}`, { cbu: '0000000000000000000008' }),
        await patch(ventas, `/persons/${personId}/bank-accounts/${before.id}`, { alias: null, cbu: null }),
        await del(ventas, `/persons/${personId}/bank-accounts/${before.id}`),
      ];
      expect(attempts.map((r) => [r.status, r.body.error])).toEqual(Array(4).fill([403, 'BANK_ACCOUNTS_READ_REQUIRED']));
      expect(await prisma.baseClient.personBankAccount.count({ where: { personId } })).toBe(1);
      expect(await accountOf(personId)).toMatchObject({ cbu: CBU, bankName: before.bankName, deletedAt: null });

      // Quien las lee (Gerente) las cambia.
      await patch(tokens[UserRole.Gerente], `/persons/${personId}/bank-accounts/${before.id}`, { alias: 'nuevo.alias' }).expect(200);
      // Liquidaciones las lee pero la ruta de escritura no es suya.
      await get(tokens[UserRole.Liquidaciones], `/persons/${personId}/bank-accounts`).expect(200);
      await patch(tokens[UserRole.Liquidaciones], `/persons/${personId}/bank-accounts/${before.id}`, { alias: 'x' }).expect(403);
    });

    it('CP-4316 — la exportación de personas de Ventas sale sin banco, CBU ni alias y la de Liquidaciones, con la cuenta', async () => {
      const { tokens } = await agency('cuentas-export');
      await personWithData(tokens[UserRole.Admin]);
      const csv = (token: string) =>
        request(app.getHttpServer()).get('/api/persons/export/csv').set(auth(token)).buffer(true).parse((res, cb) => {
          let data = '';
          res.on('data', (c: Buffer) => (data += c.toString('utf8')));
          res.on('end', () => cb(null, data));
        });
      const ventas = await csv(tokens[UserRole.Ventas]).expect(200);
      expect(String(ventas.body)).not.toContain(CBU);
      expect(String(ventas.body).split('\n')[0]).not.toContain('CBU');
      const liq = await csv(tokens[UserRole.Liquidaciones]);
      if (liq.status === 200) expect(String(liq.body)).toContain(CBU);
    });

    it('CP-4317 — una política guardada que lista a Ventas en cuentas se respeta: Ventas las ve y las cambia', async () => {
      const { tokens } = await agency('cuentas-guardada');
      const personId = await personWithData(tokens[UserRole.Admin]);
      await put(tokens[UserRole.Admin], policy({ 'persons.bankAccounts': [UserRole.Admin, UserRole.Ventas] })).expect(200);
      const acc = await accountOf(personId);
      await get(tokens[UserRole.Ventas], `/persons/${personId}/bank-accounts`).expect(200);
      await patch(tokens[UserRole.Ventas], `/persons/${personId}/bank-accounts/${acc.id}`, { alias: 'ventas.alias' }).expect(200);
      expect((await accountOf(personId)).alias).toBe('ventas.alias');
    });

    describe('usuario con varios roles', () => {
      async function multi(tag: string) {
        const { tenantId, tokens } = await agency(tag);
        const users: Record<string, string> = {};
        for (const [name, roles] of Object.entries({
          ventasLiq: [UserRole.Ventas, UserRole.Liquidaciones],
          ventasGerente: [UserRole.Ventas, UserRole.Gerente],
          ventasSoporte: [UserRole.Ventas, UserRole.Soporte],
        })) {
          const email = `${name}@${tag}.test`;
          await createUserDirect(prisma, tenantId, { email, password: PASSWORD, firstName: name, roles });
          users[name] = (await loginUser(app, email, PASSWORD)).accessToken;
        }
        return { admin: tokens[UserRole.Admin], users };
      }

      it('CP-4318 — regla 22: [Ventas, Liquidaciones] no cambia el DNI cargado (403); [Ventas, Gerente] sí (200)', async () => {
        const { admin, users } = await multi('multi-regla22');
        const personId = await personWithData(admin);
        for (const body of [{ dni: '00000002' }, { dni: null }, { cuit: '20-11111111-2' }]) {
          const res = await patch(users.ventasLiq, `/persons/${personId}`, body);
          expect([JSON.stringify(body), res.status, res.body.error]).toEqual([JSON.stringify(body), 403, 'DOCUMENT_READ_REQUIRED']);
        }
        expect(await prisma.baseClient.person.findUnique({ where: { id: personId }, select: { dni: true, cuit: true } })).toMatchObject({
          dni: '00000001',
          cuit: '20-12345678-6',
        });
        await patch(users.ventasLiq, `/persons/${personId}`, { address: 'Calle 1' }).expect(200);
        await patch(users.ventasGerente, `/persons/${personId}`, { dni: '00000002' }).expect(200);
        expect((await prisma.baseClient.person.findUnique({ where: { id: personId } }))?.dni).toBe('00000002');
      });

      it('CP-4319 — cuentas bancarias: [Ventas, Liquidaciones] y [Ventas, Gerente] las leen y cambian por la unión de roles; [Ventas, Soporte] no', async () => {
        const { admin, users } = await multi('multi-cuentas');
        const personId = await personWithData(admin);
        const acc = await accountOf(personId);
        const path = `/persons/${personId}/bank-accounts/${acc.id}`;
        const blind = await patch(users.ventasSoporte, path, { alias: 'ciego' });
        expect([blind.status, blind.body.error]).toEqual([403, 'BANK_ACCOUNTS_READ_REQUIRED']);
        expect((await get(users.ventasSoporte, `/persons/${personId}/bank-accounts`)).status).toBe(403);
        await get(users.ventasLiq, `/persons/${personId}/bank-accounts`).expect(200);
        await patch(users.ventasLiq, path, { alias: 'union.alias' }).expect(200);
        await patch(users.ventasGerente, path, { alias: 'union.gerente' }).expect(200);
        expect((await accountOf(personId)).alias).toBe('union.gerente');
      });
    });
  });
});
