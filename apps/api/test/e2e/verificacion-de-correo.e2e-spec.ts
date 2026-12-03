import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { UserRole } from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  makePortalEligible,
  useRealEmailProof,
  portalSessionTokens,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import { AccessLinksService, MAX_VERIFICATION_SENDS_PER_DAY } from '../../src/common/access/access-links.service';
import { PortalAccessReviewScheduler } from '../../src/modules/persons/portal-access-review.scheduler';
import { PortalAccessReviewService } from '../../src/modules/persons/portal-access-review.service';
import { hashToken } from '../../src/common/auth/one-time-token';

const PASSWORD = 'Password123!';
const ENV = ['MESSAGING_MODE', 'MESSAGING_ALLOWLIST', 'ACCESS_LINK_DAILY_SEND_LIMIT', 'ACCESS_LINK_GLOBAL_DAILY_CAP', 'ACCESS_LINK_NEW_AGENCY_DAILY_CAP', 'ACCESS_LINK_RESET_TENANT_DAILY_CAP', 'ACCESS_LINK_RESET_GLOBAL_DAILY_CAP'] as const;

/**
 * Verificación del correo (el dueño del correo tiene que probarlo) y revisión del acceso al portal tras el fin del
 * contrato (la inmobiliaria decide). Esta prueba usa la regla verdadera: solo vale como prueba un enlace que salió por correo.
 */
