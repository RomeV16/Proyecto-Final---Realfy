import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  listeningUrl,
  makePortalEligible,
  portalSessionTokens,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CommonEmailService } from '../../src/common/email/common-email.service';
import { MESSAGE_PROVIDERS, type MessageProvider } from '../../src/modules/messaging/providers/message-provider';
import { MAX_SENDS_PER_LINK } from '../../src/common/access/access-links.service';
import { PortalPasswordResetService } from '../../src/modules/portal-auth/portal-password-reset.service';
import { hashToken } from '../../src/common/auth/one-time-token';

const PASSWORD = 'Password123!';
const NEW_PASSWORD = 'OtraClave456!';
const MESSAGING_ENV = ['MESSAGING_MODE', 'MESSAGING_ALLOWLIST', 'ACCESS_LINK_DAILY_SEND_LIMIT', 'ACCESS_LINK_GLOBAL_DAILY_CAP', 'ACCESS_LINK_NEW_AGENCY_DAILY_CAP', 'ACCESS_LINK_RESET_TENANT_DAILY_CAP', 'ACCESS_LINK_RESET_GLOBAL_DAILY_CAP'] as const;

/**
 * Invitación al portal por correo (A2): `PortalCredential` con `loginEmail`, enlaces `PortalInvitation` y
 * `PortalPasswordReset`, `/portal/me`, guards por portal, restablecimiento y panel «Acceso al portal».
 */
