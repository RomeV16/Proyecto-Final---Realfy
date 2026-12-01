import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';

const PASSWORD = 'Password123!';

/** Invitaciones del equipo: revocar y enlace en el fragmento (plan de personas y usuarios, paso A1). */
describe('Invitaciones del equipo (e2e)', () => {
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
  const invite = (token: string, email: string) => http().post('/api/users/invite').set(auth(token)).send({ email, roles: [UserRole.Ventas] });

  it('CP-3658 — el enlace de la invitación lleva el token en el fragmento (#t=), que no llega a ningún servidor ni al Referer', async () => {
    const a = await admin('fragmento');
    const res = await invite(a.accessToken, 'nueva@fragmento.test').expect(201);
    expect(res.body.link).toContain(`/auth/accept-invitation#t=${encodeURIComponent(res.body.token)}`);
    expect(res.body.link).not.toContain('?token=');
  });

  it('CP-3659 — el Admin revoca una invitación pendiente: deja de listarse y el enlace ya no sirve; se puede volver a invitar', async () => {
    const a = await admin('revoca');
    const inv = await invite(a.accessToken, 'nueva@revoca.test').expect(201);

    const revoked = await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(a.accessToken)).expect(200);
    expect(revoked.body).toMatchObject({ id: inv.body.id, revoked: true });
    const row = await prisma.baseClient.userInvitation.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(row.revokedAt).not.toBeNull();

    const team = await http().get('/api/users').set(auth(a.accessToken)).expect(200);
    expect(team.body.map((m: { email: string }) => m.email)).not.toContain('nueva@revoca.test');

    const accept = await http()
      .post('/api/users/accept-invitation')
      .send({ token: inv.body.token, password: PASSWORD, firstName: 'No', lastName: 'Entra' });
    expect(accept.status).toBe(400);
    expect(accept.body.error).toBe('INVITATION_REVOKED');
    await http().post(`/api/users/${inv.body.id}/invitation/resend`).set(auth(a.accessToken)).expect(404);
    await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(a.accessToken)).expect(404);

    // Revocada, el mismo correo se puede volver a invitar con un enlace nuevo que sí sirve.
    const again = await invite(a.accessToken, 'nueva@revoca.test').expect(201);
    expect(again.body.id).not.toBe(inv.body.id);
    await http()
      .post('/api/users/accept-invitation')
      .send({ token: again.body.token, password: PASSWORD, firstName: 'Sí', lastName: 'Entra' })
      .expect(201);
  });

  it('CP-3659 — solo el Admin revoca, y solo invitaciones de su inmobiliaria que no se aceptaron', async () => {
    const a = await admin('revoca2');
    const inv = await invite(a.accessToken, 'nueva@revoca2.test').expect(201);
    await createUserDirect(prisma, a.user.tenantId, { email: 'gerente@revoca2.test', password: PASSWORD, role: UserRole.Gerente });
    const gerente = await loginUser(app, 'gerente@revoca2.test', PASSWORD);
    await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(gerente.accessToken)).expect(403);

    const other = await admin('ajena');
    const foreign = await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(other.accessToken));
    expect(foreign.status).toBe(404);
    expect(foreign.body.error).toBe('INVITATION_NOT_FOUND');

    await http()
      .post('/api/users/accept-invitation')
      .send({ token: inv.body.token, password: PASSWORD, firstName: 'Ya', lastName: 'Entró' })
      .expect(201);
    await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(a.accessToken)).expect(404);
  });
});