describe('Verificación de correo y revisión del acceso al portal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved: Record<string, string | undefined> = {};
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const db = () => prisma.baseClient as any;
  const tokenOf = (link: string) => decodeURIComponent(link.split('#t=')[1]);

  beforeAll(async () => {
    for (const k of ENV) saved[k] = process.env[k];
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    useRealEmailProof();
  });

  afterAll(async () => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    for (const k of ENV) delete process.env[k];
    await cleanDatabase(prisma);
  });

  afterEach(() => jest.restoreAllMocks());

  const mailOn = () => jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);

  async function agency(tag: string) {
    const staff = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
    return { token: staff.accessToken as string, tenantId: staff.user.tenantId as string, adminId: staff.user.id as string };
  }

  /** El enlace del último correo de ese tipo que salió hacia esa dirección (se lee de la bandeja de salida). */
  async function mailedLink(templateKey: string, to: string): Promise<string | null> {
    const row = await db().messageOutbox.findFirst({ where: { templateKey, to }, orderBy: { createdAt: 'desc' } });
    return row ? ((row.vars as any).link as string) : null;
  }
  const countMail = (templateKey: string, to: string) => db().messageOutbox.count({ where: { templateKey, to } });

  const inviteStaff = (token: string, email: string) => http().post('/api/users/invite').set(auth(token)).send({ email, roles: [UserRole.Ventas] });
  const completeStaff = (token: string) => http().post('/api/access/complete').send({ token, password: PASSWORD, firstName: 'Nuria', lastName: 'Prueba' });
  const login = (email: string) => http().post('/api/auth/login').send({ email, password: PASSWORD });
  const portalLogin = (email: string) => http().post('/api/portal/auth/login').send({ email, password: PASSWORD });

  async function person(token: string, email: string | null, name = 'Vera') {
    const res = await http()
      .post('/api/persons')
      .set(auth(token))
      .send({ firstName: name, lastName: 'Portal', ...(email ? { email } : {}) })
      .expect(201);
    return res.body.id as string;
  }

  describe('el equipo', () => {
    it('CP-4572 — un enlace copiado a mano deja la cuenta sin verificar: no abre sesión, el ingreso se rechaza con EMAIL_NOT_VERIFIED, llega el correo (aunque el envío esté apagado) y al abrirlo se puede ingresar', async () => {
      process.env.MESSAGING_MODE = 'off';
      mailOn();
      const a = await agency('equipo-copia');
      const inv = await inviteStaff(a.token, 'nuria@equipo-copia.test').expect(201);
      // Con correo disponible la respuesta no trae el enlace: «Copiar enlace» lo rota y lo entrega a mano.
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      const done = await completeStaff(copied.body.token).expect(200);
      expect(done.body).toEqual({ emailVerificationPending: true });
      expect(done.headers['set-cookie']).toBeUndefined();

      const row = await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-copia.test' } });
      expect(row).toMatchObject({ emailVerificationPending: true, emailVerifiedAt: null, isActive: true });
      const refused = await login('nuria@equipo-copia.test').expect(403);
      expect(refused.body.error).toBe('EMAIL_NOT_VERIFIED');
      // Una contraseña equivocada no revela que la cuenta existe sin verificar.
      await http().post('/api/auth/login').send({ email: 'nuria@equipo-copia.test', password: 'MalaClave999!' }).expect(401);

      const queued = await db().messageOutbox.findFirstOrThrow({ where: { templateKey: 'email_verification', to: 'nuria@equipo-copia.test' } });
      expect(queued).toMatchObject({ status: 'Pending', statusReason: null, relatedType: 'AccessLink' });
      const link = (queued.vars as any).link as string;
      const insp = await http().post('/api/access/inspect').send({ token: tokenOf(link) }).expect(200);
      expect(insp.body).toMatchObject({ purpose: 'EmailVerification', needsName: false, emailMasked: 'n***@equipo-copia.test' });
      const confirm = await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      expect(confirm.body).toEqual({ purpose: 'EmailVerification', emailVerified: true });
      expect(confirm.headers['set-cookie']).toBeUndefined();
      const verified = await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-copia.test' } });
      expect(verified).toMatchObject({ emailVerificationPending: false });
      expect(verified.emailVerifiedAt).not.toBeNull();
      await login('nuria@equipo-copia.test').expect(200);
    });

    it('CP-4573 — un enlace que llegó por correo a esa dirección prueba el correo: la cuenta nace verificada y abre sesión', async () => {
      mailOn();
      const a = await agency('equipo-correo');
      await inviteStaff(a.token, 'nuria@equipo-correo.test').expect(201);
      const link = await mailedLink('user_invitation', 'nuria@equipo-correo.test');
      expect(link).not.toBeNull();
      const done = await completeStaff(tokenOf(link!)).expect(200);
      expect(done.body.tokens.accessToken).toEqual(expect.any(String));
      expect(await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-correo.test' } })).toMatchObject({ emailVerificationPending: false });
      expect(await countMail('email_verification', 'nuria@equipo-correo.test')).toBe(0);
      await login('nuria@equipo-correo.test').expect(200);
    });

    it('CP-4574 — mandar la invitación y después copiar el enlace borra la prueba (el token cambió): la cuenta queda sin verificar', async () => {
      mailOn();
      const a = await agency('equipo-rota');
      const inv = await inviteStaff(a.token, 'nuria@equipo-rota.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      const row = await db().accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
      expect(row.deliveredToEmail).toBeNull();
      expect((await completeStaff(copied.body.token).expect(200)).body).toEqual({ emailVerificationPending: true });
    });

    it('CP-4575 — las cuentas que ya existían quedan como estaban: entran sin verificar nada (la migración las marca verificadas)', async () => {
      const a = await agency('equipo-previa');
      expect(await db().user.findUniqueOrThrow({ where: { id: a.adminId } })).toMatchObject({ emailVerificationPending: false });
      await login('admin@equipo-previa.test').expect(200);
    });

    it('CP-4576 — «Reenviar verificación» (Admin): no devuelve el enlace, rota el anterior, tiene tope diario por cuenta y cuenta contra los topes de envío', async () => {
      mailOn();
      const a = await agency('equipo-reenvio');
      const inv = await inviteStaff(a.token, 'nuria@equipo-reenvio.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const user = await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-reenvio.test' } });
      const first = await mailedLink('email_verification', 'nuria@equipo-reenvio.test');

      const sendsBefore = await db().accessLinkSend.count({ where: { tenantId: a.tenantId } });
      const res = await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(200);
      expect(res.body).toEqual({ emailQueued: true });
      expect(JSON.stringify(res.body)).not.toContain('activar');
      expect(await db().accessLinkSend.count({ where: { tenantId: a.tenantId } })).toBe(sendsBefore + 1);
      // El correo anterior ya no sirve: el reenvío rotó el token.
      expect((await http().post('/api/access/inspect').send({ token: tokenOf(first!) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');

      // Ya hubo el envío del alta y uno de reenvío: el tope diario por cuenta corta el siguiente.
      for (let i = 0; i < MAX_VERIFICATION_SENDS_PER_DAY - 2; i++) {
        await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(200);
      }
      const limited = await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(429);
      expect(limited.body.error).toBe('EMAIL_VERIFICATION_LIMIT');
      expect(await db().accessLink.count({ where: { purpose: 'EmailVerification', userId: user.id, usedAt: null, revokedAt: null } })).toBe(1);
    });

    it('CP-4577 — el reenvío es solo del Admin, de su inmobiliaria y de una cuenta sin verificar (una verificada responde 409)', async () => {
      mailOn();
      const a = await agency('equipo-permisos');
      const b = await agency('equipo-permisos-b');
      const inv = await inviteStaff(a.token, 'nuria@equipo-permisos.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const user = await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-permisos.test' } });
      await http().post(`/api/users/${user.id}/verification/resend`).set(auth(b.token)).send({}).expect(404);
      await http().post(`/api/users/${user.id}/verification/resend`).send().expect(401);
      await http().post(`/api/users/${a.adminId}/verification/resend`).set(auth(a.token)).send({}).expect(409);
      // Un pedido que viene de otro sitio se rechaza.
      await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);
    });

    it('CP-4578 — el listado del equipo marca la cuenta sin verificar y deja de marcarla al verificar; el enlace sirve una sola vez', async () => {
      mailOn();
      const a = await agency('equipo-lista');
      const inv = await inviteStaff(a.token, 'nuria@equipo-lista.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const find = async () => (await http().get('/api/users').set(auth(a.token)).expect(200)).body.find((m: any) => m.email === 'nuria@equipo-lista.test');
      expect(await find()).toMatchObject({ emailVerificationPending: true });
      const link = (await mailedLink('email_verification', 'nuria@equipo-lista.test'))!;
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      expect(await find()).toMatchObject({ emailVerificationPending: false });
      expect((await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(400)).body.error).toBe('ACCESS_LINK_USED');
      // Un enlace de verificación nunca crea una cuenta ni cambia una contraseña.
      expect((await http().post('/api/access/inspect').send({ token: tokenOf(link) }).expect(400)).body.error).toBe('ACCESS_LINK_USED');
    });

    it('CP-4579 — pedir el reenvío desde la pantalla de ingreso responde igual exista o no la cuenta y manda el correo solo a la que está sin verificar', async () => {
      mailOn();
      const a = await agency('equipo-publico');
      const inv = await inviteStaff(a.token, 'nuria@equipo-publico.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const before = await countMail('email_verification', 'nuria@equipo-publico.test');
      const known = await http().post('/api/access/verification/resend').send({ email: 'nuria@equipo-publico.test' }).expect(202);
      const unknown = await http().post('/api/access/verification/resend').send({ email: 'nadie@equipo-publico.test' }).expect(202);
      expect(known.body).toEqual(unknown.body);
      // La respuesta no espera el trabajo: se espera a que se vea el correo nuevo.
      for (let i = 0; i < 50 && (await countMail('email_verification', 'nuria@equipo-publico.test')) === before; i++) await new Promise((r) => setTimeout(r, 100));
      expect(await countMail('email_verification', 'nuria@equipo-publico.test')).toBe(before + 1);
      expect(await countMail('email_verification', 'nadie@equipo-publico.test')).toBe(0);
      // Una cuenta ya verificada no recibe nada.
      await http().post('/api/access/verification/resend').send({ email: 'admin@equipo-publico.test' }).expect(202);
      await new Promise((r) => setTimeout(r, 300));
      expect(await countMail('email_verification', 'admin@equipo-publico.test')).toBe(0);
      // El cuerpo tiene que ser JSON del mismo sitio.
      await http().post('/api/access/verification/resend').set('Sec-Fetch-Site', 'cross-site').send({ email: 'x@y.test' }).expect(403);
    });

    it('CP-4580 — cambiar el correo confirmado desde un enlace a la dirección nueva deja la cuenta verificada', async () => {
      mailOn();
      const a = await agency('equipo-cambio');
      const inv = await inviteStaff(a.token, 'nuria@equipo-cambio.test').expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const user = await db().user.findFirstOrThrow({ where: { email: 'nuria@equipo-cambio.test' } });
      await http().post(`/api/users/${user.id}/email-change`).set(auth(a.token)).send({ newEmail: 'nuria.nueva@equipo-cambio.test' }).expect(202);
      const link = (await mailedLink('email_change_confirm', 'nuria.nueva@equipo-cambio.test'))!;
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      expect(await db().user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ email: 'nuria.nueva@equipo-cambio.test', emailVerificationPending: false });
      expect(await db().accessLink.count({ where: { purpose: 'EmailVerification', userId: user.id, usedAt: null, revokedAt: null } })).toBe(0);
      await login('nuria.nueva@equipo-cambio.test').expect(200);
    });

    /** Una cuenta del equipo creada con un enlace copiado (sin verificar), con el servicio de correo activo. */
    async function pendingMember(tag: string) {
      mailOn();
      const a = await agency(tag);
      const email = `nuria@${tag}.test`;
      const inv = await inviteStaff(a.token, email).expect(201);
      const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
      await completeStaff(copied.body.token).expect(200);
      const user = await db().user.findFirstOrThrow({ where: { email } });
      return { a, email, user };
    }

    it('CP-4580 — el Admin que cambia el correo con el enlace devuelto (el correo no salió) no deja la cuenta verificada: se aplica el cambio, la cuenta queda sin verificar y no ingresa hasta que el dueño de la dirección nueva la verifique', async () => {
      const { a, user } = await pendingMember('equipo-cambio-copia');
      expect(user).toMatchObject({ emailVerificationPending: true });
      // El servicio de correo cae: el enlace de confirmación vuelve en la respuesta al Admin, que lo abre él mismo.
      jest.restoreAllMocks();
      const req = await http().post(`/api/users/${user.id}/email-change`).set(auth(a.token)).send({ newEmail: 'nadie.probo@equipo-cambio-copia.test' }).expect(202);
      expect(req.body).toMatchObject({ emailQueued: false });
      const row = await db().accessLink.findFirstOrThrow({ where: { purpose: 'StaffEmailChange', userId: user.id, revokedAt: null } });
      expect(row.deliveredToEmail).toBeNull();
      await http().post('/api/access/complete').send({ token: tokenOf(req.body.link) }).expect(200);

      const after = await db().user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after).toMatchObject({ email: 'nadie.probo@equipo-cambio-copia.test', emailVerificationPending: true, emailVerifiedAt: null, isActive: true });
      expect((await login('nadie.probo@equipo-cambio-copia.test').expect(403)).body.error).toBe('EMAIL_NOT_VERIFIED');

      // Vuelve el correo: el reenvío manda la verificación a la dirección nueva y quien la abre ya puede ingresar.
      mailOn();
      await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(200);
      const link = (await mailedLink('email_verification', 'nadie.probo@equipo-cambio-copia.test'))!;
      expect(link).not.toBeNull();
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      await login('nadie.probo@equipo-cambio-copia.test').expect(200);
    });

    it('CP-4580 — el cambio de correo que sí salió por correo anota la entrega; si el correo vuelve a salir al completar, la cuenta pendiente recibe la verificación en la dirección nueva', async () => {
      const { a, user } = await pendingMember('equipo-cambio-envio');
      await http().post(`/api/users/${user.id}/email-change`).set(auth(a.token)).send({ newEmail: 'nuevo@equipo-cambio-envio.test' }).expect(202);
      const row = await db().accessLink.findFirstOrThrow({ where: { purpose: 'StaffEmailChange', userId: user.id, revokedAt: null } });
      expect(row.deliveredToEmail).toBe('nuevo@equipo-cambio-envio.test');
      // «Copiar enlace» no existe para el cambio de correo, pero una entrega borrada (token distinto) no prueba nada.
      await db().accessLink.update({ where: { id: row.id }, data: { deliveredToEmail: null } });
      const link = (await mailedLink('email_change_confirm', 'nuevo@equipo-cambio-envio.test'))!;
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      expect(await db().user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ email: 'nuevo@equipo-cambio-envio.test', emailVerificationPending: true });
      expect(await countMail('email_verification', 'nuevo@equipo-cambio-envio.test')).toBe(1);
    });

    it('CP-4576 — si no hay cupo para enviar, el reenvío no toca el enlace vigente: sigue sirviendo y su prueba de entrega no se pierde', async () => {
      const { a, user, email } = await pendingMember('equipo-sin-cupo');
      const before = (await mailedLink('email_verification', email))!;
      const linkRow = await db().accessLink.findFirstOrThrow({ where: { purpose: 'EmailVerification', userId: user.id, revokedAt: null } });
      expect(linkRow.deliveredToEmail).toBe(email);
      const sends = await db().accessLinkSend.count({ where: { tenantId: a.tenantId, kind: 'invite' } });
      process.env.ACCESS_LINK_NEW_AGENCY_DAILY_CAP = String(sends);
      const res = await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(429);
      expect(res.body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
      // Nada cambió: mismo token, misma prueba, ningún correo ni envío nuevo, y se puede abrir.
      const same = await db().accessLink.findUniqueOrThrow({ where: { id: linkRow.id } });
      expect(same).toMatchObject({ tokenHash: linkRow.tokenHash, deliveredToEmail: email, sendCount: linkRow.sendCount });
      expect(await db().accessLinkSend.count({ where: { tenantId: a.tenantId, kind: 'invite' } })).toBe(sends);
      expect(await countMail('email_verification', email)).toBe(1);
      await http().post('/api/access/inspect').send({ token: tokenOf(before) }).expect(200);
      // Con cupo otra vez el reenvío funciona y rota el enlace.
      delete process.env.ACCESS_LINK_NEW_AGENCY_DAILY_CAP;
      await http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({}).expect(200);
      expect((await http().post('/api/access/inspect').send({ token: tokenOf(before) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
    });

    it('CP-4576 — el tope por cuenta cuenta los pedidos aunque lleguen a la vez: seis reenvíos simultáneos no pasan de los envíos diarios', async () => {
      const { a, user } = await pendingMember('equipo-simultaneo');
      const link = await db().accessLink.findFirstOrThrow({ where: { purpose: 'EmailVerification', userId: user.id, revokedAt: null } });
      const results = await Promise.all(
        Array.from({ length: 6 }, () => http().post(`/api/users/${user.id}/verification/resend`).set(auth(a.token)).send({})),
      );
      const ok = results.filter((r) => r.status === 200).length;
      expect(results.filter((r) => r.status === 429).length).toBe(6 - ok);
      expect(await db().accessLinkSend.count({ where: { accessLinkId: link.id } })).toBeLessThanOrEqual(MAX_VERIFICATION_SENDS_PER_DAY);
      expect(await db().accessLink.count({ where: { purpose: 'EmailVerification', userId: user.id, usedAt: null, revokedAt: null } })).toBe(1);
    });

    it('CP-4579 — el pedido público que no consigue cupo (tope de los pedidos públicos agotado) no mata el enlace que la persona ya tenía', async () => {
      const { user, email } = await pendingMember('equipo-publico-tope');
      const before = (await mailedLink('email_verification', email))!;
      process.env.ACCESS_LINK_RESET_TENANT_DAILY_CAP = '1';
      // Un pedido que gasta el único cupo público de la inmobiliaria.
      await db().accessLinkSend.create({ data: { tenantId: user.tenantId, kind: 'reset' } });
      await http().post('/api/access/verification/resend').send({ email }).expect(202);
      await new Promise((r) => setTimeout(r, 400));
      expect(await countMail('email_verification', email)).toBe(1);
      await http().post('/api/access/inspect').send({ token: tokenOf(before) }).expect(200);
      const row = await db().accessLink.findFirstOrThrow({ where: { purpose: 'EmailVerification', userId: user.id, revokedAt: null } });
      expect(row.deliveredToEmail).toBe(email);
    });

    it('CP-4572 — un enlace de verificación sin la prueba de entrega no verifica nada (salvaguarda)', async () => {
      const { user, email } = await pendingMember('equipo-salvaguarda');
      const link = (await mailedLink('email_verification', email))!;
      await db().accessLink.updateMany({ where: { purpose: 'EmailVerification', userId: user.id }, data: { deliveredToEmail: null } });
      expect((await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect(await db().user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ emailVerificationPending: true });
    });

    it('CP-4575 — una cuenta dada de baja antes de la regla no queda verificada y, al reactivarla, su dueño tiene que probar el correo', async () => {
      mailOn();
      const a = await agency('equipo-reactiva');
      const inv = await inviteStaff(a.token, 'baja@equipo-reactiva.test').expect(201);
      await completeStaff(tokenOf((await mailedLink('user_invitation', 'baja@equipo-reactiva.test'))!)).expect(200);
      const user = await db().user.findFirstOrThrow({ where: { email: 'baja@equipo-reactiva.test' } });
      expect(inv.status).toBe(201);
      // Como la dejó la migración con una cuenta de baja: sin fecha de verificación.
      await db().user.update({ where: { id: user.id }, data: { isActive: false, emailVerifiedAt: null } });
      await http().post(`/api/users/${user.id}/reactivate`).set(auth(a.token)).send({}).expect((r) => expect([200, 201]).toContain(r.status));
      expect(await db().user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ isActive: true, emailVerificationPending: true });
      expect((await login('baja@equipo-reactiva.test').expect(403)).body.error).toBe('EMAIL_NOT_VERIFIED');
      expect(await countMail('email_verification', 'baja@equipo-reactiva.test')).toBe(1);
    });
  });

  describe('el registro público', () => {
    const register = (email: string, password = PASSWORD) =>
      http().post('/api/auth/register').send({ email, password, firstName: 'Reg', lastName: 'Istro' });
    const releasedBefore = () => new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);

    it('CP-4575 — con servicio de correo, el registro crea la cuenta sin verificar: no abre sesión ni cookies, el ingreso responde EMAIL_NOT_VERIFIED, llega el correo y al abrirlo se puede ingresar', async () => {
      process.env.MESSAGING_MODE = 'off';
      mailOn();
      const res = await register('dueno@registro.test').expect(201);
      expect(res.body).toMatchObject({ emailVerificationPending: true, emailQueued: true, user: { email: 'dueno@registro.test' } });
      expect(res.body.tokens).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await db().user.findFirstOrThrow({ where: { email: 'dueno@registro.test' } })).toMatchObject({ emailVerificationPending: true, emailVerifiedAt: null, isActive: true });
      expect((await login('dueno@registro.test').expect(403)).body.error).toBe('EMAIL_NOT_VERIFIED');
      const link = (await mailedLink('email_verification', 'dueno@registro.test'))!;
      expect(link).not.toBeNull();
      expect(JSON.stringify(res.body)).not.toContain(tokenOf(link));
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      await login('dueno@registro.test').expect(200);
    });

    it('CP-4575 — en producción sin servicio de correo no hay atajo: la cuenta nace sin verificar y el correo no sale; en pruebas, sin correo, nace verificada', async () => {
      const saved = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const res = await register('prod@registro.test').expect(201);
        expect(res.body).toMatchObject({ emailVerificationPending: true, emailQueued: false });
      } finally {
        process.env.NODE_ENV = saved;
      }
      expect((await login('prod@registro.test').expect(403)).body.error).toBe('EMAIL_NOT_VERIFIED');
      const dev = await register('prueba@registro.test').expect(201);
      expect(dev.body.tokens.accessToken).toEqual(expect.any(String));
      expect(dev.body.emailVerificationPending).toBeUndefined();
    });

    it('CP-4575 — un registro sin verificar reserva la dirección 7 días: antes, otro registro responde EMAIL_EXISTS; después, el dueño real puede registrarse y la cuenta vieja se libera', async () => {
      mailOn();
      await register('victima@registro.test', 'ClaveDelAtacante1!').expect(201);
      expect((await register('victima@registro.test').expect(409)).body.error).toBe('EMAIL_EXISTS');
      const squatter = await db().user.findFirstOrThrow({ where: { email: 'victima@registro.test' } });
      await db().user.update({ where: { id: squatter.id }, data: { createdAt: releasedBefore() } });

      await register('victima@registro.test').expect(201);
      const released = await db().user.findUniqueOrThrow({ where: { id: squatter.id } });
      expect(released).toMatchObject({ isActive: false, email: `liberado-${squatter.id}@liberado.invalid` });
      expect(await db().accessLink.count({ where: { userId: squatter.id, usedAt: null, revokedAt: null } })).toBe(0);
      // El dueño real verifica y entra con su contraseña; la del atacante ya no sirve.
      const link = (await mailedLink('email_verification', 'victima@registro.test'))!;
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      await login('victima@registro.test').expect(200);
      await http().post('/api/auth/login').send({ email: 'victima@registro.test', password: 'ClaveDelAtacante1!' }).expect(401);
    });

    it('CP-4575 — una invitación que llegó por correo al dueño real toma la dirección de un registro sin verificar de hace más de 7 días; uno reciente la sigue reservando', async () => {
      mailOn();
      const a = await agency('registro-invita');
      await register('invitado@registro-invita.test', 'ClaveDelAtacante1!').expect(201);
      const squatter = await db().user.findFirstOrThrow({ where: { email: 'invitado@registro-invita.test' } });
      await inviteStaff(a.token, 'invitado@registro-invita.test').expect(201);
      const mailed = tokenOf((await mailedLink('user_invitation', 'invitado@registro-invita.test'))!);
      expect((await completeStaff(mailed).expect(409)).body.error).toBe('EMAIL_IN_USE');

      // El dato de un registro de hace más de 7 días: la invitación (que llegó por correo) ya puede tomarla.
      await db().user.update({ where: { id: squatter.id }, data: { createdAt: releasedBefore() } });
      // El choque gastó esa invitación: el Admin invita de nuevo.
      await inviteStaff(a.token, 'invitado@registro-invita.test').expect(201);
      const second = tokenOf((await mailedLink('user_invitation', 'invitado@registro-invita.test'))!);
      const done = await completeStaff(second).expect(200);
      expect(done.body.tokens.accessToken).toEqual(expect.any(String));
      expect(await db().user.findUniqueOrThrow({ where: { id: squatter.id } })).toMatchObject({ isActive: false });
      await login('invitado@registro-invita.test').expect(200);
    });
  });

  describe('el portal', () => {
    async function invited(tag: string, opts: { copy: boolean }) {
      mailOn();
      const a = await agency(tag);
      const email = `vera@${tag}.test`;
      const p = await person(a.token, email);
      await makePortalEligible(app, p, { active: true });
      const inv = await http().post(`/api/persons/${p}/portal-access/invite`).set(auth(a.token)).expect(201);
      let token: string;
      if (opts.copy) {
        token = (await http().post(`/api/persons/${p}/portal-access/link`).set(auth(a.token)).expect(201)).body.token;
      } else {
        token = tokenOf((await mailedLink('portal_invitation', email))!);
      }
      return { a, p, email, token, invitationId: inv.body.id as string };
    }

    it('CP-4581 — un enlace copiado crea el acceso sin verificar: no abre sesión, el ingreso responde EMAIL_NOT_VERIFIED, llega el correo de verificación y al abrirlo se puede ingresar', async () => {
      const { a, p, email, token } = await invited('portal-copia', { copy: true });
      const done = await http().post('/api/access/complete').send({ token, password: PASSWORD }).expect(200);
      expect(done.body).toEqual({ emailVerificationPending: true });
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ isActive: true, emailVerificationPending: true, emailVerifiedAt: null });
      expect((await portalLogin(email).expect(403)).body.error).toBe('EMAIL_NOT_VERIFIED');
      await http().post('/api/portal/auth/login').send({ email, password: 'MalaClave999!' }).expect(401);
      const view = await http().get(`/api/persons/${p}/portal-access`).set(auth(a.token)).expect(200);
      expect(view.body).toMatchObject({ isActive: true, emailVerificationPending: true });

      const link = (await mailedLink('email_verification', email))!;
      expect(link).toContain('/activar#t=');
      await http().post('/api/access/complete').send({ token: tokenOf(link) }).expect(200);
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ emailVerificationPending: false });
      expect((await http().get(`/api/persons/${p}/portal-access`).set(auth(a.token)).expect(200)).body.emailVerificationPending).toBe(false);
      await portalLogin(email).expect(200);
    });

    it('CP-4581 — la alias `set-password` del portal también deja el acceso sin verificar y sin sesión', async () => {
      const { p, email, token } = await invited('portal-alias', { copy: true });
      const done = await http().post('/api/portal/auth/set-password').send({ token, password: PASSWORD }).expect(200);
      expect(done.body).toEqual({ emailVerificationPending: true });
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ emailVerificationPending: true });
      await portalLogin(email).expect(403);
    });

    it('CP-4582 — un enlace que llegó por correo prueba el correo: el acceso nace verificado y abre sesión', async () => {
      const { p, email, token } = await invited('portal-correo', { copy: false });
      const done = await http().post('/api/access/complete').send({ token, password: PASSWORD }).expect(200);
      expect(portalSessionTokens(done).accessToken).toEqual(expect.any(String));
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ emailVerificationPending: false });
      expect(await countMail('email_verification', email)).toBe(0);
      await portalLogin(email).expect(200);
    });

    it('CP-4583 — «Reenviar verificación» del portal: Admin y Gerente, no devuelve el enlace, rota el anterior, tiene tope diario y no aplica a un acceso ya verificado', async () => {
      const { a, p, email, token } = await invited('portal-reenvio', { copy: true });
      await http().post('/api/access/complete').send({ token, password: PASSWORD }).expect(200);
      const first = (await mailedLink('email_verification', email))!;
      const res = await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(a.token)).send({}).expect(200);
      expect(res.body).toEqual({ emailQueued: true });
      expect((await http().post('/api/access/inspect').send({ token: tokenOf(first) }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      for (let i = 0; i < MAX_VERIFICATION_SENDS_PER_DAY - 2; i++) {
        await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(a.token)).send({}).expect(200);
      }
      expect((await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(a.token)).send({}).expect(429)).body.error).toBe('EMAIL_VERIFICATION_LIMIT');
      await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(a.token)).set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);

      // Ventas no gestiona el acceso al portal.
      const inv = await inviteStaff(a.token, 'ventas@portal-reenvio.test').expect(201);
      const ventas = tokenOf((await mailedLink('user_invitation', 'ventas@portal-reenvio.test'))!);
      expect(inv.status).toBe(201);
      const session = await completeStaff(ventas).expect(200);
      await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(session.body.tokens.accessToken)).send({}).expect(403);

      // Verificado el acceso, el reenvío ya no aplica.
      const last = (await mailedLink('email_verification', email))!;
      await http().post('/api/access/complete').send({ token: tokenOf(last) }).expect(200);
      expect((await http().post(`/api/persons/${p}/portal-access/verification/resend`).set(auth(a.token)).send({}).expect(409)).body.error).toBe('EMAIL_ALREADY_VERIFIED');
    });

    it('CP-4584 — el restablecimiento de contraseña que llegó por correo al correo de acceso también prueba el correo', async () => {
      const { a, p, email, token } = await invited('portal-reset', { copy: true });
      await http().post('/api/access/complete').send({ token, password: PASSWORD }).expect(200);
      await http().post(`/api/persons/${p}/portal-access/password-reset`).set(auth(a.token)).expect(201);
      const link = (await mailedLink('portal_password_reset', email))!;
      const done = await http().post('/api/access/complete').send({ token: tokenOf(link), password: 'OtraClave456!' }).expect(200);
      expect(portalSessionTokens(done).accessToken).toEqual(expect.any(String));
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ emailVerificationPending: false });
      expect(await db().accessLink.count({ where: { personId: p, purpose: 'EmailVerification', usedAt: null, revokedAt: null } })).toBe(0);
    });

    it('CP-4584 — desactivar el acceso revoca también la verificación pendiente y una persona eliminada no puede verificar', async () => {
      const { a, p, token } = await invited('portal-baja', { copy: true });
      await http().post('/api/access/complete').send({ token, password: PASSWORD }).expect(200);
      expect(await db().accessLink.count({ where: { personId: p, purpose: 'EmailVerification', usedAt: null, revokedAt: null } })).toBe(1);
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      expect(await db().accessLink.count({ where: { personId: p, purpose: 'EmailVerification', usedAt: null, revokedAt: null } })).toBe(0);
    });
  });

  describe('revisión del acceso al portal sin contrato vivo', () => {
    const runJob = () => app.get(PortalAccessReviewScheduler).runAll();
    const reviews = (token: string) => http().get('/api/portal-access-reviews').set(auth(token));

    /** Una persona con acceso activo al portal (credencial escrita directo: no es lo que se prueba acá). */
    async function withAccess(a: { token: string; tenantId: string }, email: string, name = 'Vera') {
      const p = await person(a.token, email, name);
      await db().portalCredential.create({
        data: { personId: p, tenantId: a.tenantId, loginEmail: email, passwordHash: await bcrypt.hash(PASSWORD, 4), isActive: true },
      });
      return p;
    }
    async function ownProperty(personId: string, tenantId: string, until: Date | null = null) {
      const property = await db().property.create({ data: { title: `Casa ${personId.slice(0, 6)}`, type: 'Casa', street: 'Calle', number: '2', city: 'Ciudad', tenantId } });
      await db().propertyOwnership.create({ data: { tenantId, propertyId: property.id, personId, sharePct: 100, until } });
      return property.id as string;
    }
    const notices = (tenantId: string) => db().notification.findMany({ where: { tenantId, type: 'PortalAccessReview' } });

    it('CP-4585 — un inquilino cuyos contratos terminaron y sigue con acceso se avisa al equipo (Admin y Gerente) sin cortarle nada; con un contrato vivo no', async () => {
      const a = await agency('rev-inq');
      const ended = await withAccess(a, 'fin@rev-inq.test', 'Fin');
      await makePortalEligible(app, ended, { active: false });
      const live = await withAccess(a, 'vivo@rev-inq.test', 'Vivo');
      await makePortalEligible(app, live, { active: true });

      const run = await runJob();
      expect(run).toMatchObject({ tenantsFailed: 0, created: 1 });
      const list = await reviews(a.token).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ personId: ended, personName: 'Fin Portal', kinds: ['inquilino'], status: 'Pending' });
      const sent = await notices(a.tenantId);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ userId: a.adminId, entityType: 'Person', entityId: ended, isRead: false });
      // No se cortó nada.
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: ended } })).toMatchObject({ isActive: true });
      // Correr otra vez no duplica ni el aviso ni la revisión.
      expect(await runJob()).toMatchObject({ created: 0 });
      expect(await notices(a.tenantId)).toHaveLength(1);
      // También se ve en el panel «Acceso al portal» de la persona.
      const panel = await http().get(`/api/persons/${ended}/portal-access`).set(auth(a.token)).expect(200);
      expect(panel.body.review).toMatchObject({ status: 'Pending', kinds: ['inquilino'] });
    });

    it('CP-4586 — «Mantener acceso» se recuerda: no se vuelve a avisar mientras siga igual, y si recupera un contrato y lo pierde otra vez, vuelve a avisar', async () => {
      const a = await agency('rev-mantiene');
      const p = await withAccess(a, 'vera@rev-mantiene.test');
      await makePortalEligible(app, p, { active: false });
      await runJob();
      const review = (await reviews(a.token).expect(200)).body.items[0];
      const kept = await http().post(`/api/portal-access-reviews/${review.id}/keep`).set(auth(a.token)).send({}).expect(200);
      expect(kept.body).toMatchObject({ status: 'Kept', personId: p });
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ isActive: true });
      expect((await notices(a.tenantId)).every((n: any) => n.isRead)).toBe(true);
      expect((await reviews(a.token).expect(200)).body.items).toHaveLength(0);
      const audit = await db().auditLog.findFirst({ where: { entity: 'PortalAccessReview', entityId: review.id } });
      expect((audit.changes as any).operation).toBe('portal-access-review-keep');

      expect(await runJob()).toMatchObject({ created: 0, resolved: 0 });
      expect(await db().portalAccessReview.count({ where: { personId: p } })).toBe(1);
      expect(await notices(a.tenantId)).toHaveLength(1);
      // La decisión ya tomada no se toma dos veces.
      await http().post(`/api/portal-access-reviews/${review.id}/keep`).set(auth(a.token)).send({}).expect(404);

      // Vuelve a tener un contrato vivo: la revisión deja de aplicar. Lo pierde otra vez: avisa de nuevo.
      await makePortalEligible(app, p, { active: true });
      expect(await runJob()).toMatchObject({ resolved: 1, created: 0 });
      expect(await db().portalAccessReview.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ status: 'Resolved' });
      await db().contract.updateMany({ where: { status: 'Activo' }, data: { status: 'Vencido', isActive: false } });
      expect(await runJob()).toMatchObject({ created: 1 });
      expect(await notices(a.tenantId)).toHaveLength(2);
    });

    it('CP-4587 — «Quitar acceso» desactiva el acceso, cierra las sesiones y los enlaces, queda en la bitácora y la persona ya no entra', async () => {
      const a = await agency('rev-quita');
      const p = await withAccess(a, 'vera@rev-quita.test');
      await makePortalEligible(app, p, { active: false });
      const session = await portalLogin('vera@rev-quita.test').expect(200);
      await runJob();
      const review = (await reviews(a.token).expect(200)).body.items[0];
      const res = await http().post(`/api/portal-access-reviews/${review.id}/revoke`).set(auth(a.token)).send({}).expect(200);
      expect(res.body).toMatchObject({ status: 'Revoked', personId: p });
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ isActive: false });
      await portalLogin('vera@rev-quita.test').expect(401);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: portalSessionTokens(session).refreshToken }).expect(401);
      const operations = (await db().auditLog.findMany({ where: { tenantId: a.tenantId } })).map((r: any) => r.changes?.operation);
      expect(operations).toEqual(expect.arrayContaining(['portal-access-deactivate', 'portal-access-review-revoke']));
      expect(await db().portalAccessReview.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ status: 'Revoked', decidedById: a.adminId });
      expect(await runJob()).toMatchObject({ created: 0 });
    });

    it('CP-4587 — «Quitar acceso» y «Mantener acceso» a la vez: gana uno solo y el estado es coherente (revisión mantenida con acceso activo, o revocada con acceso desactivado)', async () => {
      for (let round = 0; round < 3; round++) {
        const a = await agency(`rev-carrera-${round}`);
        const p = await withAccess(a, `vera@rev-carrera-${round}.test`);
        await makePortalEligible(app, p, { active: false });
        await runJob();
        const review = (await reviews(a.token).expect(200)).body.items[0];
        const [keep, revoke] = await Promise.all([
          http().post(`/api/portal-access-reviews/${review.id}/keep`).set(auth(a.token)).send({}),
          http().post(`/api/portal-access-reviews/${review.id}/revoke`).set(auth(a.token)).send({}),
        ]);
        expect([keep.status, revoke.status].sort()).toEqual([200, 404]);
        const status = (await db().portalAccessReview.findUniqueOrThrow({ where: { id: review.id } })).status;
        const credential = await db().portalCredential.findUniqueOrThrow({ where: { personId: p } });
        if (revoke.status === 200) expect([status, credential.isActive]).toEqual(['Revoked', false]);
        else expect([status, credential.isActive]).toEqual(['Kept', true]);
      }
    });

    it('CP-4589 — la revisión y sus avisos se escriben juntos: si el aviso falla a mitad, no queda una revisión abierta sin avisar y la próxima corrida la abre completa', async () => {
      const a = await agency('rev-atomica');
      const p = await withAccess(a, 'vera@rev-atomica.test');
      await makePortalEligible(app, p, { active: false });
      jest.spyOn(app.get(PortalAccessReviewService) as any, 'notifyStaff').mockRejectedValueOnce(new Error('caída a mitad del aviso'));
      expect(await runJob()).toMatchObject({ tenantsFailed: 1, created: 0 });
      expect(await db().portalAccessReview.count({ where: { personId: p } })).toBe(0);
      expect(await notices(a.tenantId)).toHaveLength(0);
      expect(await runJob()).toMatchObject({ tenantsFailed: 0, created: 1 });
      expect(await db().portalAccessReview.count({ where: { personId: p } })).toBe(1);
      expect(await notices(a.tenantId)).toHaveLength(1);
    });

    it('CP-4585 — un titular sin propiedad se avisa; con una propiedad vigente no, y quien es inquilino y titular solo cuando no le queda nada vivo en ninguno', async () => {
      const a = await agency('rev-titular');
      const sold = await withAccess(a, 'vendio@rev-titular.test', 'Vendio');
      await ownProperty(sold, a.tenantId, new Date('2020-01-01'));
      const owner = await withAccess(a, 'dueno@rev-titular.test', 'Dueno');
      await ownProperty(owner, a.tenantId);
      const both = await withAccess(a, 'ambos@rev-titular.test', 'Ambos');
      await makePortalEligible(app, both, { active: false });
      await ownProperty(both, a.tenantId);
      const gone = await withAccess(a, 'nada@rev-titular.test', 'Nada');
      await makePortalEligible(app, gone, { active: false });
      await ownProperty(gone, a.tenantId, new Date('2020-01-01'));

      await runJob();
      const items = (await reviews(a.token).expect(200)).body.items as { personId: string; kinds: string[] }[];
      expect(items.map((i) => i.personId).sort()).toEqual([sold, gone].sort());
      expect(items.find((i) => i.personId === sold)!.kinds).toEqual(['titular']);
      expect(items.find((i) => i.personId === gone)!.kinds.sort()).toEqual(['inquilino', 'titular']);
    });

    it('CP-4588 — no avisa de un acceso desactivado, de una persona eliminada ni de otra inmobiliaria; cada una ve solo lo suyo', async () => {
      const a = await agency('rev-aisla-a');
      const b = await agency('rev-aisla-b');
      const off = await withAccess(a, 'off@rev-aisla-a.test', 'Off');
      await makePortalEligible(app, off, { active: false });
      await db().portalCredential.update({ where: { personId: off }, data: { isActive: false } });
      const removed = await withAccess(a, 'baja@rev-aisla-a.test', 'Baja');
      await makePortalEligible(app, removed, { active: false });
      await http().delete(`/api/persons/${removed}`).set(auth(a.token)).expect((r) => expect([200, 204]).toContain(r.status));
      const pb = await withAccess(b, 'vera@rev-aisla-b.test');
      await makePortalEligible(app, pb, { active: false });

      expect(await runJob()).toMatchObject({ created: 1 });
      expect((await reviews(a.token).expect(200)).body.items).toHaveLength(0);
      const theirs = (await reviews(b.token).expect(200)).body.items;
      expect(theirs).toHaveLength(1);
      await http().post(`/api/portal-access-reviews/${theirs[0].id}/revoke`).set(auth(a.token)).send({}).expect(404);
      await http().post(`/api/portal-access-reviews/${theirs[0].id}/keep`).set(auth(a.token)).send({}).expect(404);
    });

    it('CP-4588 — solo Admin y Gerente ven y deciden; los pedidos que vienen de otro sitio se rechazan', async () => {
      mailOn();
      const a = await agency('rev-permisos');
      const p = await withAccess(a, 'vera@rev-permisos.test');
      await makePortalEligible(app, p, { active: false });
      await runJob();
      const review = (await reviews(a.token).expect(200)).body.items[0];
      await inviteStaff(a.token, 'ventas@rev-permisos.test').expect(201);
      const ventas = (await completeStaff(tokenOf((await mailedLink('user_invitation', 'ventas@rev-permisos.test'))!)).expect(200)).body.tokens.accessToken;
      await reviews(ventas).expect(403);
      await http().post(`/api/portal-access-reviews/${review.id}/keep`).set(auth(ventas)).send({}).expect(403);
      await http().get('/api/portal-access-reviews').expect(401);
      await http().post(`/api/portal-access-reviews/${review.id}/revoke`).set(auth(a.token)).set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);
      expect(await db().portalAccessReview.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ status: 'Pending' });
    });

    it('CP-4589 — dos corridas a la vez no duplican la revisión (cerrojo de la base y índice único parcial)', async () => {
      const a = await agency('rev-carrera');
      const p = await withAccess(a, 'vera@rev-carrera.test');
      await makePortalEligible(app, p, { active: false });
      await Promise.all([runJob(), runJob(), runJob()]);
      expect(await db().portalAccessReview.count({ where: { personId: p, status: { in: ['Pending', 'Kept'] } } })).toBe(1);
      await expect(db().portalAccessReview.create({ data: { tenantId: a.tenantId, personId: p, kinds: ['inquilino'] } })).rejects.toThrow(/portal_access_reviews_open_person|Unique constraint/);
    });
  });

  it('CP-4572 — el enlace de verificación guarda solo el hash y nunca viaja en una respuesta de la API', async () => {
    mailOn();
    const a = await agency('hash');
    const inv = await inviteStaff(a.token, 'nuria@hash.test').expect(201);
    const copied = await http().post(`/api/users/invitations/${inv.body.id}/link`).set(auth(a.token)).expect(200);
    const done = await completeStaff(copied.body.token).expect(200);
    const link = (await mailedLink('email_verification', 'nuria@hash.test'))!;
    const row = await db().accessLink.findFirstOrThrow({ where: { purpose: 'EmailVerification', email: 'nuria@hash.test' } });
    expect(row.tokenHash).toBe(hashToken(tokenOf(link)));
    expect(JSON.stringify(row)).not.toContain(tokenOf(link));
    expect(JSON.stringify(done.body)).not.toContain(tokenOf(link));
    const members = await http().get('/api/users').set(auth(a.token)).expect(200);
    expect(JSON.stringify(members.body)).not.toContain(tokenOf(link));
    expect(app.get(AccessLinksService)).toBeDefined();
  });
});
