import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { hashRefreshToken } from '../../src/common/auth/refresh-token-hash';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import { MESSAGE_PROVIDERS, type MessageProvider } from '../../src/modules/messaging/providers/message-provider';

const PASSWORD = 'Password123!';
const MESSAGING_ENV = ['MESSAGING_MODE', 'MESSAGING_ALLOWLIST', 'ACCESS_LINK_DAILY_SEND_LIMIT', 'ACCESS_LINK_GLOBAL_DAILY_CAP', 'ACCESS_LINK_NEW_AGENCY_DAILY_CAP'] as const;

/** Completar la gestión de usuarios (plan U4): nombre ajeno, cambio de correo propio y ajeno, cierre de sesiones. */
describe('Usuarios completos (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let email: any;
  let mailConfigured = true;
  const saved: Record<string, string | undefined> = {};
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    for (const k of MESSAGING_ENV) saved[k] = process.env[k];
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    for (const k of MESSAGING_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    for (const k of MESSAGING_ENV) delete process.env[k];
    process.env.MESSAGING_MODE = 'off';
    // Cada pedido de cambio de correo reserva dos envíos (el enlace y el aviso): los topes de una inmobiliaria nueva se amplían.
    process.env.ACCESS_LINK_NEW_AGENCY_DAILY_CAP = '1000';
    process.env.ACCESS_LINK_DAILY_SEND_LIMIT = '1000';
    await cleanDatabase(prisma);
    email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((p) => p.channel === 'Email');
    email.reset();
    mailConfigured = true;
    jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockImplementation(() => mailConfigured);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    email.reset();
  });

  const admin = (tag: string) => registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
  const login = (address: string, password = PASSWORD) => http().post('/api/auth/login').send({ email: address, password });
  const runNow = (token: string) => http().post('/api/outbox/_run-now').set(auth(token)).expect(200);

  /** Invita y activa a un miembro del equipo. Sin servicio de correo el enlace vuelve a quien invita: así se activa sin bandeja. */
  async function member(adminToken: string, address: string, roles: string[] = [UserRole.Ventas]) {
    const before = mailConfigured;
    mailConfigured = false;
    try {
      const inv = await http().post('/api/users/invite').set(auth(adminToken)).send({ email: address, roles }).expect(201);
      const done = await http().post('/api/access/complete').send({ token: inv.body.token, password: PASSWORD, firstName: 'Mi', lastName: 'Embro' }).expect(200);
      return { id: done.body.user.id as string, accessToken: done.body.tokens.accessToken as string, refreshToken: done.body.tokens.refreshToken as string };
    } finally {
      mailConfigured = before;
    }
  }

  const tokenOf = (link: string) => decodeURIComponent(link.split('#t=')[1]);

  it('CP-4445 — el Admin edita el nombre de otro usuario (con varios roles) y queda auditado antes y después; solo el Admin y solo en su inmobiliaria', async () => {
    const a = await admin('nombre');
    const other = await admin('nombre-b');
    const m = await member(a.accessToken, 'multi@nombre.test', [UserRole.Ventas, UserRole.Liquidaciones]);
    const res = await http().patch(`/api/users/${m.id}/profile`).set(auth(a.accessToken)).send({ firstName: 'Lucía', lastName: 'Pérez' }).expect(200);
    expect(res.body).toMatchObject({ id: m.id, firstName: 'Lucía', lastName: 'Pérez', roles: ['Liquidaciones', 'Ventas'] });
    const rows = await prisma.baseClient.auditLog.findMany({ where: { entityId: m.id, tenantId: a.user.tenantId } });
    const row = rows.find((r) => (r.changes as any)?.operation === 'profile-update');
    expect(row).toBeDefined();
    expect(row!.userId).toBe(a.user.id);
    expect((row!.changes as any).before).toEqual({ firstName: 'Mi', lastName: 'Embro' });
    expect((row!.changes as any).after).toEqual({ firstName: 'Lucía', lastName: 'Pérez' });
    // El mismo nombre no deja otra fila de servicio.
    await http().patch(`/api/users/${m.id}/profile`).set(auth(a.accessToken)).send({ firstName: 'Lucía', lastName: 'Pérez' }).expect(200);
    expect((await prisma.baseClient.auditLog.findMany({ where: { entityId: m.id } })).filter((r) => (r.changes as any)?.operation === 'profile-update')).toHaveLength(1);
    // Ni un usuario sin Admin, ni un Admin de otra inmobiliaria, ni campos de más.
    await http().patch(`/api/users/${a.user.id}/profile`).set(auth(m.accessToken)).send({ firstName: 'X', lastName: 'Y' }).expect(403);
    await http().patch(`/api/users/${m.id}/profile`).set(auth(other.accessToken)).send({ firstName: 'X', lastName: 'Y' }).expect(404);
    await http().patch(`/api/users/${m.id}/profile`).set(auth(a.accessToken)).send({ firstName: 'X', lastName: 'Y', roles: ['Admin'] }).expect(400);
    await http().patch(`/api/users/${m.id}/profile`).set(auth(a.accessToken)).send({ firstName: '  ', lastName: 'Y' }).expect(400);
  });

  it('CP-4446 — cambio de correo de otro usuario: hasta confirmar sigue entrando con el viejo, el aviso va al viejo sin enlace, al confirmar entra con el nuevo, sus sesiones se cierran y se audita antes y después', async () => {
    const a = await admin('correo');
    const m = await member(a.accessToken, 'viejo@correo.test', [UserRole.Ventas, UserRole.Gerente]);
    const second = await login('viejo@correo.test').expect(200);

    const req = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'Nuevo@Correo.test' }).expect(202);
    expect(req.body).toMatchObject({ newEmail: 'nuevo@correo.test', emailQueued: true });
    expect(req.body.link).toBeUndefined();
    await login('viejo@correo.test').expect(200);
    await login('nuevo@correo.test').expect(401);
    expect((await http().get('/api/users').set(auth(a.accessToken)).expect(200)).body.find((u: any) => u.id === m.id)).toMatchObject({
      email: 'viejo@correo.test',
      pendingEmail: 'nuevo@correo.test',
    });

    const queued = await prisma.baseClient.messageOutbox.findMany({ where: { relatedType: 'AccessLink' }, orderBy: { templateKey: 'asc' } });
    expect(queued.map((q) => [q.templateKey, q.to])).toEqual([
      ['email_change_confirm', 'nuevo@correo.test'],
      ['email_change_notice', 'viejo@correo.test'],
    ]);
    expect((await runNow(a.accessToken)).body).toMatchObject({ sent: 2 });
    const confirm = email.sent.find((s: any) => s.templateKey === 'email_change_confirm');
    const notice = email.sent.find((s: any) => s.templateKey === 'email_change_notice');
    expect(notice.to).toBe('viejo@correo.test');
    expect(JSON.stringify(notice.vars)).not.toContain('activar');
    expect(JSON.stringify(notice.vars)).toContain('n***@correo.test');
    const token = tokenOf(confirm.vars.link);

    const inspected = await http().post('/api/access/inspect').send({ token }).expect(200);
    expect(inspected.body).toMatchObject({ purpose: 'StaffEmailChange', needsName: false, emailMasked: 'n***@correo.test' });
    const done = await http().post('/api/access/complete').set('User-Agent', 'e2e-browser').send({ token }).expect(200);
    expect(done.body).toEqual({ purpose: 'StaffEmailChange', emailChanged: true });
    expect(done.headers['set-cookie']).toBeUndefined();

    await login('viejo@correo.test').expect(401);
    const fresh = await login('nuevo@correo.test').expect(200);
    expect(fresh.body.user.roles).toEqual(['Gerente', 'Ventas']);
    // Las sesiones anteriores quedaron cerradas.
    const tokens = await prisma.baseClient.refreshToken.findMany({ where: { userId: m.id } });
    const closed = tokens.filter((t) => [m.refreshToken, second.body.tokens.refreshToken].map(hashRefreshToken).includes(t.token));
    expect(closed).toHaveLength(2);
    expect(closed.every((t) => t.isRevoked)).toBe(true);

    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_USED');
    const logs = await prisma.baseClient.auditLog.findMany({ where: { entityId: m.id } });
    const ops = logs.map((l) => (l.changes as any)?.operation);
    expect(ops).toEqual(expect.arrayContaining(['email-change-request', 'email-change-confirm']));
    const applied = logs.find((l) => (l.changes as any)?.operation === 'email-change-confirm')!;
    expect(applied.changes).toMatchObject({ before: { email: 'viejo@correo.test' }, after: { email: 'nuevo@correo.test' } });
    expect(JSON.stringify(logs)).not.toContain(token);
    // La confirmación guarda desde dónde se hizo; el pedido, si el enlace se le entregó al Admin (nunca el enlace).
    expect(applied).toMatchObject({ userAgent: 'e2e-browser' });
    expect(applied.ipAddress).toEqual(expect.any(String));
    const requested = logs.find((l) => (l.changes as any)?.operation === 'email-change-request')!;
    expect(requested.changes).toMatchObject({ byAdmin: true, emailQueued: true, linkReturned: false });
    // Cada pedido reserva dos envíos (enlace y aviso) contra el tope diario: pasado el tope, 429 y no queda un enlace abierto.
    process.env.ACCESS_LINK_NEW_AGENCY_DAILY_CAP = '2';
    const capped = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'tope@correo.test' }).expect(429);
    expect(capped.body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
    expect(await prisma.baseClient.accessLink.count({ where: { userId: m.id, purpose: 'StaffEmailChange', usedAt: null, revokedAt: null } })).toBe(0);
  });

  it('CP-4447 — correo ocupado: en la propia inmobiliaria se rechaza al pedir; en otra, recién al confirmar (EMAIL_IN_USE) y el enlace queda gastado', async () => {
    const a = await admin('ocupado');
    const b = await admin('ocupado-b');
    const m = await member(a.accessToken, 'uno@ocupado.test');
    await member(a.accessToken, 'dos@ocupado.test');
    expect((await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'DOS@ocupado.test' }).expect(409)).body.error).toBe('USER_ALREADY_EXISTS');
    expect((await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'UNO@ocupado.test' }).expect(400)).body.error).toBe('EMAIL_UNCHANGED');
    // Pedir no revela que otra inmobiliaria ya lo usa.
    mailConfigured = false;
    const req = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: b.user.email }).expect(202);
    expect(req.body.emailQueued).toBe(false);
    const res = await http().post('/api/access/complete').send({ token: tokenOf(req.body.link) }).expect(409);
    expect(res.body.error).toBe('EMAIL_IN_USE');
    expect((await http().post('/api/access/complete').send({ token: tokenOf(req.body.link) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    await login('uno@ocupado.test').expect(200);
    expect(await prisma.baseClient.user.count({ where: { email: b.user.email } })).toBe(1);
  });

  it('CP-4448 — carreras: dos usuarios que piden el mismo correo nuevo dejan una sola cuenta con él; un pedido nuevo reemplaza al anterior; un registro y una confirmación del mismo correo también', async () => {
    const a = await admin('carrera');
    const u1 = await member(a.accessToken, 'u1@carrera.test');
    const u2 = await member(a.accessToken, 'u2@carrera.test');
    mailConfigured = false;
    for (let i = 0; i < 3; i++) {
      const address = `destino${i}@carrera.test`;
      const [r1, r2] = await Promise.all([
        http().post(`/api/users/${u1.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: address }).expect(202),
        http().post(`/api/users/${u2.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: address }).expect(202),
      ]);
      const [c1, c2] = await Promise.all([
        http().post('/api/access/complete').send({ token: tokenOf(r1.body.link) }),
        http().post('/api/access/complete').send({ token: tokenOf(r2.body.link) }),
      ]);
      expect([c1.status, c2.status].sort()).toEqual([200, 409]);
      expect(await prisma.baseClient.user.count({ where: { email: address } })).toBe(1);
      // Se devuelve el correo al que perdió para repetir la vuelta con otro destino.
      const winner = await prisma.baseClient.user.findFirstOrThrow({ where: { email: address } });
      await prisma.baseClient.user.update({ where: { id: winner.id }, data: { email: `${winner.id}@vuelta.test` } });
    }
    // Un pedido nuevo del mismo usuario reemplaza al anterior.
    const first = await http().post(`/api/users/${u1.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'primero@carrera.test' }).expect(202);
    const second = await http().post(`/api/users/${u1.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'segundo@carrera.test' }).expect(202);
    expect((await http().post('/api/access/complete').send({ token: tokenOf(first.body.link) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    expect(await prisma.baseClient.accessLink.count({ where: { userId: u1.id, purpose: 'StaffEmailChange', usedAt: null, revokedAt: null } })).toBe(1);
    // Una confirmación y un registro del mismo correo a la vez dejan una sola cuenta.
    const [confirmed, registered] = await Promise.all([
      http().post('/api/access/complete').send({ token: tokenOf(second.body.link) }),
      http().post('/api/auth/register').send({ email: 'segundo@carrera.test', password: PASSWORD, firstName: 'Re', lastName: 'Gistro' }),
    ]);
    expect([confirmed.status, registered.status].filter((s) => s < 300)).toHaveLength(1);
    expect(await prisma.baseClient.user.count({ where: { email: 'segundo@carrera.test' } })).toBe(1);
  });

  it('CP-4449 — el propio correo pide la contraseña actual y nunca devuelve el enlace; sin correo no hay cambio; un enlace vencido o de una cuenta dada de baja no sirve', async () => {
    const a = await admin('propio');
    const m = await member(a.accessToken, 'yo@propio.test');
    await http().post('/api/users/me/email-change').set(auth(m.accessToken)).send({ newEmail: 'nuevo@propio.test', currentPassword: 'mala' }).expect(400);
    const ok = await http().post('/api/users/me/email-change').set(auth(m.accessToken)).send({ newEmail: 'nuevo@propio.test', currentPassword: PASSWORD }).expect(202);
    expect(ok.body).toMatchObject({ newEmail: 'nuevo@propio.test', emailQueued: true });
    expect(ok.body.link).toBeUndefined();
    // Se confirma antes de que salga el correo: el enlace ya usado no sale, pero el aviso a la dirección vieja sí.
    const queuedLink = (await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { templateKey: 'email_change_confirm' } })).vars as any;
    await http().post('/api/access/complete').send({ token: tokenOf(queuedLink.link) }).expect(200);
    await runNow(a.accessToken);
    expect(email.sent.map((s: any) => s.templateKey)).toEqual(['email_change_notice']);
    expect(await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { templateKey: 'email_change_confirm' } })).toMatchObject({
      status: 'Cancelled',
      statusReason: 'LINK_NO_LONGER_VALID',
    });
    await login('nuevo@propio.test').expect(200);
    // El Admin no usa la ruta de otro para el propio correo.
    expect((await http().post(`/api/users/${a.user.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'otro@propio.test' }).expect(400)).body.error).toBe('USE_OWN_EMAIL_CHANGE');
    // Sin servicio de correo no hay cambio propio y no queda ningún enlace abierto.
    mailConfigured = false;
    const none = await http().post('/api/users/me/email-change').set(auth(m.accessToken)).send({ newEmail: 'sin@propio.test', currentPassword: PASSWORD }).expect(503);
    expect(none.body.error).toBe('EMAIL_CHANGE_UNAVAILABLE');
    expect(await prisma.baseClient.accessLink.count({ where: { userId: m.id, purpose: 'StaffEmailChange', usedAt: null, revokedAt: null } })).toBe(0);
    // Vencido, y de una cuenta dada de baja.
    const pending = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'tarde@propio.test' }).expect(202);
    await prisma.baseClient.accessLink.updateMany({ where: { userId: m.id, usedAt: null, revokedAt: null }, data: { expiresAt: new Date('2020-01-01') } });
    expect((await http().post('/api/access/complete').send({ token: tokenOf(pending.body.link) }).expect(400)).body.error).toBe('ACCESS_LINK_EXPIRED');
    const again = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'baja@propio.test' }).expect(202);
    await http().post(`/api/users/${m.id}/deactivate`).set(auth(a.accessToken)).expect(201);
    expect((await http().post('/api/access/complete').send({ token: tokenOf(again.body.link) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'baja2@propio.test' }).expect(409);
  });

  it('CP-4444 — cerrar las demás sesiones conserva la actual; el Admin cierra todas las de otro; el último Admin sigue pudiendo operar', async () => {
    const a = await admin('sesiones');
    const s2 = await login(a.user.email).expect(200);
    const s3 = await login(a.user.email).expect(200);
    // Sin identificar la sesión actual no revoca nada.
    expect((await http().post('/api/auth/sessions/revoke-others').set(auth(a.accessToken)).send({}).expect(400)).body.error).toBe('CURRENT_SESSION_REQUIRED');
    const res = await http().post('/api/auth/sessions/revoke-others').set(auth(a.accessToken)).send({ refreshToken: a.refreshToken }).expect(200);
    expect(res.body).toEqual({ revoked: 2 });
    const rows = await prisma.baseClient.refreshToken.findMany({ where: { userId: a.user.id } });
    const state = (t: string) => rows.find((r) => r.token === hashRefreshToken(t))!.isRevoked;
    expect([state(a.refreshToken), state(s2.body.tokens.refreshToken), state(s3.body.tokens.refreshToken)]).toEqual([false, true, true]);
    await http().post('/api/auth/refresh').send({ refreshToken: a.refreshToken }).expect(200);
    const audited = await prisma.baseClient.auditLog.findMany({ where: { entityId: a.user.id } });
    expect(audited.some((l) => (l.changes as any)?.operation === 'sessions-revoke-others' && (l.changes as any)?.revoked === 2)).toBe(true);

    // El Admin cierra las de otro; un usuario sin Admin no puede; ni de otra inmobiliaria.
    const m = await member(a.accessToken, 'otro@sesiones.test');
    const b = await admin('sesiones-b');
    await http().post(`/api/users/${m.id}/sessions/revoke`).set(auth(m.accessToken)).expect(403);
    await http().post(`/api/users/${m.id}/sessions/revoke`).set(auth(b.accessToken)).send({}).expect(404);
    const closed = await http().post(`/api/users/${m.id}/sessions/revoke`).set(auth(a.accessToken)).send({}).expect(200);
    expect(closed.body.revoked).toBeGreaterThanOrEqual(1);
    expect((await prisma.baseClient.refreshToken.findMany({ where: { userId: m.id } })).every((t) => t.isRevoked)).toBe(true);
    // El único Admin también puede cerrar la sesión de otro Admin sin dejar a la inmobiliaria sin ninguno.
    await http().post(`/api/users/${a.user.id}/sessions/revoke`).set(auth(a.accessToken)).send({}).expect(200);
    expect(await prisma.baseClient.user.count({ where: { tenantId: a.user.tenantId, isActive: true, roles: { has: 'Admin' } } })).toBe(1);
  });

  /** Un atacante con la contraseña de la víctima deja un cambio de correo abierto: devuelve el token del correo nuevo. */
  async function openAttack(victim: { id: string; accessToken: string }, address: string, password = PASSWORD) {
    await http().post('/api/users/me/email-change').set(auth(victim.accessToken)).send({ newEmail: address, currentPassword: password }).expect(202);
    const queued = (await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { templateKey: 'email_change_confirm', to: address } })).vars as any;
    return tokenOf(queued.link);
  }

  it('CP-4432 — un cambio de correo abierto no sobrevive al cambio de contraseña, al restablecimiento ni al cierre de sesiones (propio o del Admin)', async () => {
    const a = await admin('ataque');
    const m = await member(a.accessToken, 'victima@ataque.test');

    // 1) la víctima cambia la contraseña.
    let token = await openAttack(m, 'atacante1@ataque.test');
    await http().post('/api/auth/change-password').set(auth(m.accessToken)).send({ currentPassword: PASSWORD, newPassword: 'Nueva12345!' }).expect(204);
    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    expect(await prisma.baseClient.messageOutbox.count({ where: { templateKey: 'email_change_confirm', status: 'Cancelled' } })).toBe(1);
    const second = await login('victima@ataque.test', 'Nueva12345!').expect(200);
    const victim = { id: m.id, accessToken: second.body.tokens.accessToken as string, refreshToken: second.body.tokens.refreshToken as string };

    // 2) el restablecimiento por enlace.
    token = await openAttack(victim, 'atacante2@ataque.test', 'Nueva12345!');
    const reset = await http().post(`/api/users/${m.id}/password-reset-link`).set(auth(a.accessToken)).expect(201);
    await http().post('/api/auth/password-reset/confirm').send({ token: reset.body.token, newPassword: 'Otra123456!' }).expect(204);
    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    const third = await login('victima@ataque.test', 'Otra123456!').expect(200);
    const victim3 = { id: m.id, accessToken: third.body.tokens.accessToken as string, refreshToken: third.body.tokens.refreshToken as string };

    // 3) el Admin cierra todas las sesiones.
    token = await openAttack(victim3, 'atacante3@ataque.test', 'Otra123456!');
    const closed = await http().post(`/api/users/${m.id}/sessions/revoke`).set(auth(a.accessToken)).send({}).expect(200);
    expect(closed.body.revoked).toBeGreaterThanOrEqual(1);
    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    const audited = await prisma.baseClient.auditLog.findMany({ where: { entityId: m.id } });
    expect(audited.some((l) => (l.changes as any)?.operation === 'sessions-revoke' && (l.changes as any)?.emailChangesRevoked === 1)).toBe(true);

    // 4) la víctima cierra las demás sesiones (los pedidos anteriores ya no cuentan para el tope diario).
    await prisma.baseClient.accessLink.updateMany({ where: { userId: m.id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    const fourth = await login('victima@ataque.test', 'Otra123456!').expect(200);
    const attacker = { id: m.id, accessToken: fourth.body.tokens.accessToken as string };
    token = await openAttack(attacker, 'atacante4@ataque.test', 'Otra123456!');
    await http().post('/api/auth/sessions/revoke-others').set(auth(attacker.accessToken)).send({ refreshToken: fourth.body.tokens.refreshToken }).expect(200);
    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    expect((await prisma.baseClient.user.findUniqueOrThrow({ where: { id: m.id } })).email).toBe('victima@ataque.test');
  });

  it('CP-4433 — el usuario cancela su propio cambio de correo pendiente sin contraseña; solo el suyo y queda auditado', async () => {
    const a = await admin('cancelar');
    const m = await member(a.accessToken, 'yo@cancelar.test');
    const other = await member(a.accessToken, 'otro@cancelar.test');
    const token = await openAttack(m, 'nuevo@cancelar.test');
    const otherToken = await openAttack(other, 'nuevo2@cancelar.test');
    const res = await http().post('/api/users/me/email-change/revoke').set(auth(m.accessToken)).send({}).expect(200);
    expect(res.body).toEqual({ revoked: 1 });
    expect((await http().post('/api/access/complete').send({ token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    // El del otro sigue vivo.
    expect((await http().post('/api/access/inspect').send({ token: otherToken }).expect(200)).body.purpose).toBe('StaffEmailChange');
    expect((await http().post('/api/users/me/email-change/revoke').set(auth(m.accessToken)).send({}).expect(200)).body).toEqual({ revoked: 0 });
    const logs = await prisma.baseClient.auditLog.findMany({ where: { entityId: m.id } });
    expect(logs.some((l) => (l.changes as any)?.operation === 'email-change-cancel' && (l.changes as any)?.bySelf === true)).toBe(true);
  });

  it('CP-4435 — confirmar el correo nuevo deja sin servir los enlaces de restablecimiento pendientes', async () => {
    const a = await admin('reset');
    const m = await member(a.accessToken, 'viejo@reset.test');
    const reset = await http().post(`/api/users/${m.id}/password-reset-link`).set(auth(a.accessToken)).expect(201);
    const req = await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'nuevo@reset.test' }).expect(202);
    expect(req.body.emailQueued).toBe(true);
    const queued = (await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { templateKey: 'email_change_confirm' } })).vars as any;
    await http().post('/api/access/complete').send({ token: tokenOf(queued.link) }).expect(200);
    const used = await http().post('/api/auth/password-reset/confirm').send({ token: reset.body.token, newPassword: 'Otra123456!' }).expect(400);
    expect(used.body.error).toBe('PASSWORD_RESET_USED');
    await login('nuevo@reset.test').expect(200);
  });

  it('CP-4437 — cambiarle el correo a otro Admin pide la contraseña actual de quien lo hace; a quien no es Admin, no', async () => {
    const a = await admin('reauth');
    const other = await member(a.accessToken, 'otro-admin@reauth.test', [UserRole.Admin]);
    const plain = await member(a.accessToken, 'ventas@reauth.test');
    const url = `/api/users/${other.id}/email-change`;
    expect((await http().post(url).set(auth(a.accessToken)).send({ newEmail: 'x@reauth.test' }).expect(403)).body.error).toBe('ADMIN_PASSWORD_REQUIRED');
    expect((await http().post(url).set(auth(a.accessToken)).send({ newEmail: 'x@reauth.test', currentPassword: 'mala' }).expect(403)).body.error).toBe('ADMIN_PASSWORD_REQUIRED');
    expect(await prisma.baseClient.accessLink.count({ where: { userId: other.id, purpose: 'StaffEmailChange' } })).toBe(0);
    // Sin proveedor de correo, el enlace de reserva tampoco sale sin la contraseña.
    mailConfigured = false;
    expect((await http().post(url).set(auth(a.accessToken)).send({ newEmail: 'x@reauth.test' }).expect(403)).body.link).toBeUndefined();
    const ok = await http().post(url).set(auth(a.accessToken)).send({ newEmail: 'x@reauth.test', currentPassword: PASSWORD }).expect(202);
    expect(ok.body.link).toEqual(expect.any(String));
    mailConfigured = true;
    await http().post(`/api/users/${plain.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'y@reauth.test' }).expect(202);
  });

  it('CP-4439 — los pedidos con cookie que cambian cuentas rechazan un formulario de otro sitio', async () => {
    const a = await admin('csrf');
    const m = await member(a.accessToken, 'yo@csrf.test');
    const cookie = `access_token=${a.accessToken}`;
    const form = (path: string, body: string) =>
      http().post(path).set(auth(a.accessToken)).set('Cookie', cookie).set('Content-Type', 'application/x-www-form-urlencoded').send(body);
    expect((await form(`/api/users/${m.id}/email-change`, 'newEmail=atacante@csrf.test')).status).toBe(415);
    expect((await form(`/api/users/${m.id}/email-change/revoke`, '')).status).toBe(415);
    expect((await form(`/api/users/${m.id}/sessions/revoke`, '')).status).toBe(415);
    expect((await form('/api/users/me/email-change', 'newEmail=a@csrf.test&currentPassword=x')).status).toBe(415);
    expect((await form('/api/users/me/email-change/revoke', '')).status).toBe(415);
    expect((await form('/api/auth/sessions/revoke-others', '')).status).toBe(415);
    const cross = await http()
      .patch(`/api/users/${m.id}/profile`)
      .set(auth(a.accessToken))
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ firstName: 'X', lastName: 'Y' });
    expect(cross.status).toBe(403);
    expect(cross.body.error).toBe('CROSS_SITE_REQUEST');
    expect(await prisma.baseClient.accessLink.count({ where: { purpose: 'StaffEmailChange' } })).toBe(0);
  });

  it('CP-4443 — quien pide cambiar su propio correo tiene un tope de 3 por día, antes del tope de la inmobiliaria', async () => {
    const a = await admin('tope');
    const m = await member(a.accessToken, 'yo@tope.test');
    for (const n of [1, 2, 3]) await openAttack(m, `nuevo${n}@tope.test`);
    const sendsBefore = await prisma.baseClient.accessLinkSend.count();
    const res = await http().post('/api/users/me/email-change').set(auth(m.accessToken)).send({ newEmail: 'nuevo4@tope.test', currentPassword: PASSWORD }).expect(429);
    expect(res.body.error).toBe('EMAIL_CHANGE_USER_LIMIT');
    expect(await prisma.baseClient.accessLinkSend.count()).toBe(sendsBefore);
    // El Admin sigue pudiendo pedirlo para esa persona: el tope es del autoservicio.
    await http().post(`/api/users/${m.id}/email-change`).set(auth(a.accessToken)).send({ newEmail: 'otro@tope.test' }).expect(202);
  });
});
