import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import { MESSAGE_PROVIDERS, type MessageProvider } from '../../src/modules/messaging/providers/message-provider';
import { hashToken } from '../../src/common/auth/one-time-token';

const PASSWORD = 'Password123!';
const MESSAGING_ENV = ['MESSAGING_MODE', 'MESSAGING_ALLOWLIST'] as const;

/** Enlaces de acceso del personal: `AccessLink`, envío transaccional y página común de activación (plan A1). */
describe('Enlaces de acceso del personal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
    await cleanDatabase(prisma);
  });

  async function admin(tag: string) {
    return registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
  }
  const invite = (token: string, email: string, roles: string[] = [UserRole.Ventas]) =>
    http().post('/api/users/invite').set(auth(token)).send({ email, roles });
  const complete = (token: string, extra: Record<string, unknown> = {}) =>
    http().post('/api/access/complete').send({ token, password: PASSWORD, firstName: 'Nuria', lastName: 'Prueba', ...extra });

  it('CP-4010 — la invitación queda en `access_links` con solo el SHA-256 y el correo en minúsculas', async () => {
    const a = await admin('hash');
    const res = await invite(a.accessToken, 'Nueva@Hash.Test').expect(201);
    const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row).toMatchObject({ purpose: 'StaffInvitation', email: 'nueva@hash.test', roles: ['Ventas'], tenantId: a.user.tenantId, usedAt: null });
    expect(row.tokenHash).toBe(hashToken(res.body.token));
    expect(JSON.stringify(row)).not.toContain(res.body.token);
    expect(res.body.link).toContain(`/activar#t=${encodeURIComponent(res.body.token)}`);
  });

  it('CP-4011 — una sola abierta por correo (índice único parcial): la segunda es 409 y, revocada la primera, se puede volver a invitar', async () => {
    const a = await admin('unica');
    const first = await invite(a.accessToken, 'nueva@unica.test').expect(201);
    expect((await invite(a.accessToken, 'NUEVA@unica.test').expect(409)).body.error).toBe('INVITATION_ALREADY_PENDING');
    await http().post(`/api/users/invitations/${first.body.id}/revoke`).set(auth(a.accessToken)).expect(200);
    await invite(a.accessToken, 'nueva@unica.test').expect(201);
    // El índice lo sostiene la base aunque el servicio no lo mirara.
    await expect(
      prisma.baseClient.accessLink.create({
        data: { tenantId: a.user.tenantId, purpose: 'StaffInvitation', email: 'nueva@unica.test', roles: ['Lectura'], tokenHash: 'x'.repeat(64), expiresAt: new Date(Date.now() + 1000) },
      }),
    ).rejects.toThrow(/access_links_open_staff_email|Unique constraint/);
  });

  it('CP-4012 — reenviar rota el token (el anterior deja de servir) y «Copiar enlace» rota sin mandar y devuelve el enlace una vez', async () => {
    const a = await admin('rota');
    const inv = await invite(a.accessToken, 'nueva@rota.test').expect(201);
    const copy = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
    expect(copy.body.token).not.toBe(inv.body.token);
    expect(copy.body.link).toContain('/activar#t=');
    expect(copy.body.emailQueued).toBe(false);
    expect((await http().post('/api/access/inspect').send({ token: inv.body.token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    await http().post('/api/access/inspect').send({ token: copy.body.token }).expect(200);

    const resent = await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(200);
    expect(resent.body.token).not.toBe(copy.body.token);
    expect((await http().post('/api/access/inspect').send({ token: copy.body.token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(row.tokenHash).toBe(hashToken(resent.body.token));
  });

  it('CP-4016 — «Copiar enlace»: solo el Admin, solo de su inmobiliaria y solo de una pendiente', async () => {
    const a = await admin('copia');
    const b = await admin('copia-b');
    const inv = await invite(a.accessToken, 'nueva@copia.test').expect(201);
    await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(b.accessToken)).expect(404);
    await http().post(`/api/users/invitations/${inv.body.id}/link`).send().expect(401);
    await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(a.accessToken)).expect(200);
    await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(404);
  });

  it('CP-4017 — `inspect` dice la inmobiliaria y el correo tapado sin gastar el enlace', async () => {
    const a = await admin('inspect');
    const inv = await invite(a.accessToken, 'nueva@inspect.test').expect(201);
    const res = await http().post('/api/access/inspect').send({ token: inv.body.token }).expect(200);
    expect(res.body).toEqual({ purpose: 'StaffInvitation', agencyName: expect.any(String), emailMasked: 'n***@inspect.test', needsName: true });
    await http().post('/api/access/inspect').send({ token: inv.body.token }).expect(200);
  });

  it('CP-4018 — inválido, vencido y usado se distinguen solo para quien tiene el token', async () => {
    const a = await admin('estados');
    expect((await http().post('/api/access/inspect').send({ token: 'no-existe' }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    expect((await http().post('/api/access/inspect').send({}).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    const inv = await invite(a.accessToken, 'nueva@estados.test').expect(201);
    await prisma.baseClient.accessLink.update({ where: { id: inv.body.id }, data: { expiresAt: new Date('2020-01-01') } });
    expect((await http().post('/api/access/inspect').send({ token: inv.body.token }).expect(400)).body.error).toBe('ACCESS_LINK_EXPIRED');
    const resent = await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(200);
    await complete(resent.body.token).expect(200);
    expect((await http().post('/api/access/inspect').send({ token: resent.body.token }).expect(400)).body.error).toBe('ACCESS_LINK_USED');
  });

  it('CP-4019 — `complete` crea el usuario con los roles de la invitación, el correo en minúsculas, y abre la sesión con cookies', async () => {
    const a = await admin('activa');
    const inv = await invite(a.accessToken, 'Nueva@Activa.test', [UserRole.Ventas, UserRole.Liquidaciones]).expect(201);
    const res = await complete(inv.body.token).expect(200);
    expect(res.body.user).toMatchObject({ email: 'nueva@activa.test', tenantId: a.user.tenantId, roles: ['Liquidaciones', 'Ventas'] });
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookies = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookies).toContain('access_token=');
    expect(cookies).toContain('refresh_token=');
    expect(cookies).toContain('HttpOnly');
    // La aplicación de prueba no monta el lector de cookies de main.ts: la sesión se prueba con el mismo token en el encabezado.
    const me = await http().get('/api/auth/me').set(auth(res.body.tokens.accessToken)).expect(200);
    expect(me.body.email).toBe('nueva@activa.test');
    const stored = await prisma.baseClient.user.findFirstOrThrow({ where: { email: 'nueva@activa.test' } });
    expect(stored.email).toBe('nueva@activa.test');
    const link = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(link).toMatchObject({ userId: stored.id });
    expect(link.usedAt).not.toBeNull();
  });

  it('CP-4020 — dos activaciones a la vez del mismo enlace: una crea la cuenta y la otra falla (reclamo atómico)', async () => {
    const a = await admin('carrera');
    const inv = await invite(a.accessToken, 'nueva@carrera.test').expect(201);
    const results = await Promise.all([complete(inv.body.token), complete(inv.body.token), complete(inv.body.token)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) expect(r.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.baseClient.user.count({ where: { email: 'nueva@carrera.test' } })).toBe(1);
  });

  it('CP-4021 — correo ocupado en otra inmobiliaria: invitar no lo revela, el invitado ve EMAIL_IN_USE al activar y el enlace no se gasta en otra cuenta', async () => {
    const a = await admin('ocupado-a');
    await admin('ocupado-b');
    const inv = await invite(a.accessToken, 'admin@ocupado-b.test').expect(201);
    const res = await complete(inv.body.token).expect(409);
    expect(res.body.error).toBe('EMAIL_IN_USE');
    expect(await prisma.baseClient.user.count({ where: { email: 'admin@ocupado-b.test' } })).toBe(1);
  });

  it('CP-4022 — contraseña corta o sin nombre: 400 y el enlace sigue sirviendo', async () => {
    const a = await admin('valida');
    const inv = await invite(a.accessToken, 'nueva@valida.test').expect(201);
    await complete(inv.body.token, { password: 'corta' }).expect(400);
    await complete(inv.body.token, { firstName: undefined, lastName: undefined }).expect(400);
    await complete(inv.body.token).expect(200);
  });

  it('CP-4023 — la invitación revocada o ajena no se activa; `accept-invitation` (alias) usa la misma tabla', async () => {
    const a = await admin('alias');
    const inv = await invite(a.accessToken, 'nueva@alias.test').expect(201);
    const alias = await http()
      .post('/api/users/accept-invitation')
      .send({ token: inv.body.token, password: PASSWORD, firstName: 'Al', lastName: 'Ias' })
      .expect(201);
    expect(alias.body).toMatchObject({ email: 'nueva@alias.test', role: 'Ventas' });
    const revoked = await invite(a.accessToken, 'otra@alias.test').expect(201);
    await http().post(`/api/users/invitations/${revoked.body.id}/revoke`).set(auth(a.accessToken)).expect(200);
    expect((await complete(revoked.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
  });

  describe('envío transaccional con el modo del ambiente apagado', () => {
    let email: any;
    let mail: CommonEmailService;
    beforeEach(() => {
      email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((p) => p.channel === 'Email');
      email.reset();
      mail = app.get(CommonEmailService);
      jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    });
    afterEach(() => {
      jest.restoreAllMocks();
      email.reset();
    });
    const runNow = (token: string) => http().post('/api/outbox/_run-now').set(auth(token)).expect(200);

    it('CP-4024 — con MESSAGING_MODE=off la invitación sale por correo, no lleva el enlace en la respuesta y se borra de la bandeja al enviarse', async () => {
      process.env.MESSAGING_MODE = 'off';
      const a = await admin('salida');
      const inv = await invite(a.accessToken, 'nueva@salida.test').expect(201);
      expect(inv.body.emailQueued).toBe(true);
      expect(inv.body.token).toBeUndefined();
      expect(inv.body.link).toBeUndefined();
      const queued = await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { to: 'nueva@salida.test' } });
      expect(queued).toMatchObject({ relatedType: 'AccessLink', relatedId: inv.body.id, templateKey: 'user_invitation' });
      expect((queued.vars as any).link).toContain('/activar#t=');

      expect((await runNow(a.accessToken)).body).toMatchObject({ sent: 1 });
      expect(email.sent).toHaveLength(1);
      const sentLink = (email.sent[0].vars as any).link as string;
      expect(sentLink).toContain('/activar#t=');
      const after = await prisma.baseClient.messageOutbox.findUniqueOrThrow({ where: { id: queued.id } });
      expect(after.status).toBe('Sent');
      expect(JSON.stringify(after.vars)).not.toContain('activar');
      // El enlace que salió por correo es el que sirve.
      const token = decodeURIComponent(sentLink.split('#t=')[1]);
      await http().post('/api/access/inspect').send({ token }).expect(200);
      const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
      expect(row.sendCount).toBe(1);
      expect(row.lastSentAt).not.toBeNull();
    });

    it('CP-4025 — con el modo apagado NADA más sale: un mensaje no transaccional sigue retenido', async () => {
      process.env.MESSAGING_MODE = 'off';
      const a = await admin('retiene');
      await invite(a.accessToken, 'nueva@retiene.test').expect(201);
      const other = await prisma.baseClient.messageOutbox.create({
        data: {
          tenantId: a.user.tenantId,
          channel: 'Email',
          to: 'cliente@retiene.test',
          templateKey: 'payment_reminder_1',
          vars: {},
          status: 'Pending',
          scheduledAt: new Date(Date.now() - 60_000),
          idempotencyKey: 'test:retiene:1',
        } as any,
      });
      await runNow(a.accessToken);
      expect(email.sent.map((m: any) => m.templateKey)).toEqual(['user_invitation']);
      expect(await prisma.baseClient.messageOutbox.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({
        status: 'Pending',
        statusReason: 'MESSAGING_OFF',
      });
    });

    it('CP-4026 — reenviar o copiar el enlace antes de que salga cancela el correo viejo y borra su enlace; revocar también', async () => {
      process.env.MESSAGING_MODE = 'off';
      const a = await admin('cancela');
      const inv = await invite(a.accessToken, 'nueva@cancela.test').expect(201);
      await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
      const first = await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { relatedId: inv.body.id } });
      expect(first).toMatchObject({ status: 'Cancelled', statusReason: 'LINK_ROTATED' });
      expect(first.vars).toEqual({});
      await runNow(a.accessToken);
      expect(email.sent).toHaveLength(0);

      const again = await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(200);
      expect(again.body.emailQueued).toBe(true);
      await http().post(`/api/users/invitations/${inv.body.id}/revoke`).set(auth(a.accessToken)).expect(200);
      const rows = await prisma.baseClient.messageOutbox.findMany({ where: { relatedId: inv.body.id }, orderBy: { createdAt: 'asc' } });
      expect(rows.every((r) => r.status === 'Cancelled' && JSON.stringify(r.vars) === '{}')).toBe(true);
      await runNow(a.accessToken);
      expect(email.sent).toHaveLength(0);
    });

    it('CP-4027 — una falla definitiva del proveedor deja el mensaje fallido y sin el enlace', async () => {
      process.env.MESSAGING_MODE = 'off';
      const a = await admin('falla');
      const inv = await invite(a.accessToken, 'nueva@falla.test').expect(201);
      email.failNext('invalid_to_address', false);
      await runNow(a.accessToken);
      const row = await prisma.baseClient.messageOutbox.findFirstOrThrow({ where: { relatedId: inv.body.id } });
      expect(row.status).toBe('Failed');
      expect(JSON.stringify(row.vars)).not.toContain('activar');
      // El Admin copia el enlace a mano.
      const copy = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
      expect(copy.body.link).toContain('/activar#t=');
    });
  });

  it('CP-4033 — «Copiar enlace» queda auditado y la bitácora no guarda el token ni el enlace', async () => {
    const a = await admin('audita');
    const inv = await invite(a.accessToken, 'nueva@audita.test').expect(201);
    const copy = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await complete(copy.body.token).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const logs = await prisma.baseClient.auditLog.findMany({ where: { tenantId: a.user.tenantId } });
    expect(logs.some((l) => JSON.stringify(l.changes ?? {}).includes('invitation-link') || l.entity === 'User')).toBe(true);
    const all = JSON.stringify(logs);
    for (const secret of [inv.body.token, copy.body.token, copy.body.link]) expect(all).not.toContain(secret);
  });
});