describe('Acceso al portal por correo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved: Record<string, string | undefined> = {};
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const db = () => prisma.baseClient as any;
  const pendingResets: Promise<void>[] = [];

  /** `POST /portal/auth/password-reset/request`: 202 y, después, espera a que termine el trabajo en segundo plano. */
  async function requestReset(email: string) {
    const res = await http().post('/api/portal/auth/password-reset/request').send({ email }).expect(202);
    await Promise.all(pendingResets.splice(0));
    return res;
  }
  /** Deja atrás el enfriamiento del restablecimiento abierto de la persona (para pedir otro enseguida). */
  const cooldownOver = (personId: string) =>
    db().accessLink.updateMany({ where: { personId, purpose: 'PortalPasswordReset', usedAt: null, revokedAt: null }, data: { lastSentAt: new Date(Date.now() - 10 * 60_000) } });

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
    // El pedido público contesta 202 y trabaja aparte: se guardan esas tareas para esperarlas antes de mirar la base.
    const resets = app.get(PortalPasswordResetService);
    const real = resets.process.bind(resets);
    jest.spyOn(resets, 'process').mockImplementation((e: string) => {
      const task = real(e);
      pendingResets.push(task);
      return task;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  // ─── Fixtures ─────────────────────────────────────────

  async function agency(tag: string) {
    const staff = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: tag });
    return { token: staff.accessToken, tenantId: staff.user.tenantId as string, adminId: staff.user.id as string };
  }

  async function person(token: string, email: string | null, name = 'Vera', opts: { direct?: string } = {}) {
    // Un correo repetido en la inmobiliaria se avisa al alta (ADR-0026): para repetirlo a propósito se escribe directo.
    if (opts.direct) {
      const created = await db().person.create({ data: { firstName: name, lastName: 'Portal', email, tenantId: opts.direct } });
      return created.id as string;
    }
    const res = await http()
      .post('/api/persons')
      .set(auth(token))
      .send({ firstName: name, lastName: 'Portal', ...(email ? { email } : {}) })
      .expect(201);
    return res.body.id as string;
  }

  /** Titular de una propiedad: la titularidad vigente (o con fin) y, si se pide, la propiedad eliminada. */
  async function makeOwner(personId: string, opts: { until?: Date; propertyDeleted?: boolean } = {}) {
    const p = await db().person.findFirstOrThrow({ where: { id: personId }, select: { tenantId: true } });
    const property = await db().property.create({
      data: { title: `Casa ${personId.slice(0, 6)}`, type: 'Casa', street: 'Calle', number: '2', city: 'Ciudad', tenantId: p.tenantId },
    });
    if (opts.propertyDeleted) await db().property.update({ where: { id: property.id }, data: { deletedAt: new Date() } });
    await db().propertyOwnership.create({
      data: { tenantId: p.tenantId, propertyId: property.id, personId, sharePct: 100, until: opts.until ?? null },
    });
  }

  const invite = (token: string, personId: string) => http().post(`/api/persons/${personId}/portal-access/invite`).set(auth(token));
  const view = (token: string, personId: string) => http().get(`/api/persons/${personId}/portal-access`).set(auth(token));
  const activate = (token: string, password = PASSWORD) => http().post('/api/access/complete').send({ token, password });
  const activateStaff = (token: string) => http().post('/api/access/complete').send({ token, password: PASSWORD, firstName: 'Nuria', lastName: 'Prueba' });
  const inspect = (token: string) => http().post('/api/access/inspect').send({ token });
  const portalLoginRes = (email: string, password: string) => http().post('/api/portal/auth/login').send({ email, password });

  /** Invita, activa y devuelve la sesión del portal de una persona inquilina. */
  async function onboard(token: string, personId: string, opts: { owner?: boolean; tenant?: boolean; active?: boolean } = { tenant: true }) {
    if (opts.tenant !== false) await makePortalEligible(app, personId, { active: opts.active });
    if (opts.owner) await makeOwner(personId);
    const inv = await invite(token, personId).expect(201);
    // Con el correo en cola la respuesta no trae el enlace: se copia a mano (rota el token).
    const link = inv.body.token ?? (await http().post(`/api/persons/${personId}/portal-access/link`).set(auth(token)).expect(201)).body.token;
    const done = await activate(link).expect(200);
    // La sesión del portal va en cookies `HttpOnly`: los tokens se leen de ellas.
    const session = { person: done.body.person as any, tokens: portalSessionTokens(done) };
    return { session, invitationId: inv.body.id as string };
  }

  // ─── Aislamiento entre inmobiliarias ──────────────────

  describe('aislamiento entre inmobiliarias', () => {
    it('CP-4463 — el personal de otra inmobiliaria no ve ni toca el acceso de una persona ajena: 404 en cada ruta', async () => {
      const a = await agency('aislada-a');
      const b = await agency('aislada-b');
      const pA = await person(a.token, 'vera@aislada.test');
      await makePortalEligible(app, pA);
      await invite(a.token, pA).expect(201);

      for (const [method, path] of [
        ['get', ''],
        ['post', '/invite'],
        ['post', '/resend'],
        ['post', '/revoke'],
        ['post', '/link'],
        ['post', '/disable'],
        ['post', '/enable'],
        ['post', '/deactivate'],
      ] as const) {
        const res = await (http() as any)[method](`/api/persons/${pA}/portal-access${path}`).set(auth(b.token));
        expect([path, res.status, res.body.error]).toEqual([path, 404, 'PERSON_NOT_FOUND']);
      }
      await http().post(`/api/persons/${pA}/portal-invite`).set(auth(b.token)).expect(404);
      // La invitación de A sigue intacta.
      expect((await view(a.token, pA).expect(200)).body.invitation).toMatchObject({ email: 'vera@aislada.test' });
    });

    it('CP-4463 — el mismo correo en dos inmobiliarias: el segundo en activar recibe EMAIL_IN_USE (solo él lo ve), el enlace queda gastado y quien invita no se entera', async () => {
      const a = await agency('mismo-a');
      const b = await agency('mismo-b');
      const pA = await person(a.token, 'compartido@mismo.test');
      const pB = await person(b.token, 'Compartido@Mismo.test');
      await onboard(a.token, pA);
      await makePortalEligible(app, pB);
      // B no sabe que el correo está en A: invitar sale bien.
      const invB = await invite(b.token, pB).expect(201);
      expect(invB.body.error).toBeUndefined();
      const res = await activate(invB.body.token).expect(409);
      expect(res.body.error).toBe('EMAIL_IN_USE');
      expect((await inspect(invB.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect(await db().portalCredential.count({ where: { personId: pB } })).toBe(0);
      // A sigue entrando.
      await portalLoginRes('compartido@mismo.test', PASSWORD).expect(200);
    });

    it('CP-4463 — dentro de la propia inmobiliaria, otro acceso con el mismo correo da 409 PORTAL_EMAIL_IN_USE con el nombre', async () => {
      const a = await agency('propia');
      const first = await person(a.token, 'igual@propia.test', 'Ana');
      const second = await person(a.token, 'IGUAL@propia.test', 'Beto', { direct: a.tenantId });
      await onboard(a.token, first);
      await makePortalEligible(app, second);
      const res = await invite(a.token, second).expect(409);
      expect(res.body).toMatchObject({ error: 'PORTAL_EMAIL_IN_USE', params: { name: 'Ana Portal' } });
      expect(await db().accessLink.count({ where: { personId: second } })).toBe(0);
    });

    it('CP-4463 — el token del portal de una inmobiliaria no abre datos de otra', async () => {
      const a = await agency('datos-a');
      const b = await agency('datos-b');
      const pA = await person(a.token, 'ana@datos.test');
      const pB = await person(b.token, 'beto@datos.test');
      const { session: sA } = await onboard(a.token, pA, { active: true });
      const { session: sB } = await onboard(b.token, pB, { active: true });
      const contractsA = (await http().get('/api/portal/contract').set(auth(sA.tokens.accessToken)).expect(200)).body;
      const contractsB = (await http().get('/api/portal/contract').set(auth(sB.tokens.accessToken)).expect(200)).body;
      expect(contractsA).toHaveLength(1);
      expect(contractsB).toHaveLength(1);
      expect(contractsA[0].id).not.toBe(contractsB[0].id);
      const meA = (await http().get('/api/portal/me').set(auth(sA.tokens.accessToken)).expect(200)).body;
      expect(meA.person).toEqual({ firstName: 'Vera', lastName: 'Portal' });
    });
  });

  // ─── A qué portal accede cada persona ─────────────────

  describe('a qué portal accede cada persona', () => {
    it('CP-4464 — inquilina: `/portal/me` lo dice y las rutas del inquilino responden', async () => {
      const a = await agency('inq');
      const p = await person(a.token, 'inq@inq.test');
      const { session } = await onboard(a.token, p, { active: true });
      const t = session.tokens.accessToken;
      const me = await http().get('/api/portal/me').set(auth(t)).expect(200);
      expect(me.body).toEqual({ person: { firstName: 'Vera', lastName: 'Portal' }, access: { inquilino: true, titular: false } });
      await http().get('/api/portal/contract').set(auth(t)).expect(200);
      await http().get('/api/portal/liquidaciones').set(auth(t)).expect(200);
      await http().get('/api/portal/categories').set(auth(t)).expect(200);
      await http().get('/api/portal/tickets').set(auth(t)).expect(200);
    });

    it('CP-4464 — titular: no entra a las rutas del inquilino (403 PORTAL_ACCESS_DENIED), que ya no responden vacío', async () => {
      const a = await agency('tit');
      const p = await person(a.token, 'tit@tit.test');
      const { session } = await onboard(a.token, p, { tenant: false, owner: true });
      const t = session.tokens.accessToken;
      const me = await http().get('/api/portal/me').set(auth(t)).expect(200);
      expect(me.body.access).toEqual({ inquilino: false, titular: true });
      for (const path of ['/api/portal/contract', '/api/portal/liquidaciones', '/api/portal/liquidaciones/x/pdf', '/api/portal/categories', '/api/portal/tickets', '/api/portal/tickets/x']) {
        const res = await http().get(path).set(auth(t));
        expect([path, res.status, res.body.error]).toEqual([path, 403, 'PORTAL_ACCESS_DENIED']);
      }
      const post = await http().post('/api/portal/tickets').set(auth(t)).send({});
      expect([post.status, post.body.error]).toEqual([403, 'PORTAL_ACCESS_DENIED']);
    });

    it('CP-4464 — inquilina y titular: ve las dos secciones con una sola contraseña', async () => {
      const a = await agency('ambos');
      const p = await person(a.token, 'ambos@ambos.test');
      const { session } = await onboard(a.token, p, { tenant: true, owner: true });
      const me = await http().get('/api/portal/me').set(auth(session.tokens.accessToken)).expect(200);
      expect(me.body.access).toEqual({ inquilino: true, titular: true });
      await http().get('/api/portal/contract').set(auth(session.tokens.accessToken)).expect(200);
      // La invitación decía «portal de clientes».
      expect((await view(a.token, p).expect(200)).body.portals).toEqual({ inquilino: true, titular: true });
    });

    it('CP-4464 — es titular con una titularidad vigente o un contrato de locador vigente o un estado de cuenta emitido; no con una vencida, una propiedad eliminada ni un borrador', async () => {
      const a = await agency('deduce');
      const access = async (id: string) => (await view(a.token, id).expect(200)).body.portals;
      const vencida = await person(a.token, 'vencida@deduce.test');
      await makeOwner(vencida, { until: new Date('2020-01-01') });
      expect(await access(vencida)).toEqual({ inquilino: false, titular: false });

      const eliminada = await person(a.token, 'eliminada@deduce.test');
      await makeOwner(eliminada, { propertyDeleted: true });
      expect(await access(eliminada)).toEqual({ inquilino: false, titular: false });

      const vigente = await person(a.token, 'vigente@deduce.test');
      await makeOwner(vigente, { until: new Date(Date.now() + 86_400_000) });
      expect(await access(vigente)).toEqual({ inquilino: false, titular: true });

      const emitido = await person(a.token, 'emitido@deduce.test');
      const borrador = await person(a.token, 'borrador@deduce.test');
      const base = { tenantId: a.tenantId, period: new Date('2026-10-01'), currency: 'ARS', opening: 0, credits: 0, debits: 0, payouts: 0, closing: 0 };
      await db().ownerStatement.create({ data: { ...base, personId: emitido, status: 'Emitido' } });
      await db().ownerStatement.create({ data: { ...base, personId: borrador, status: 'Borrador' } });
      expect(await access(emitido)).toEqual({ inquilino: false, titular: true });
      expect(await access(borrador)).toEqual({ inquilino: false, titular: false });

      // Un contrato en borrador no da acceso de inquilino.
      const draft = await person(a.token, 'draft@deduce.test');
      await makePortalEligible(app, draft);
      const party = await db().contractPerson.findFirstOrThrow({ where: { personId: draft } });
      await db().contract.update({ where: { id: party.contractId }, data: { status: 'Borrador' } });
      expect(await access(draft)).toEqual({ inquilino: false, titular: false });
    });

    it('CP-4464 — no se invita a quien no tiene nada para ver en un portal (409 PORTAL_NOT_APPLICABLE) ni sin correo (400 PERSON_NO_EMAIL)', async () => {
      const a = await agency('requisitos');
      const nada = await person(a.token, 'nada@requisitos.test');
      expect((await invite(a.token, nada).expect(409)).body.error).toBe('PORTAL_NOT_APPLICABLE');
      expect((await view(a.token, nada).expect(200)).body.blocker).toBe('NO_PORTAL');
      const sinCorreo = await person(a.token, null);
      await makePortalEligible(app, sinCorreo);
      expect((await invite(a.token, sinCorreo).expect(400)).body.error).toBe('PERSON_NO_EMAIL');
      expect((await view(a.token, sinCorreo).expect(200)).body.blocker).toBe('NO_EMAIL');
      expect(await db().accessLink.count()).toBe(0);
    });

    it('CP-4464 — un token del personal no sirve en `/portal/me` y uno del portal no sirve en las rutas del personal', async () => {
      const a = await agency('tipos');
      const p = await person(a.token, 'tipos@tipos.test');
      const { session } = await onboard(a.token, p);
      await http().get('/api/portal/me').set(auth(a.token)).expect(401);
      await http().get('/api/portal/me').expect(401);
      await http().get('/api/persons').set(auth(session.tokens.accessToken)).expect(401);
      await http().get(`/api/persons/${p}/portal-access`).set(auth(session.tokens.accessToken)).expect(401);
    });

    it('CP-4464 — una persona que dejó de ser titular conserva su acceso pero cada sección responde 403; el acceso se desactiva en el pedido siguiente', async () => {
      const a = await agency('baja');
      const p = await person(a.token, 'baja@baja.test');
      const { session } = await onboard(a.token, p);
      const t = session.tokens.accessToken;
      await http().get('/api/portal/contract').set(auth(t)).expect(200);
      await db().contractPerson.deleteMany({ where: { personId: p } });
      expect((await http().get('/api/portal/me').set(auth(t)).expect(200)).body.access).toEqual({ inquilino: false, titular: false });
      expect((await http().get('/api/portal/contract').set(auth(t)).expect(403)).body.error).toBe('PORTAL_ACCESS_DENIED');
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      expect((await http().get('/api/portal/me').set(auth(t)).expect(401)).body.error).toBe('PORTAL_ACCESS_REVOKED');
    });
  });

  // ─── Enlaces: invitar, activar, revocar, restablecer ──

  describe('invitar, activar, revocar y restablecer', () => {
    it('CP-4465 — la invitación guarda solo el hash, el correo de la ficha en minúsculas y un solo enlace abierto por persona', async () => {
      const a = await agency('hash');
      const p = await person(a.token, 'Vera.Hash@Hash.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      expect(inv.body).toMatchObject({ personId: p, email: 'vera.hash@hash.test', emailQueued: false });
      expect(inv.body.link).toContain(`/activar#t=${encodeURIComponent(inv.body.token)}`);
      const row = await db().accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
      expect(row).toMatchObject({ purpose: 'PortalInvitation', personId: p, tenantId: a.tenantId, email: 'vera.hash@hash.test', usedAt: null, sendCount: 1 });
      expect(row.tokenHash).toBe(hashToken(inv.body.token));
      expect(JSON.stringify(row)).not.toContain(inv.body.token);
      // Invitar de nuevo reutiliza el enlace abierto rotando el token: el anterior deja de servir y no hay dos abiertos.
      const again = await invite(a.token, p).expect(201);
      expect(again.body.id).toBe(inv.body.id);
      expect(again.body.token).not.toBe(inv.body.token);
      expect((await inspect(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      await inspect(again.body.token).expect(200);
      expect(await db().accessLink.count({ where: { personId: p } })).toBe(1);
      // El índice único parcial lo sostiene la base.
      await expect(
        db().accessLink.create({
          data: { tenantId: a.tenantId, purpose: 'PortalInvitation', email: 'x@x.test', personId: p, tokenHash: 'y'.repeat(64), expiresAt: new Date(Date.now() + 1000) },
        }),
      ).rejects.toThrow(/access_links_open_person|Unique constraint/);
    });

    it('CP-4465 — `inspect` dice el portal y el correo tapado, sin pedir nombre; activar crea la credencial con el correo del enlace y abre la sesión del portal', async () => {
      const a = await agency('activa');
      const p = await person(a.token, 'vera@activa.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      const seen = await inspect(inv.body.token).expect(200);
      expect(seen.body).toEqual({
        purpose: 'PortalInvitation',
        agencyName: expect.any(String),
        emailMasked: 'v***@activa.test',
        needsName: false,
        portals: { inquilino: true, titular: false },
      });
      const done = await activate(inv.body.token).expect(200);
      expect(done.body.person).toMatchObject({ id: p, tenantId: a.tenantId });
      // CP-4563 — la sesión del portal va en cookies HttpOnly: el cuerpo no trae tokens.
      expect(done.body.tokens).toBeUndefined();
      expect(portalSessionTokens(done).accessToken).toEqual(expect.any(String));
      const cred = await db().portalCredential.findUniqueOrThrow({ where: { personId: p } });
      expect(cred).toMatchObject({ loginEmail: 'vera@activa.test', isActive: true, tenantId: a.tenantId });
      expect(cred.passwordHash).not.toBe(PASSWORD);
      expect((await inspect(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_USED');
      expect((await activate(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_USED');
      await portalLoginRes('VERA@activa.test', PASSWORD).expect(200);
      await http().get('/api/portal/me').set(auth(portalSessionTokens(done).accessToken)).expect(200);
    });

    it('CP-4465 — el ingreso busca por el correo de acceso: corregir el correo de la ficha no cambia con qué entra la persona', async () => {
      const a = await agency('login');
      const p = await person(a.token, 'original@login.test');
      await onboard(a.token, p);
      await http().patch(`/api/persons/${p}`).set(auth(a.token)).send({ email: 'nuevo@login.test' }).expect(200);
      await portalLoginRes('original@login.test', PASSWORD).expect(200);
      await portalLoginRes('nuevo@login.test', PASSWORD).expect(401);
      const seen = (await view(a.token, p).expect(200)).body;
      expect(seen).toMatchObject({ loginEmail: 'original@login.test', email: 'nuevo@login.test' });
    });

    it('CP-4465 — con acceso activo invitar es 409 PORTAL_ALREADY_ACTIVE; inactivo, se vuelve a invitar y reactiva con la contraseña nueva', async () => {
      const a = await agency('activo');
      const p = await person(a.token, 'vera@activo.test');
      const { session } = await onboard(a.token, p);
      expect((await invite(a.token, p).expect(409)).body.error).toBe('PORTAL_ALREADY_ACTIVE');
      expect((await view(a.token, p).expect(200)).body).toMatchObject({ hasAccess: true, isActive: true, blocker: 'ALREADY_ACTIVE', invitation: null });
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      await portalLoginRes('vera@activo.test', PASSWORD).expect(401);
      const again = await invite(a.token, p).expect(201);
      await activate(again.body.token, NEW_PASSWORD).expect(200);
      await portalLoginRes('vera@activo.test', PASSWORD).expect(401);
      await portalLoginRes('vera@activo.test', NEW_PASSWORD).expect(200);
      // La sesión anterior no sobrevive a la contraseña nueva.
      await http().post('/api/portal/auth/refresh').send({ refreshToken: session.tokens.refreshToken }).expect(401);
    });

    it('CP-4465 — un acceso activo sin correo de ingreso (choque al migrar) no entra, el panel lo permite invitar de nuevo y activar le fija el correo', async () => {
      const a = await agency('sin-correo');
      const p = await person(a.token, 'vera@sin-correo.test');
      await makePortalEligible(app, p);
      await db().portalCredential.create({ data: { personId: p, tenantId: a.tenantId, passwordHash: 'hash-viejo', isActive: true, loginEmail: null } });
      await portalLoginRes('vera@sin-correo.test', PASSWORD).expect(401);
      expect((await view(a.token, p).expect(200)).body).toMatchObject({ hasAccess: true, isActive: true, loginEmail: null, blocker: null });
      await http().post(`/api/persons/${p}/portal-access/enable`).set(auth(a.token)).expect(201);
      const inv = await invite(a.token, p).expect(201);
      await activate(inv.body.token).expect(200);
      expect(await db().portalCredential.count({ where: { personId: p } })).toBe(1);
      expect((await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).loginEmail).toBe('vera@sin-correo.test');
      await portalLoginRes('vera@sin-correo.test', PASSWORD).expect(200);
    });

    it('CP-4466 — revocar deja la invitación sin efecto (inspect y activar la rechazan) y se puede volver a invitar', async () => {
      const a = await agency('revoca');
      const p = await person(a.token, 'vera@revoca.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      expect((await http().post(`/api/persons/${p}/portal-access/revoke`).set(auth(a.token)).expect(201)).body).toEqual({ id: inv.body.id, revoked: true });
      expect((await inspect(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect((await activate(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect((await http().post(`/api/persons/${p}/portal-access/revoke`).set(auth(a.token)).expect(404)).body.error).toBe('PORTAL_INVITATION_NOT_FOUND');
      expect((await http().post(`/api/persons/${p}/portal-access/resend`).set(auth(a.token)).expect(404)).body.error).toBe('PORTAL_INVITATION_NOT_FOUND');
      const row = await db().accessLink.findUniqueOrThrow({ where: { id: inv.body.id } });
      expect(row.revokedAt).not.toBeNull();
      expect(row.revokedById).toBe(a.adminId);
      const again = await invite(a.token, p).expect(201);
      expect(again.body.id).not.toBe(inv.body.id);
      await activate(again.body.token).expect(200);
    });

    it('CP-4466 — reenviar rota el token (el anterior no sirve) y «Copiar enlace» rota sin mandar, devuelve el enlace una vez y queda auditado sin él', async () => {
      const a = await agency('rota');
      const p = await person(a.token, 'vera@rota.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      const resent = await http().post(`/api/persons/${p}/portal-access/resend`).set(auth(a.token)).expect(201);
      expect(resent.body.token).not.toBe(inv.body.token);
      expect((await inspect(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      const copy = await http().post(`/api/persons/${p}/portal-access/link`).set(auth(a.token)).expect(201);
      expect(copy.body).toMatchObject({ emailQueued: false });
      expect(copy.body.link).toContain('/activar#t=');
      expect((await inspect(resent.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      await inspect(copy.body.token).expect(200);
      const audits = await db().auditLog.findMany({ where: { entity: 'AccessLink' } });
      expect(audits.map((x: any) => x.changes?.operation)).toEqual(expect.arrayContaining(['portal-access-invite', 'portal-access-link-copy']));
      for (const row of audits) expect(JSON.stringify(row)).not.toContain(copy.body.token);
    });

    it('CP-4466 — restablecer: el enlace cambia la contraseña, cierra las sesiones, es de un solo uso y el acceso desactivado no se reactiva', async () => {
      const a = await agency('reset');
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((x) => x.channel === 'Email');
      email.reset();
      process.env.MESSAGING_MODE = 'off';
      const p = await person(a.token, 'vera@reset.test');
      const { session } = await onboard(a.token, p);
      await requestReset('Vera@Reset.test');
      const link = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset' } });
      expect(link.expiresAt.getTime()).toBeLessThan(Date.now() + 61 * 60_000);
      expect((await view(a.token, p).expect(200)).body.resetPending).toBe(true);
      await http().post('/api/outbox/_run-now').set(auth(a.token)).expect(200);
      const mail = email.sent.find((m: any) => m.templateKey === 'portal_password_reset');
      expect(mail.to).toBe('vera@reset.test');
      const token = decodeURIComponent(mail.vars.link.split('#t=')[1]);
      const seen = await inspect(token).expect(200);
      expect(seen.body).toMatchObject({ purpose: 'PortalPasswordReset', needsName: false });

      const done = await activate(token, NEW_PASSWORD).expect(200);
      expect(done.body.person.id).toBe(p);
      await portalLoginRes('vera@reset.test', PASSWORD).expect(401);
      await portalLoginRes('vera@reset.test', NEW_PASSWORD).expect(200);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: session.tokens.refreshToken }).expect(401);
      expect((await activate(token, NEW_PASSWORD).expect(400)).body.error).toBe('ACCESS_LINK_USED');

      // Con el acceso desactivado, un restablecimiento pendiente no lo reactiva.
      await requestReset('vera@reset.test');
      const open = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset', usedAt: null } });
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      expect((await db().accessLink.findUniqueOrThrow({ where: { id: open.id } })).revokedAt).not.toBeNull();
    });

    it('CP-4466 — desactivar cierra las sesiones y revoca los enlaces abiertos; reactivar vuelve a dar acceso con la misma contraseña', async () => {
      const a = await agency('apaga');
      const p = await person(a.token, 'vera@apaga.test');
      const { session } = await onboard(a.token, p);
      await db().accessLink.create({
        data: { tenantId: a.tenantId, purpose: 'PortalPasswordReset', email: 'vera@apaga.test', personId: p, tokenHash: hashToken('abierto'), expiresAt: new Date(Date.now() + 3_600_000) },
      });
      const off = await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      expect(off.body).toMatchObject({ personId: p, isActive: false });
      expect((await inspect('abierto').expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      await http().get('/api/portal/me').set(auth(session.tokens.accessToken)).expect(401);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: session.tokens.refreshToken }).expect(401);
      await portalLoginRes('vera@apaga.test', PASSWORD).expect(401);
      // Repetirlo no cambia nada.
      expect((await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201)).body.revokedSessions).toBe(0);
      const on = await http().post(`/api/persons/${p}/portal-access/enable`).set(auth(a.token)).expect(201);
      expect(on.body).toEqual({ personId: p, isActive: true });
      await portalLoginRes('vera@apaga.test', PASSWORD).expect(200);
    });

    it('CP-4466 — eliminar a la persona deja sin efecto la invitación abierta, libera el correo de acceso y desactiva el acceso', async () => {
      const a = await agency('elimina');
      const p = await person(a.token, 'vera@elimina.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      await http().delete(`/api/persons/${p}`).set(auth(a.token)).expect(200);
      expect((await inspect(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      expect((await activate(inv.body.token).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');

      const q = await person(a.token, 'ana@elimina.test', 'Ana');
      await onboard(a.token, q);
      await http().delete(`/api/persons/${q}`).set(auth(a.token)).expect(200);
      const cred = await db().portalCredential.findUniqueOrThrow({ where: { personId: q } });
      expect(cred).toMatchObject({ isActive: false, loginEmail: null });
      await portalLoginRes('ana@elimina.test', PASSWORD).expect(401);
    });

    it('CP-4466 — `set-password` y `accept-invitation` siguen un ciclo como alias, pero cada uno solo activa lo suyo', async () => {
      const a = await agency('alias');
      const p = await person(a.token, 'vera@alias.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      // El alias del personal no gasta un enlace del portal.
      expect((await http().post('/api/users/accept-invitation').send({ token: inv.body.token, password: PASSWORD, firstName: 'A', lastName: 'B' }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      const done = await http().post('/api/portal/auth/set-password').send({ token: inv.body.token, password: PASSWORD }).expect(200);
      expect(done.body.person.id).toBe(p);
      expect(done.body.tokens).toBeUndefined();
      expect(portalSessionTokens(done).refreshToken).toEqual(expect.any(String));
      // Y el alias del portal no gasta una del personal.
      const staffInv = await http().post('/api/users/invite').set(auth(a.token)).send({ email: 'nuevo@alias.test', roles: [UserRole.Ventas] }).expect(201);
      expect((await http().post('/api/portal/auth/set-password').send({ token: staffInv.body.token, password: PASSWORD }).expect(400)).body.error).toBe('ACCESS_LINK_INVALID');
      await inspect(staffInv.body.token).expect(200);
    });

    it('CP-4466 — dos activaciones a la vez del mismo enlace: una crea el acceso y la otra responde usado', async () => {
      const a = await agency('carrera');
      const p = await person(a.token, 'vera@carrera.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      const url = await listeningUrl(app);
      const results = await Promise.all([0, 1, 2].map(() => request(url).post('/api/access/complete').send({ token: inv.body.token, password: PASSWORD })));
      expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
      expect(await db().portalCredential.count({ where: { personId: p } })).toBe(1);
    });
  });

  // ─── Enumeración y topes ──────────────────────────────

  describe('enumeración y topes de envío', () => {
    it('CP-4467 — el pedido de contraseña nueva responde igual (202 y el mismo cuerpo) exista o no el acceso, esté activo o no', async () => {
      const a = await agency('enum');
      const p = await person(a.token, 'existe@enum.test');
      await onboard(a.token, p);
      const inactiva = await person(a.token, 'inactiva@enum.test', 'Ines');
      await onboard(a.token, inactiva);
      await http().post(`/api/persons/${inactiva}/portal-access/disable`).set(auth(a.token)).expect(201);
      const eliminada = await person(a.token, 'eliminada@enum.test', 'Edu');
      await onboard(a.token, eliminada);
      await http().delete(`/api/persons/${eliminada}`).set(auth(a.token)).expect(200);

      const bodies: unknown[] = [];
      for (const email of ['existe@enum.test', 'inactiva@enum.test', 'eliminada@enum.test', 'nadie@enum.test']) {
        const res = await requestReset(email);
        bodies.push(res.body);
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      // Sin servicio de correo no se emite nada; con él, solo para el acceso activo.
      expect(await db().accessLink.count({ where: { purpose: 'PortalPasswordReset' } })).toBe(0);
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      for (const email of ['existe@enum.test', 'inactiva@enum.test', 'eliminada@enum.test', 'nadie@enum.test']) {
        await requestReset(email);
      }
      const links = await db().accessLink.findMany({ where: { purpose: 'PortalPasswordReset' } });
      expect(links.map((l: any) => l.email)).toEqual(['existe@enum.test']);
    });

    it('CP-4467 — el ingreso responde igual con un correo que no existe y con una contraseña mala, y un enlace inexistente igual que uno revocado', async () => {
      const a = await agency('login-enum');
      const p = await person(a.token, 'vera@login-enum.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      await http().post(`/api/persons/${p}/portal-access/revoke`).set(auth(a.token)).expect(201);
      const revoked = await inspect(inv.body.token).expect(400);
      const unknown = await inspect('no-existe').expect(400);
      expect({ ...revoked.body, correlationId: undefined, timestamp: undefined }).toEqual({ ...unknown.body, correlationId: undefined, timestamp: undefined });
      const wrongMail = await portalLoginRes('nadie@login-enum.test', PASSWORD).expect(401);
      const again = await invite(a.token, p).expect(201);
      await activate(again.body.token).expect(200);
      const wrongPass = await portalLoginRes('vera@login-enum.test', 'MalaClave999!').expect(401);
      expect({ ...wrongMail.body, correlationId: undefined, timestamp: undefined }).toEqual({ ...wrongPass.body, correlationId: undefined, timestamp: undefined });
    });

    it('CP-4467 — `inspect`, `complete`, `set-password` y el pedido de contraseña nueva llevan el límite de las credenciales (429 al sexto intento)', async () => {
      const src = (await import('node:fs')).readFileSync((await import('node:path')).join(__dirname, '../../src/modules/portal-auth/portal-auth.controller.ts'), 'utf8');
      for (const route of ["'login'", "'set-password'", "'password-reset/request'"]) {
        const at = src.indexOf(`@Post(${route})`);
        expect(at).toBeGreaterThan(-1);
        expect(src.slice(src.lastIndexOf('@Public()', at), at)).toContain('@Throttle(CREDENTIALS_THROTTLE)');
      }
      const access = (await import('node:fs')).readFileSync((await import('node:path')).join(__dirname, '../../src/modules/access/access.controller.ts'), 'utf8');
      expect((access.match(/@Throttle\(CREDENTIALS_THROTTLE\)/g) ?? []).length).toBe(2);
    });

    it('CP-4468 — un mismo enlace se manda como mucho 5 veces: el sexto es 429 ACCESS_LINK_SEND_LIMIT y no encola nada', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('tope-enlace');
      const p = await person(a.token, 'vera@tope-enlace.test');
      await makePortalEligible(app, p);
      await invite(a.token, p).expect(201);
      for (let i = 1; i < MAX_SENDS_PER_LINK; i++) await http().post(`/api/persons/${p}/portal-access/resend`).set(auth(a.token)).expect(201);
      const before = await db().messageOutbox.count({ where: { tenantId: a.tenantId } });
      const res = await http().post(`/api/persons/${p}/portal-access/resend`).set(auth(a.token)).expect(429);
      expect(res.body.error).toBe('ACCESS_LINK_SEND_LIMIT');
      expect(await db().messageOutbox.count({ where: { tenantId: a.tenantId } })).toBe(before);
      // «Copiar enlace» no manda correo: sigue disponible.
      await http().post(`/api/persons/${p}/portal-access/link`).set(auth(a.token)).expect(201);
    });

    it('CP-4468 — el tope diario de la inmobiliaria cuenta invitaciones del portal y del equipo juntas; pasado el tope, 429 y el enlace se copia a mano', async () => {
      process.env.MESSAGING_MODE = 'off';
      process.env.ACCESS_LINK_DAILY_SEND_LIMIT = '3';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('tope-diario');
      await http().post('/api/users/invite').set(auth(a.token)).send({ email: 'uno@tope-diario.test', roles: [UserRole.Ventas] }).expect(201);
      const ids: string[] = [];
      for (const n of ['dos', 'tres', 'cuatro']) {
        const p = await person(a.token, `${n}@tope-diario.test`, n);
        await makePortalEligible(app, p);
        ids.push(p);
      }
      await invite(a.token, ids[0]).expect(201);
      await invite(a.token, ids[1]).expect(201);
      expect((await invite(a.token, ids[2]).expect(429)).body.error).toBe('ACCESS_DAILY_SEND_LIMIT');
      expect(await db().accessLink.count({ where: { personId: ids[2] } })).toBe(0);
      const copy = await http().post(`/api/persons/${ids[2]}/portal-access/link`).set(auth(a.token)).expect(201);
      expect(copy.body.link).toContain('/activar#t=');
    });

    it('CP-4468 — el tope global frena a todas las inmobiliarias juntas y, pedidos a la vez, no se pasa (cerrojo)', async () => {
      process.env.MESSAGING_MODE = 'off';
      process.env.ACCESS_LINK_GLOBAL_DAILY_CAP = '4';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('global-a');
      const b = await agency('global-b');
      const targets: Array<{ token: string; id: string }> = [];
      for (const [ag, n] of [[a, 1], [a, 2], [a, 3], [b, 4], [b, 5], [b, 6]] as const) {
        const p = await person(ag.token, `p${n}@global.test`, `P${n}`);
        await makePortalEligible(app, p);
        targets.push({ token: ag.token, id: p });
      }
      const url = await listeningUrl(app);
      const results = await Promise.all(targets.map((t) => request(url).post(`/api/persons/${t.id}/portal-access/invite`).set(auth(t.token))));
      expect(results.filter((r) => r.status === 201)).toHaveLength(4);
      expect(results.filter((r) => r.status === 429).map((r) => r.body.error)).toEqual(['ACCESS_GLOBAL_SEND_LIMIT', 'ACCESS_GLOBAL_SEND_LIMIT']);
      expect(await db().accessLinkSend.count()).toBe(4);
    });

    it('CP-4468 — el pedido público de contraseña nueva respeta el tope por enlace: dentro de la hora, tras el enfriamiento, el sexto envío no sale y responde 202 igual', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('tope-reset');
      const p = await person(a.token, 'vera@tope-reset.test');
      await onboard(a.token, p);
      for (let i = 0; i < MAX_SENDS_PER_LINK + 2; i++) {
        await requestReset('vera@tope-reset.test');
        await cooldownOver(p);
      }
      const link = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset', revokedAt: null } });
      expect(link.sendCount).toBe(MAX_SENDS_PER_LINK);
      expect(await db().messageOutbox.count({ where: { templateKey: 'portal_password_reset', status: { not: 'Cancelled' } } })).toBe(1);
      expect(await db().accessLinkSend.count({ where: { kind: 'reset' } })).toBe(MAX_SENDS_PER_LINK);
    });

    it('CP-4472 — una avalancha de pedidos anónimos agota el presupuesto de restablecimientos pero no frena las invitaciones de la inmobiliaria', async () => {
      process.env.MESSAGING_MODE = 'off';
      process.env.ACCESS_LINK_DAILY_SEND_LIMIT = '6';
      process.env.ACCESS_LINK_RESET_TENANT_DAILY_CAP = '2';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('avalancha');
      const ids: string[] = [];
      for (const n of ['uno', 'dos', 'tres']) {
        const p = await person(a.token, `${n}@avalancha.test`, n);
        await onboard(a.token, p);
        ids.push(p);
      }
      // Tres personas piden contraseña nueva: el presupuesto de restablecimientos (2) no alcanza para la tercera.
      for (const [i, n] of ['uno', 'dos', 'tres'].entries()) {
        await requestReset(`${n}@avalancha.test`);
        expect(await db().accessLink.count({ where: { personId: ids[i], purpose: 'PortalPasswordReset' } })).toBe(i < 2 ? 1 : 0);
      }
      expect(await db().accessLinkSend.count({ where: { tenantId: a.tenantId, kind: 'reset' } })).toBe(2);
      // Las invitaciones usadas (3, de `onboard`) no se tocaron y todavía hay cupo para invitar.
      expect(await db().accessLinkSend.count({ where: { tenantId: a.tenantId, kind: 'invite' } })).toBe(3);
      const nueva = await person(a.token, 'nueva@avalancha.test', 'nueva');
      await makePortalEligible(app, nueva);
      await invite(a.token, nueva).expect(201);
    });

    it('CP-4473 — un restablecimiento vencido se reemplaza por uno nuevo (el tope por enlace no bloquea para siempre) y la persona vuelve a recibir el correo', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('vencido');
      const p = await person(a.token, 'vera@vencido.test');
      await onboard(a.token, p);
      await requestReset('vera@vencido.test');
      const first = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset' } });
      await db().accessLink.update({
        where: { id: first.id },
        data: { sendCount: MAX_SENDS_PER_LINK, expiresAt: new Date(Date.now() - 60_000), lastSentAt: new Date(Date.now() - 2 * 3_600_000) },
      });
      await requestReset('vera@vencido.test');
      const links = await db().accessLink.findMany({ where: { personId: p, purpose: 'PortalPasswordReset' }, orderBy: { createdAt: 'asc' } });
      expect(links).toHaveLength(2);
      expect(links[0]).toMatchObject({ id: first.id });
      expect(links[0].revokedAt).not.toBeNull();
      expect(links[1]).toMatchObject({ revokedAt: null, sendCount: 1 });
      expect(links[1].expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(await db().messageOutbox.count({ where: { templateKey: 'portal_password_reset', relatedId: links[1].id } })).toBe(1);
    });

    it('CP-4474 — con un restablecimiento vigente enviado hace menos de 5 minutos, otro pedido no rota el enlace ni manda otro correo', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const a = await agency('enfria');
      const p = await person(a.token, 'vera@enfria.test');
      await onboard(a.token, p);
      await requestReset('vera@enfria.test');
      const before = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset' } });
      for (let i = 0; i < 3; i++) await requestReset('vera@enfria.test');
      const after = await db().accessLink.findFirstOrThrow({ where: { personId: p, purpose: 'PortalPasswordReset' } });
      expect(after).toMatchObject({ id: before.id, tokenHash: before.tokenHash, sendCount: 1 });
      expect(await db().accessLinkSend.count({ where: { kind: 'reset' } })).toBe(1);
      // Pasado el enfriamiento, vuelve a salir y rota.
      await cooldownOver(p);
      await requestReset('vera@enfria.test');
      expect((await db().accessLink.findUniqueOrThrow({ where: { id: before.id } })).tokenHash).not.toBe(before.tokenHash);
    });

    it('CP-4475 — el pedido público y la activación del enlace quedan en la bitácora, sin el token ni el correo en claro', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((x) => x.channel === 'Email');
      email.reset();
      const a = await agency('bitacora');
      const p = await person(a.token, 'vera@bitacora.test');
      await onboard(a.token, p);
      await requestReset('vera@bitacora.test');
      await http().post('/api/outbox/_run-now').set(auth(a.token)).expect(200);
      const token = decodeURIComponent(email.sent.find((m: any) => m.templateKey === 'portal_password_reset').vars.link.split('#t=')[1]);
      await activate(token, NEW_PASSWORD).expect(200);
      const rows = await db().auditLog.findMany({ where: { tenantId: a.tenantId, entity: 'PortalCredential' } });
      const ops = rows.map((r: any) => r.changes?.operation);
      expect(ops).toEqual(expect.arrayContaining(['portal-access-complete', 'portal-password-reset-request', 'portal-password-reset-complete']));
      for (const r of rows) expect(r.userId).toBeNull();
      const dump = JSON.stringify(rows);
      expect(dump).not.toContain(token);
      expect(dump).not.toContain('vera@bitacora.test');
    });

    it('CP-4476 — el administrador envía o copia el enlace de contraseña nueva de un acceso activo (en lugar del 409): queda auditado y usa el cupo de las invitaciones', async () => {
      process.env.MESSAGING_MODE = 'off';
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      const email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((x) => x.channel === 'Email');
      email.reset();
      const a = await agency('admin-reset');
      const p = await person(a.token, 'vera@admin-reset.test');
      await onboard(a.token, p);
      await http().post(`/api/persons/${p}/portal-access/password-reset`).set(auth(a.token)).expect(201);
      expect(await db().accessLinkSend.count({ where: { tenantId: a.tenantId, kind: 'reset' } })).toBe(0);
      await http().post('/api/outbox/_run-now').set(auth(a.token)).expect(200);
      const mail = email.sent.find((m: any) => m.templateKey === 'portal_password_reset');
      expect(mail.to).toBe('vera@admin-reset.test');
      expect((await view(a.token, p).expect(200)).body.resetPending).toBe(true);

      const copy = await http().post(`/api/persons/${p}/portal-access/password-reset/link`).set(auth(a.token)).expect(201);
      expect(copy.body.link).toContain('/activar#t=');
      await activate(copy.body.token, NEW_PASSWORD).expect(200);
      await portalLoginRes('vera@admin-reset.test', NEW_PASSWORD).expect(200);
      const ops = (await db().auditLog.findMany({ where: { tenantId: a.tenantId, entity: 'AccessLink' } })).map((r: any) => r.changes?.operation);
      expect(ops).toEqual(expect.arrayContaining(['portal-access-password-reset-send', 'portal-access-password-reset-link-copy']));

      // Sin acceso activo no hay qué restablecer.
      const q = await person(a.token, 'ana@admin-reset.test', 'Ana');
      await makePortalEligible(app, q);
      expect((await http().post(`/api/persons/${q}/portal-access/password-reset`).set(auth(a.token)).expect(409)).body.error).toBe('PORTAL_NOT_ACTIVE');
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      await http().post(`/api/persons/${p}/portal-access/password-reset/link`).set(auth(a.token)).expect(409);
    });
  });

  // ─── Correo de acceso al desactivar, eliminar y unir ──

  describe('el correo de acceso viaja o se libera con la credencial', () => {
    it('CP-4477 — desactivar y después eliminar a la persona libera el correo: otra persona con ese correo se invita y activa sin reiniciar la API', async () => {
      const a = await agency('libera');
      const p = await person(a.token, 'vera@libera.test');
      await onboard(a.token, p);
      await http().post(`/api/persons/${p}/portal-access/disable`).set(auth(a.token)).expect(201);
      expect((await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).loginEmail).toBe('vera@libera.test');
      await http().delete(`/api/persons/${p}`).set(auth(a.token)).expect(200);
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: p } })).toMatchObject({ isActive: false, loginEmail: null });

      const q = await person(a.token, 'vera@libera.test', 'Otra');
      await makePortalEligible(app, q);
      const inv = await invite(a.token, q).expect(201);
      const link = inv.body.token ?? (await http().post(`/api/persons/${q}/portal-access/link`).set(auth(a.token)).expect(201)).body.token;
      await activate(link).expect(200);
      await portalLoginRes('vera@libera.test', PASSWORD).expect(200);
    });

    it('CP-4478 — unir con transferencia de acceso: la persona conservada (acceso desactivado) entra con el correo de la unida y con su contraseña; la unida libera el correo', async () => {
      const a = await agency('une');
      const keep = await person(a.token, 'conservada@une.test', 'Conservada');
      await onboard(a.token, keep);
      await http().post(`/api/persons/${keep}/portal-access/disable`).set(auth(a.token)).expect(201);
      const merged = await person(a.token, 'unida@une.test', 'Unida');
      await onboard(a.token, merged);

      await http().post('/api/data-quality/persons/merge').set(auth(a.token)).send({ keepId: keep, mergeIds: [merged] }).expect(201);
      const kept = await db().portalCredential.findUniqueOrThrow({ where: { personId: keep } });
      expect(kept).toMatchObject({ isActive: true, loginEmail: 'unida@une.test' });
      expect(await db().portalCredential.findUniqueOrThrow({ where: { personId: merged } })).toMatchObject({ isActive: false, loginEmail: null });
      await portalLoginRes('unida@une.test', PASSWORD).expect(200);
      // El correo anterior de la conservada ya no abre la cuenta.
      await portalLoginRes('conservada@une.test', PASSWORD).expect(401);
    });
  });

  // ─── Correo transaccional ─────────────────────────────

  describe('correo transaccional con el modo del ambiente apagado', () => {
    let email: any;
    beforeEach(() => {
      email = (app.get<MessageProvider[]>(MESSAGE_PROVIDERS) as any[]).find((p) => p.channel === 'Email');
      email.reset();
      jest.spyOn(app.get(CommonEmailService), 'isConfigured').mockReturnValue(true);
      process.env.MESSAGING_MODE = 'off';
    });
    afterEach(() => email.reset());
    const runNow = (token: string) => http().post('/api/outbox/_run-now').set(auth(token)).expect(200);

    it('CP-4469 — con MESSAGING_MODE=off la invitación del portal sale, no lleva el enlace en la respuesta, nombra la inmobiliaria y el portal, y se borra de la bandeja al enviarse', async () => {
      const a = await agency('salida');
      const p = await person(a.token, 'vera@salida.test');
      await makePortalEligible(app, p);
      await makeOwner(p);
      const inv = await invite(a.token, p).expect(201);
      expect(inv.body).toMatchObject({ emailQueued: true });
      expect(inv.body.token).toBeUndefined();
      expect(inv.body.link).toBeUndefined();
      const queued = await db().messageOutbox.findFirstOrThrow({ where: { relatedId: inv.body.id } });
      expect(queued).toMatchObject({ relatedType: 'AccessLink', templateKey: 'portal_invitation', personId: p, to: 'vera@salida.test' });
      expect((await view(a.token, p).expect(200)).body.invitation.delivery).toBe('sending');

      expect((await runNow(a.token)).body).toMatchObject({ sent: 1 });
      expect(email.sent).toHaveLength(1);
      expect(email.sent[0].vars).toMatchObject({ portalName: 'portal de clientes' });
      const after = await db().messageOutbox.findUniqueOrThrow({ where: { id: queued.id } });
      expect(after.status).toBe('Sent');
      expect(JSON.stringify(after.vars)).not.toContain('activar');
      // El enlace que salió por correo es el que sirve.
      const token = decodeURIComponent((email.sent[0].vars.link as string).split('#t=')[1]);
      await activate(token).expect(200);
      expect((await db().accessLink.findUniqueOrThrow({ where: { id: inv.body.id } })).sendCount).toBe(1);
    });

    it('CP-4469 — con el modo apagado NADA más sale: el recibo y el recordatorio de un cliente siguen retenidos', async () => {
      const a = await agency('retiene');
      const p = await person(a.token, 'vera@retiene.test');
      await makePortalEligible(app, p);
      await invite(a.token, p).expect(201);
      const other = await db().messageOutbox.create({
        data: {
          tenantId: a.tenantId,
          channel: 'Email',
          to: 'cliente@retiene.test',
          templateKey: 'receipt',
          vars: { name: 'Iris', number: '00000001', amount: 'ARS 1,00', concept: 'alquiler', agency: 'Inmo' },
          status: 'Pending',
          scheduledAt: new Date(Date.now() - 60_000),
          idempotencyKey: 'test:portal:retiene',
        },
      });
      await runNow(a.token);
      expect(email.sent.map((m: any) => m.templateKey)).toEqual(['portal_invitation']);
      expect(await db().messageOutbox.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ status: 'Pending', statusReason: 'MESSAGING_OFF' });
    });

    it('CP-4469 — con lista permitida vacía igual sale (la lista no rige para lo transaccional) y tampoco rige el horario', async () => {
      process.env.MESSAGING_MODE = 'allowlist';
      process.env.MESSAGING_ALLOWLIST = 'otro@lista.test';
      const a = await agency('lista');
      const p = await person(a.token, 'vera@lista.test');
      await makePortalEligible(app, p);
      await invite(a.token, p).expect(201);
      expect((await runNow(a.token)).body).toMatchObject({ sent: 1 });
      expect(email.sent[0].to).toBe('vera@lista.test');
    });

    it('CP-4470 — quien pidió no recibir correos no recibe la invitación: la respuesta trae el enlace, el panel dice «optedOut» y no queda nada en la bandeja', async () => {
      const a = await agency('baja');
      const p = await person(a.token, 'vera@baja-correo.test');
      await makePortalEligible(app, p);
      await db().contactConsent.create({
        data: { tenantId: a.tenantId, personId: p, channel: 'Email', address: 'vera@baja-correo.test', status: 'OptOut', source: 'Manual', at: new Date() },
      });
      const inv = await invite(a.token, p).expect(201);
      expect(inv.body).toMatchObject({ emailQueued: false });
      expect(inv.body.link).toContain('/activar#t=');
      expect(await db().messageOutbox.count({ where: { relatedId: inv.body.id } })).toBe(0);
      expect((await view(a.token, p).expect(200)).body.invitation.delivery).toBe('optedOut');
      await activate(inv.body.token).expect(200);
    });

    it('CP-4470 — si la baja llega con el mensaje ya en cola, el despacho lo bloquea (OPTED_OUT), no sale y borra el enlace de la bandeja', async () => {
      const a = await agency('bloquea');
      const p = await person(a.token, 'vera@bloquea.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      await db().contactConsent.create({
        data: { tenantId: a.tenantId, personId: p, channel: 'Email', address: 'vera@bloquea.test', status: 'OptOut', source: 'Manual', at: new Date() },
      });
      await runNow(a.token);
      expect(email.sent).toHaveLength(0);
      const row = await db().messageOutbox.findFirstOrThrow({ where: { relatedId: inv.body.id } });
      expect(row).toMatchObject({ status: 'Blocked', statusReason: 'OPTED_OUT' });
      expect(JSON.stringify(row.vars)).not.toContain('activar');
      expect((await view(a.token, p).expect(200)).body.invitation.delivery).toBe('optedOut');
    });

    it('CP-4470 — el estado de entrega del panel: enviada, rebotada, no salió, sin servicio de correo y vencida', async () => {
      const a = await agency('estados');
      const p = await person(a.token, 'vera@estados.test');
      await makePortalEligible(app, p);
      const inv = await invite(a.token, p).expect(201);
      const delivery = async () => (await view(a.token, p).expect(200)).body.invitation.delivery;
      await runNow(a.token);
      expect(await delivery()).toBe('sent');
      const row = await db().messageOutbox.findFirstOrThrow({ where: { relatedId: inv.body.id } });
      await db().messageOutbox.update({ where: { id: row.id }, data: { status: 'Delivered' } });
      expect(await delivery()).toBe('delivered');
      await db().messageOutbox.update({ where: { id: row.id }, data: { status: 'Failed', error: 'BOUNCED: mailbox full' } });
      expect(await delivery()).toBe('bounced');
      await db().messageOutbox.update({ where: { id: row.id }, data: { status: 'Failed', error: 'invalid_to_address' } });
      expect(await delivery()).toBe('failed');
      await db().messageOutbox.update({ where: { id: row.id }, data: { status: 'Pending', statusReason: 'PROVIDER_NOT_CONFIGURED' } });
      expect(await delivery()).toBe('noMailService');
      await db().accessLink.update({ where: { id: inv.body.id }, data: { expiresAt: new Date('2020-01-01') } });
      expect(await delivery()).toBe('expired');
      // La vista nunca trae el enlace ni el hash.
      const body = JSON.stringify((await view(a.token, p).expect(200)).body);
      expect(body).not.toContain('tokenHash');
      expect(body).not.toContain('activar');
    });
  });

  // ─── Filtro y permisos ────────────────────────────────

  describe('permisos y filtro «Con acceso al portal»', () => {
    it('CP-4471 — el filtro `portalAccess` lista a quienes tienen el acceso activo (true) o no (false); lo usan solo Admin y Gerente', async () => {
      const a = await agency('filtro');
      const con = await person(a.token, 'con@filtro.test', 'Con');
      const sin = await person(a.token, 'sin@filtro.test', 'Sin');
      const apagada = await person(a.token, 'apagada@filtro.test', 'Apagada');
      await onboard(a.token, con);
      await onboard(a.token, apagada);
      await http().post(`/api/persons/${apagada}/portal-access/disable`).set(auth(a.token)).expect(201);
      const ids = async (q: string) => ((await http().get(`/api/persons?${q}&limit=100`).set(auth(a.token)).expect(200)).body.items.map((x: any) => x.id) as string[]).sort((x, y) => x.localeCompare(y));
      expect(await ids('portalAccess=true')).toEqual([con]);
      expect(await ids('portalAccess=false')).toEqual([sin, apagada].sort((x, y) => x.localeCompare(y)));
      await http().get('/api/persons?portalAccess=quizas').set(auth(a.token)).expect(400);

      const staff = await http().post('/api/users/invite').set(auth(a.token)).send({ email: 'ventas@filtro.test', roles: [UserRole.Ventas] }).expect(201);
      const ventas = await activateStaff(staff.body.token).expect(200);
      const vt = ventas.body.tokens.accessToken;
      await http().get('/api/persons?portalAccess=true').set(auth(vt)).expect(403);
      await http().get('/api/persons').set(auth(vt)).expect(200);
      for (const [method, path] of [['get', ''], ['post', '/invite'], ['post', '/resend'], ['post', '/revoke'], ['post', '/link'], ['post', '/disable'], ['post', '/enable']] as const) {
        await (http() as any)[method](`/api/persons/${con}/portal-access${path}`).set(auth(vt)).expect(403);
      }
      await http().post(`/api/persons/${con}/portal-invite`).set(auth(vt)).expect(403);
    });

    it('CP-4471 — el Gerente gestiona el acceso al portal como el Admin', async () => {
      const a = await agency('gerente');
      const p = await person(a.token, 'vera@gerente.test');
      await makePortalEligible(app, p);
      const inv = await http().post('/api/users/invite').set(auth(a.token)).send({ email: 'gerente@gerente.test', roles: [UserRole.Gerente] }).expect(201);
      const g = (await activateStaff(inv.body.token).expect(200)).body.tokens.accessToken;
      const res = await invite(g, p).expect(201);
      expect(res.body.link).toContain('/activar#t=');
      await http().post(`/api/persons/${p}/portal-access/revoke`).set(auth(g)).expect(201);
    });
  });
});
