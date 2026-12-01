import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, listeningUrl } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import { MESSAGE_PROVIDERS, type MessageProvider } from '../../src/modules/messaging/providers/message-provider';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_SENDS_PER_LINK } from '../../src/common/access/access-links.service';
import { hashToken } from '../../src/common/auth/one-time-token';

const PASSWORD = 'Password123!';
const MESSAGING_ENV = ['MESSAGING_MODE', 'MESSAGING_ALLOWLIST', 'ACCESS_LINK_DAILY_SEND_LIMIT', 'ACCESS_LINK_GLOBAL_DAILY_CAP', 'ACCESS_LINK_NEW_AGENCY_DAILY_CAP'] as const;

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

  it('CP-4021 — correo ocupado en otra inmobiliaria: invitar no lo revela, el invitado ve EMAIL_IN_USE al activar, no se crea otra cuenta y el enlace no se usa para crearla', async () => {
    const a = await admin('ocupado-a');
    await admin('ocupado-b');
    const inv = await invite(a.accessToken, 'admin@ocupado-b.test').expect(201);
    const res = await complete(inv.body.token).expect(409);
    expect(res.body.error).toBe('EMAIL_IN_USE');
    expect(await prisma.baseClient.user.count({ where: { email: 'admin@ocupado-b.test' } })).toBe(1);
    // No se gastó para crear una cuenta (`usedAt` sigue en null): quedó revocado (CP-4128) y sin usuario asociado.
    const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(row.usedAt).toBeNull();
    expect(row.userId).toBeNull();
    expect(row.revokedAt).not.toBeNull();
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

  describe('topes de envío (R1)', () => {
    let email: any;
    beforeEach(() => {
      email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((p) => p.channel === 'Email');
      email.reset();
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      process.env.MESSAGING_MODE = 'off';
    });
    afterEach(() => jest.restoreAllMocks());
    const queued = (tenantId: string) =>
      prisma.baseClient.messageOutbox.count({ where: { tenantId, templateKey: 'user_invitation' } });

    it('CP-4125 — un mismo enlace se manda como mucho 5 veces: el reenvío siguiente es 429 ACCESS_LINK_SEND_LIMIT y no encola nada', async () => {
      const a = await admin('tope-enlace');
      const inv = await invite(a.accessToken, 'nueva@tope-enlace.test').expect(201);
      for (let i = 0; i < 4; i++) {
        await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(200);
      }
      expect(await queued(a.user.tenantId)).toBe(5);
      const blocked = await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(429);
      expect(blocked.body.error).toBe('ACCESS_LINK_SEND_LIMIT');
      await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(429);
      expect(await queued(a.user.tenantId)).toBe(5);
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } })).sendCount).toBe(5);
      // Copiar el enlace a mano sigue siendo posible: no manda correo.
      await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
    });

    it('CP-4126 — una inmobiliaria no manda más que su tope diario (configurable): 429 ACCESS_DAILY_SEND_LIMIT, sin afectar a otra', async () => {
      process.env.ACCESS_LINK_DAILY_SEND_LIMIT = '3';
      const a = await admin('tope-dia-a');
      const b = await admin('tope-dia-b');
      for (const n of [1, 2, 3]) await invite(a.accessToken, `nueva${n}@tope-dia.test`).expect(201);
      const blocked = await invite(a.accessToken, 'nueva4@tope-dia.test').expect(429);
      expect(blocked.body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
      expect(await prisma.baseClient.accessLink.count({ where: { tenantId: a.user.tenantId } })).toBe(3);
      expect(await queued(a.user.tenantId)).toBe(3);
      const first = await prisma.baseClient.accessLink.findFirstOrThrow({ where: { tenantId: a.user.tenantId } });
      await http().post(`/api/users/invitations/${first.id}/resend`).set(auth(a.accessToken)).expect(429);
      // Otra inmobiliaria sigue pudiendo, y pasadas las 24 horas la primera también.
      await invite(b.accessToken, 'nueva@tope-dia.test').expect(201);
      await prisma.baseClient.accessLinkSend.updateMany({
        where: { tenantId: a.user.tenantId },
        data: { createdAt: new Date(Date.now() - 25 * 3600_000) },
      });
      await invite(a.accessToken, 'nueva4@tope-dia.test').expect(201);
    });

    const oldAgency = (tenantId: string) =>
      prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { createdAt: new Date(Date.now() - 30 * 86400_000) } });

    it('CP-4141 — tope global: entre todas las inmobiliarias no pasan ACCESS_LINK_GLOBAL_DAILY_CAP en 24 horas (429 ACCESS_GLOBAL_SEND_LIMIT)', async () => {
      process.env.ACCESS_LINK_GLOBAL_DAILY_CAP = '3';
      const a = await admin('global-a');
      const b = await admin('global-b');
      await invite(a.accessToken, 'n1@global.test').expect(201);
      await invite(b.accessToken, 'n2@global.test').expect(201);
      await invite(a.accessToken, 'n3@global.test').expect(201);
      const blocked = await invite(b.accessToken, 'n4@global.test').expect(429);
      expect(blocked.body.error).toBe('ACCESS_GLOBAL_SEND_LIMIT');
      expect(await prisma.baseClient.accessLink.count({ where: { email: 'n4@global.test' } })).toBe(0);
      const first = await prisma.baseClient.accessLink.findFirstOrThrow({ where: { tenantId: a.user.tenantId } });
      await http().post(`/api/users/invitations/${first.id}/resend`).set(auth(a.accessToken)).expect(429);
      // «Copiar enlace» no manda correo: no cuenta.
      await http().post(`/api/users/invitations/${first.id}/link`).set(auth(a.accessToken)).expect(200);
      await prisma.baseClient.accessLinkSend.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
      await invite(b.accessToken, 'n4@global.test').expect(201);
    });

    it('CP-4142 — una inmobiliaria creada hace menos de 7 días manda 10 por día; una de más de 7, 50', async () => {
      const nueva = await admin('nueva-ag');
      for (let n = 1; n <= 10; n++) await invite(nueva.accessToken, `n${n}@nueva-ag.test`).expect(201);
      expect((await invite(nueva.accessToken, 'n11@nueva-ag.test').expect(429)).body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
      await oldAgency(nueva.user.tenantId);
      await invite(nueva.accessToken, 'n11@nueva-ag.test').expect(201);
    });

    it('CP-4143 — sin servicio de correo los envíos igual se cuentan y topan (ni se encola ni se pierde el conteo)', async () => {
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(false);
      process.env.ACCESS_LINK_DAILY_SEND_LIMIT = '2';
      const a = await admin('sin-correo');
      const first = await invite(a.accessToken, 'n1@sin-correo.test').expect(201);
      expect(first.body.token).toBeDefined();
      await invite(a.accessToken, 'n2@sin-correo.test').expect(201);
      expect((await invite(a.accessToken, 'n3@sin-correo.test').expect(429)).body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
      expect(await queued(a.user.tenantId)).toBe(0);
      expect(await prisma.baseClient.accessLinkSend.count({ where: { tenantId: a.user.tenantId } })).toBe(2);
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: first.body.id } })).sendCount).toBe(1);
    });

    it('CP-4144 — pedidos en paralelo con el tope en tope-1: pasa exactamente uno', async () => {
      process.env.ACCESS_LINK_GLOBAL_DAILY_CAP = '3';
      const a = await admin('paralelo');
      await oldAgency(a.user.tenantId);
      await invite(a.accessToken, 'n0@paralelo.test').expect(201);
      await invite(a.accessToken, 'n1@paralelo.test').expect(201);
      const base = await listeningUrl(app);
      const results = await Promise.all(
        [1, 2, 3, 4, 5, 6].map((n) =>
          request(base).post('/api/users/invite').set(auth(a.accessToken)).send({ email: `p${n}@paralelo.test`, roles: [UserRole.Ventas] }),
        ),
      );
      const codes = results.map((r) => r.status).sort();
      expect(codes).toEqual([201, 429, 429, 429, 429, 429]);
      expect(await prisma.baseClient.accessLinkSend.count()).toBe(3);
    });

    it('CP-4144 — el tope por enlace tampoco se supera con reenvíos en paralelo', async () => {
      const a = await admin('paralelo-enlace');
      await oldAgency(a.user.tenantId);
      const inv = await invite(a.accessToken, 'n@paralelo-enlace.test').expect(201);
      for (let i = 0; i < 2; i++) await http().post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken)).expect(200);
      const base = await listeningUrl(app);
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => request(base).post(`/api/users/invitations/${inv.body.id}/resend`).set(auth(a.accessToken))),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(2);
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } })).sendCount).toBe(MAX_SENDS_PER_LINK);
    });

    it('CP-4137 — un correo de invitación retenido de antes (relacionado con la invitación vieja) no sale aunque el enlace siga abierto', async () => {
      const a = await admin('retenido');
      const inv = await invite(a.accessToken, 'nueva@retenido.test').expect(201);
      const link = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
      await prisma.baseClient.messageOutbox.deleteMany({ where: { relatedId: inv.body.id } });
      const old = await prisma.baseClient.messageOutbox.create({
        data: {
          tenantId: a.user.tenantId,
          channel: 'Email',
          to: 'nueva@retenido.test',
          templateKey: 'user_invitation',
          vars: { link: 'https://x.invalid/activar#t=viejo' },
          status: 'Pending',
          statusReason: 'MESSAGING_OFF',
          scheduledAt: new Date(Date.now() - 60_000),
          relatedType: 'UserInvitation',
          relatedId: inv.body.id,
          idempotencyKey: `UserInvitation:${inv.body.id}:${link.tokenHash.slice(0, 16)}`,
        } as any,
      });
      await http().post('/api/outbox/_run-now').set(auth(a.accessToken)).expect(200);
      expect(email.sent).toHaveLength(0);
      const after = await prisma.baseClient.messageOutbox.findUniqueOrThrow({ where: { id: old.id } });
      expect(after.status).toBe('Cancelled');
      expect(JSON.stringify(after.vars)).not.toContain('activar');
    });

    it('CP-4136 — la migración cancela la cola vieja de invitaciones (Pendiente o Bloqueada) y no toca lo demás ni lo enviado', async () => {
      const a = await admin('migra');
      const sql = readFileSync(join(__dirname, '../../prisma/migrations/20261201193822_enlaces_de_acceso/migration.sql'), 'utf8');
      const statement = /UPDATE "message_outbox"[\s\S]*?;/.exec(sql)![0];
      const base = { tenantId: a.user.tenantId, channel: 'Email', to: 'x@migra.test', scheduledAt: new Date(), relatedType: 'UserInvitation', relatedId: 'inv-vieja' } as const;
      const mk = (key: string, extra: Record<string, unknown>) =>
        prisma.baseClient.messageOutbox.create({
          data: { ...base, templateKey: 'user_invitation', vars: { link: 'https://x.invalid/activar#t=secreto' }, idempotencyKey: `UserInvitation:${key}`, ...extra } as any,
        });
      const pending = await mk('p', { status: 'Pending', statusReason: 'MESSAGING_OFF' });
      const blocked = await mk('b', { status: 'Blocked', statusReason: 'NOT_IN_ALLOWLIST' });
      const sent = await mk('s', { status: 'Sent' });
      const other = await mk('o', { status: 'Pending', templateKey: 'payment_reminder_1', relatedType: 'Invoice' });
      await prisma.baseClient.$executeRawUnsafe(statement);
      const get = (id: string) => prisma.baseClient.messageOutbox.findUniqueOrThrow({ where: { id } });
      for (const row of [await get(pending.id), await get(blocked.id)]) {
        expect(row).toMatchObject({ status: 'Cancelled', statusReason: 'NOT_SENT_AT_DEPLOY', nextAttemptAt: null, vars: {} });
      }
      expect((await get(sent.id)).status).toBe('Sent');
      expect((await get(other.id))).toMatchObject({ status: 'Pending', statusReason: null });
      // Y lo que sale después del despliegue sí usa el envío transaccional (CP-4024).
      const inv = await invite(a.accessToken, 'nueva@migra.test').expect(201);
      expect(inv.body.emailQueued).toBe(true);
      await http().post('/api/outbox/_run-now').set(auth(a.accessToken)).expect(200);
      expect(email.sent.map((m: any) => m.to)).toEqual(['nueva@migra.test']);
    });
  });

  it('CP-4128 — al responder EMAIL_IN_USE el enlace queda revocado: no se puede probar el mismo token otra vez ni hay otra respuesta distinta', async () => {
    const a = await admin('revoca-a');
    await admin('revoca-b');
    const inv = await invite(a.accessToken, 'admin@revoca-b.test').expect(201);
    expect((await complete(inv.body.token).expect(409)).body.error).toBe('EMAIL_IN_USE');
    expect((await complete(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    expect((await http().post('/api/access/inspect').send({ token: inv.body.token }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    const team = await http().get('/api/users').set(auth(a.accessToken)).expect(200);
    expect(team.body.some((m: any) => m.email === 'admin@revoca-b.test')).toBe(false);
    // Cada prueba cuesta una invitación nueva.
    await invite(a.accessToken, 'admin@revoca-b.test').expect(201);
  });

  it('CP-4129 — activar una invitación de otra inmobiliaria no vence la mía ni cambia `invitationExpiresAt`; el correo ocupado se ve recién al activar (409)', async () => {
    const a = await admin('vence-a');
    const b = await admin('vence-b');
    const mine = await invite(a.accessToken, 'compartido@vence.test').expect(201);
    const theirs = await invite(b.accessToken, 'compartido@vence.test').expect(201);
    const before = (await http().get('/api/users').set(auth(a.accessToken)).expect(200)).body.find((m: any) => m.email === 'compartido@vence.test');
    await complete(theirs.body.token).expect(200);
    const after = (await http().get('/api/users').set(auth(a.accessToken)).expect(200)).body.find((m: any) => m.email === 'compartido@vence.test');
    expect(after.invitationExpiresAt).toBe(before.invitationExpiresAt);
    expect(after.invitationExpired).toBe(false);
    expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: mine.body.id } })).expiresAt.toISOString()).toBe(before.invitationExpiresAt);
    expect((await complete(mine.body.token).expect(409)).body.error).toBe('EMAIL_IN_USE');
    expect(await prisma.baseClient.user.count({ where: { email: 'compartido@vence.test' } })).toBe(1);
  });

  describe('invitaciones de quien deja de ser Admin (R4)', () => {
    async function secondAdmin(a: Awaited<ReturnType<typeof admin>>, tag: string) {
      const inv = await invite(a.accessToken, `adm@${tag}.test`, [UserRole.Admin]).expect(201);
      const done = await complete(inv.body.token).expect(200);
      return { id: done.body.user.id as string, accessToken: done.body.tokens.accessToken as string };
    }

    it('CP-4131 — dar de baja a un Admin revoca las invitaciones abiertas que creó (y no las de otros)', async () => {
      const a = await admin('baja');
      const second = await secondAdmin(a, 'baja');
      const hers = await invite(second.accessToken, 'nueva@baja.test').expect(201);
      const mine = await invite(a.accessToken, 'mia@baja.test').expect(201);
      await http().post(`/api/users/${second.id}/deactivate`).set(auth(a.accessToken)).expect(201);
      const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: hers.body.id } });
      expect(row.revokedAt).not.toBeNull();
      expect(row.revokedById).toBe(a.user.id);
      expect((await complete(hers.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: mine.body.id } })).revokedAt).toBeNull();
    });

    it('CP-4132 — quitarle el rol Admin también revoca las que creó; si sigue siendo Admin, no', async () => {
      const a = await admin('quita');
      const second = await secondAdmin(a, 'quita');
      const hers = await invite(second.accessToken, 'nueva@quita.test').expect(201);
      await http().patch(`/api/users/${second.id}/roles`).set(auth(a.accessToken)).send({ roles: [UserRole.Admin, UserRole.Ventas] }).expect(200);
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: hers.body.id } })).revokedAt).toBeNull();
      await http().patch(`/api/users/${second.id}/roles`).set(auth(a.accessToken)).send({ roles: [UserRole.Ventas] }).expect(200);
      expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: hers.body.id } })).revokedAt).not.toBeNull();
      expect((await complete(hers.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    });
  });

  it('CP-4134 — `complete` rechaza un formulario de otro sitio: no crea la cuenta ni gasta el enlace', async () => {
    const a = await admin('csrf');
    const inv = await invite(a.accessToken, 'nueva@csrf.test').expect(201);
    const form = await http()
      .post('/api/access/complete')
      .type('form')
      .send({ token: inv.body.token, password: PASSWORD, firstName: 'Nuria', lastName: 'Prueba' })
      .expect(415);
    expect(form.body.error).toBe('JSON_REQUIRED');
    expect((await complete(inv.body.token).set('Sec-Fetch-Site', 'cross-site').expect(403)).body.error).toBe('CROSS_SITE_REQUEST');
    expect((await complete(inv.body.token).set('Origin', 'https://malo.example').expect(403)).body.error).toBe('CROSS_SITE_REQUEST');
    expect(await prisma.baseClient.user.count({ where: { email: 'nueva@csrf.test' } })).toBe(0);
    expect((await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: inv.body.id } })).usedAt).toBeNull();
    await complete(inv.body.token).set('Origin', 'http://localhost:3000').set('Sec-Fetch-Site', 'same-site').expect(200);
  });

  it('CP-4135 — un registro y una activación del mismo correo a la vez dejan una sola cuenta (el registro toma el mismo cerrojo)', async () => {
    const a = await admin('carrera-registro');
    for (let i = 0; i < 3; i++) {
      const address = `igual${i}@carrera-registro.test`;
      const inv = await invite(a.accessToken, address).expect(201);
      const [activated, registered] = await Promise.all([
        complete(inv.body.token),
        http().post('/api/auth/register').send({ email: address, password: PASSWORD, firstName: 'Re', lastName: 'Gistro' }),
      ]);
      expect([activated.status, registered.status].filter((st) => st < 300)).toHaveLength(1);
      expect(await prisma.baseClient.user.count({ where: { email: address } })).toBe(1);
    }
  });

  it('CP-4033 — «Copiar enlace» queda auditado y la bitácora no guarda el token ni el enlace', async () => {
    const a = await admin('audita');
    const inv = await invite(a.accessToken, 'nueva@audita.test').expect(201);
    const copy = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.accessToken)).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await complete(copy.body.token).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const logs = await prisma.baseClient.auditLog.findMany({ where: { tenantId: a.user.tenantId } });
    const copyRows = logs.filter((l) => JSON.stringify(l.changes ?? {}).includes('invitation-link') || JSON.stringify(l.metadata ?? {}).includes('invitation-link'));
    expect(copyRows.length).toBeGreaterThanOrEqual(1);
    expect(copyRows.some((l) => l.entityId === inv.body.id || JSON.stringify(l).includes(inv.body.id))).toBe(true);
    const all = JSON.stringify(logs);
    for (const secret of [inv.body.token, copy.body.token, copy.body.link]) expect(all).not.toContain(secret);
  });
});
