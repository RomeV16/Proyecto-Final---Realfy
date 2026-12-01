import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PersonRole, UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';

const PASSWORD = 'Password123!';

/** Roles de una persona elegidos en el alta (observación del profesor: asignar varios roles al crearla). */
describe('Roles en el alta de una persona (e2e)', () => {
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

  async function admin(tag: string) {
    return registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
  }

  const rolesOf = async (personId: string) =>
    (await prisma.baseClient.personRoleAssignment.findMany({ where: { personId }, select: { role: true } }))
      .map((r) => r.role)
      .sort((a, b) => a.localeCompare(b));

  it('CP-3641 — el alta con varios roles los asigna en la misma operación y los devuelve', async () => {
    const a = await admin('alta');
    const res = await http()
      .post('/api/persons')
      .set(auth(a.accessToken))
      .send({ firstName: 'Ana', lastName: 'Varios', roles: [PersonRole.Propietario, PersonRole.Garante] })
      .expect(201);
    expect(res.body.roles.map((r: { role: string }) => r.role).sort()).toEqual([PersonRole.Garante, PersonRole.Propietario]);
    expect(await rolesOf(res.body.id)).toEqual([PersonRole.Garante, PersonRole.Propietario]);
    // Cada rol queda en la inmobiliaria de la persona.
    const rows = await prisma.baseClient.personRoleAssignment.findMany({ where: { personId: res.body.id } });
    expect(new Set(rows.map((r) => r.tenantId))).toEqual(new Set([a.user.tenantId]));

    const plain = await http().post('/api/persons').set(auth(a.accessToken)).send({ firstName: 'Beto', lastName: 'Sin' }).expect(201);
    expect(plain.body.roles).toEqual([]);
  });

  it('CP-3641 — proveedor e interesado tienen su propia pantalla: 400 ROLE_REQUIRES_OWN_FLOW sin crear a nadie', async () => {
    const a = await admin('propio');
    for (const role of [PersonRole.Proveedor, PersonRole.Lead]) {
      const res = await http()
        .post('/api/persons')
        .set(auth(a.accessToken))
        .send({ firstName: 'Ana', lastName: role, roles: [PersonRole.Inquilino, role] });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: 'ROLE_REQUIRES_OWN_FLOW', role });
    }
    const repeated = await http()
      .post('/api/persons')
      .set(auth(a.accessToken))
      .send({ firstName: 'Ana', lastName: 'Repetida', roles: [PersonRole.Inquilino, PersonRole.Inquilino] });
    expect(repeated.status).toBe(400);
    expect(repeated.body.error).toBe('VALIDATION_ERROR');
    expect(await prisma.baseClient.person.count({ where: { tenantId: a.user.tenantId } })).toBe(0);
  });

  it('CP-3641 — si el alta falla (CUIT de otra persona), tampoco quedan roles', async () => {
    const a = await admin('falla');
    await http().post('/api/persons').set(auth(a.accessToken)).send({ firstName: 'Ana', lastName: 'Uno', cuit: '20-12345678-6' }).expect(201);
    const before = await prisma.baseClient.personRoleAssignment.count();
    const dup = await http()
      .post('/api/persons')
      .set(auth(a.accessToken))
      .send({ firstName: 'Ana', lastName: 'Dos', cuit: '20-12345678-6', roles: [PersonRole.Inquilino] });
    expect(dup.status).toBe(409);
    expect(await prisma.baseClient.personRoleAssignment.count()).toBe(before);
  });

  it('CP-3641 — la edición ignora `roles` (se cambian en la sección de roles) y Lectura no da de alta', async () => {
    const a = await admin('edita');
    const p = await http().post('/api/persons').set(auth(a.accessToken)).send({ firstName: 'Ana', lastName: 'Edita' }).expect(201);
    await http().patch(`/api/persons/${p.body.id}`).set(auth(a.accessToken)).send({ notes: 'x', roles: [PersonRole.Inquilino] }).expect(200);
    expect(await rolesOf(p.body.id)).toEqual([]);

    await createUserDirect(prisma, a.user.tenantId, { email: 'lectura@edita.test', password: PASSWORD, role: UserRole.Lectura });
    const lectura = await loginUser(app, 'lectura@edita.test', PASSWORD);
    await http().post('/api/persons').set(auth(lectura.accessToken)).send({ firstName: 'No', lastName: 'Puede', roles: [PersonRole.Inquilino] }).expect(403);
  });
});
