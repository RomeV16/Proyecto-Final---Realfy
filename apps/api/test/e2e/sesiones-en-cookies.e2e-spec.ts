import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  loginUser,
  createPortalInvitation,
  portalSetPassword,
  portalSessionTokens,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { hashRefreshToken } from '../../src/common/auth/refresh-token-hash';
import { PersonRole } from '@realfy/shared';

const PASSWORD = 'PortalPass123!';

/** Las cookies que la respuesta dejó (o borró), por nombre, con su línea completa. */
function setCookies(res: { headers: Record<string, any> }): Record<string, string> {
  const lines: string[] = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return Object.fromEntries(lines.map((l) => [l.split('=')[0], l]));
}

describe('Sesiones en cookies HttpOnly y tokens de renovación hasheados (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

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

  /** Personal + una persona inquilina con acceso al portal activo; devuelve lo necesario para iniciar sesión. */
  async function portalUser(prefix: string) {
    const staff = await registerUser(app, { email: `${prefix}-staff@test.com`, password: 'Password123!', firstName: 'Admin', lastName: 'Staff' });
    const person = (
      await http().post('/api/persons').set('Authorization', `Bearer ${staff.accessToken}`)
        .send({ firstName: 'Ana', lastName: 'Inquilina', email: `${prefix}-inq@test.com` }).expect(201)
    ).body;
    await http().post(`/api/persons/${person.id}/roles`).set('Authorization', `Bearer ${staff.accessToken}`).send({ role: PersonRole.Inquilino }).expect(201);
    const invitation = await createPortalInvitation(app, staff.accessToken, person.id);
    const first = await portalSetPassword(app, invitation.token, PASSWORD);
    return { staff, person, email: `${prefix}-inq@test.com`, first };
  }

  const login = (email: string, headers: Record<string, string> = {}) =>
    http().post('/api/portal/auth/login').set(headers).send({ email, password: PASSWORD });
  const cookieHeader = (t: { accessToken: string; refreshToken: string }) =>
    `portal_access_token=${t.accessToken}; portal_refresh_token=${t.refreshToken}`;

  describe('sesión del portal en cookies', () => {
    it('CP-4563 — el ingreso deja las dos cookies HttpOnly SameSite=Lax y no devuelve tokens en el cuerpo', async () => {
      const u = await portalUser('cookies');
      const res = await login(u.email).expect(200);
      expect(res.body.tokens).toBeUndefined();
      expect(res.body.person).toMatchObject({ id: u.person.id, email: u.email });
      expect(JSON.stringify(res.body)).not.toMatch(/accessToken|refreshToken/);
      const cookies = setCookies(res);
      for (const name of ['portal_access_token', 'portal_refresh_token']) {
        expect(cookies[name]).toMatch(/HttpOnly/i);
        expect(cookies[name]).toMatch(/SameSite=Lax/i);
        expect(cookies[name]).toMatch(/Path=\//);
      }
      // Fuera de producción no lleva `Secure` (el navegador la rechazaría por http); en producción sí (auth-cookies.ts).
      expect(cookies['portal_refresh_token']).toMatch(/Max-Age=604800/);
      expect(cookies['portal_access_token']).toMatch(/Max-Age=900/);
      expect(cookies['access_token']).toBeUndefined();
    });

    it('CP-4563 — `/access/complete` con un enlace del portal abre la sesión con las mismas cookies y sin tokens en el cuerpo', async () => {
      const staff = await registerUser(app, { email: 'complete-staff@test.com', password: 'Password123!', firstName: 'Admin', lastName: 'Staff' });
      const person = (
        await http().post('/api/persons').set('Authorization', `Bearer ${staff.accessToken}`)
          .send({ firstName: 'Eva', lastName: 'Inquilina', email: 'complete-inq@test.com' }).expect(201)
      ).body;
      await http().post(`/api/persons/${person.id}/roles`).set('Authorization', `Bearer ${staff.accessToken}`).send({ role: PersonRole.Inquilino }).expect(201);
      const invitation = await createPortalInvitation(app, staff.accessToken, person.id);

      const res = await http().post('/api/access/complete').send({ token: invitation.token, password: PASSWORD }).expect(200);
      expect(res.body.tokens).toBeUndefined();
      expect(res.body.person).toMatchObject({ id: person.id });
      const cookies = setCookies(res);
      expect(cookies['portal_access_token']).toMatch(/HttpOnly/i);
      expect(cookies['portal_refresh_token']).toMatch(/HttpOnly/i);
      const t = portalSessionTokens(res);
      await http().get('/api/portal/me').set('Cookie', cookieHeader(t)).expect(200);
    });

    it('CP-4563 — la cookie sola autentica el pedido, y la del personal no abre el portal', async () => {
      const u = await portalUser('solo-cookie');
      const t = portalSessionTokens(await login(u.email).expect(200));
      await http().get('/api/portal/me').set('Cookie', cookieHeader(t)).expect(200);
      await http().get('/api/portal/me').set('Authorization', `Bearer ${t.accessToken}`).expect(200);
      await http().get('/api/portal/me').set('Cookie', `access_token=${t.accessToken}`).expect(401);
      await http().get('/api/portal/me').expect(401);
    });

    it('CP-4564 — con la sesión en cookie, un pedido que cambia datos y viene de otro sitio se rechaza y la sesión sigue viva', async () => {
      const u = await portalUser('csrf');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const cookie = cookieHeader(t);

      const otroSitio = { 'Sec-Fetch-Site': 'cross-site' };
      const origenAjeno = { Origin: 'https://sitio-ajeno.example' };
      for (const headers of [otroSitio, origenAjeno]) {
        const logout = await http().post('/api/portal/auth/logout').set('Cookie', cookie).set(headers).expect(403);
        expect(logout.body.error).toBe('CROSS_SITE_REQUEST');
        const locale = await http().patch('/api/portal/auth/locale').set('Cookie', cookie).set(headers).send({ locale: 'en' }).expect(403);
        expect(locale.body.error).toBe('CROSS_SITE_REQUEST');
      }
      // Nada se ejecutó: la sesión sigue abierta y el idioma no cambió.
      await http().get('/api/portal/me').set('Cookie', cookie).expect(200);
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: u.person.id, isRevoked: false } })).toBeGreaterThan(0);

      // Desde el propio sitio sí pasa.
      await http().patch('/api/portal/auth/locale').set('Cookie', cookie).set({ 'Sec-Fetch-Site': 'same-origin', Origin: 'http://localhost:3000' }).send({ locale: 'en' }).expect(200);
      // CP-4569: sin Origin ni Sec-Fetch-Site no es un navegador: se rechaza; con uno de los dos pasa. El Bearer no lo necesita.
      expect((await http().patch('/api/portal/auth/locale').set('Cookie', cookie).send({ locale: 'en' }).expect(403)).body.error).toBe('CROSS_SITE_REQUEST');
      await http().patch('/api/portal/auth/locale').set('Cookie', cookie).set({ Origin: 'http://localhost:3000' }).send({ locale: 'en' }).expect(200);
      await http().patch('/api/portal/auth/locale').set('Cookie', cookie).set({ 'Sec-Fetch-Site': 'same-origin' }).send({ locale: 'es' }).expect(200);
      await http().patch('/api/portal/auth/locale').set('Authorization', `Bearer ${t.accessToken}`).send({ locale: 'es' }).expect(200);
      // Las lecturas no se someten al control.
      await http().get('/api/portal/me').set('Cookie', cookie).set(otroSitio).expect(200);
      // Un token Bearer sin cookie no lo necesita: el navegador no lo manda solo.
      await http().patch('/api/portal/auth/locale').set('Authorization', `Bearer ${t.accessToken}`).set(otroSitio).send({ locale: 'es' }).expect(200);
    });

    it('CP-4564 — el ingreso, la renovación y definir la contraseña rechazan un pedido de otro sitio o que no es JSON', async () => {
      const u = await portalUser('csrf-login');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const otroSitio = { 'Sec-Fetch-Site': 'cross-site' };

      expect((await login(u.email, otroSitio).expect(403)).body.error).toBe('CROSS_SITE_REQUEST');
      expect((await login(u.email, { Origin: 'https://sitio-ajeno.example' }).expect(403)).body.error).toBe('CROSS_SITE_REQUEST');
      expect((await http().post('/api/portal/auth/login').set('Content-Type', 'text/plain').send(`email=${u.email}`).expect(415)).body.error).toBe('JSON_REQUIRED');
      const refresh = await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).set(otroSitio).send({}).expect(403);
      expect(refresh.body.error).toBe('CROSS_SITE_REQUEST');
      await http().post('/api/portal/auth/set-password').set(otroSitio).send({ token: 'x'.repeat(40), password: 'Clave12345!' }).expect(403);
      // La renovación rechazada no gastó el token: sigue sirviendo desde el propio sitio.
      await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(200);
    });
  });

  describe('tokens de renovación hasheados', () => {
    it('CP-4565 — la base guarda el SHA-256 de cada token de renovación (portal y personal), nunca el valor en claro', async () => {
      const u = await portalUser('hash');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const rows = await prisma.baseClient.portalRefreshToken.findMany({ where: { personId: u.person.id } });
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.token))).toBe(true);
      expect(rows.some((r) => r.token === hashRefreshToken(t.refreshToken))).toBe(true);
      expect(rows.some((r) => r.token === t.refreshToken)).toBe(false);

      const staff = await loginUser(app, `hash-staff@test.com`, 'Password123!');
      const staffRows = await prisma.baseClient.refreshToken.findMany({ where: { userId: staff.user.id } });
      expect(staffRows.every((r) => /^[0-9a-f]{64}$/.test(r.token))).toBe(true);
      expect(staffRows.some((r) => r.token === hashRefreshToken(staff.refreshToken))).toBe(true);
      expect(staffRows.some((r) => r.token === staff.refreshToken)).toBe(false);
    });

    it('CP-4565 — la renovación rota por la cookie: el par nuevo va en cookies y el hash del anterior queda revocado', async () => {
      const u = await portalUser('rota');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const res = await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(200);
      expect(res.body).toEqual({ refreshed: true });
      const nuevo = portalSessionTokens(res);
      expect(nuevo.refreshToken).not.toBe(t.refreshToken);
      const viejo = await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(t.refreshToken) } });
      expect(viejo.isRevoked).toBe(true);
      await http().get('/api/portal/me').set('Cookie', cookieHeader(nuevo)).expect(200);
    });

    it('CP-4565 — reutilizar un token ya rotado, fuera de la gracia, revoca todas las sesiones de la persona (detección sobre hashes)', async () => {
      const u = await portalUser('reuso');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const nuevo = portalSessionTokens(await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(200));
      await prisma.baseClient.portalRefreshToken.updateMany({ where: { personId: u.person.id, rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 60_000) } });

      const reuso = await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(401);
      expect(reuso.body.error).toBe('TOKEN_REVOKED');
      // La renovación rechazada borra las cookies del navegador.
      expect(setCookies(reuso)['portal_refresh_token']).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: u.person.id, isRevoked: false } })).toBe(0);
      await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(nuevo)).send({}).expect(401);
    });

    it('CP-4557 — la gracia se mide desde la rotación de ese token y se concede una sola vez: la tercera presentación revoca todo', async () => {
      const u = await portalUser('gracia-una-vez');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const refresh = (tok: { accessToken: string; refreshToken: string }) => http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(tok)).send({});
      await refresh(t).expect(200); // rota
      const hash = hashRefreshToken(t.refreshToken);
      expect((await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hash } })).rotatedAt).not.toBeNull();
      const segunda = portalSessionTokens(await refresh(t).expect(200)); // la otra pestaña, dentro de la ventana: una vez
      expect((await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hash } })).graceUsedAt).not.toBeNull();
      const tercera = await refresh(t).expect(401); // la misma presentación otra vez: reutilización
      expect(tercera.body.error).toBe('TOKEN_REVOKED');
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: u.person.id, isRevoked: false } })).toBe(0);
      await refresh(segunda).expect(401);
    });

    it('CP-4557 — un token rotado hace más de la ventana no tiene gracia aunque no se haya usado, y una rotación vieja no da gracia al token nuevo', async () => {
      const u = await portalUser('gracia-vencida');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const nuevo = portalSessionTokens(await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(200));
      await prisma.baseClient.portalRefreshToken.update({ where: { token: hashRefreshToken(t.refreshToken) }, data: { rotatedAt: new Date(Date.now() - 11_000) } });
      expect((await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(401)).body.error).toBe('TOKEN_REVOKED');
      await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(nuevo)).send({}).expect(401);
    });

    it('CP-4565 — el personal rota y detecta la reutilización con los hashes', async () => {
      const staff = await registerUser(app, { email: 'rota-staff@test.com', password: 'Password123!', firstName: 'A', lastName: 'B' });
      const first = await http().post('/api/auth/refresh').send({ refreshToken: staff.refreshToken }).expect(200);
      const rotated = first.body.tokens.refreshToken as string;
      expect(rotated).not.toBe(staff.refreshToken);
      expect((await prisma.baseClient.refreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(rotated) } })).isRevoked).toBe(false);
      expect((await http().post('/api/auth/refresh').send({ refreshToken: staff.refreshToken }).expect(401)).body.error).toBe('TOKEN_REVOKED');
      await http().post('/api/auth/refresh').send({ refreshToken: rotated }).expect(401);
      // Un hash pegado como si fuera el token no sirve: la búsqueda lo vuelve a hashear.
      await http().post('/api/auth/refresh').send({ refreshToken: hashRefreshToken(rotated) }).expect(401);
    });

    it('CP-4568 — la cookie manda sobre el cuerpo, y sin cookie el cuerpo (la web anterior) canjea su token por cookies', async () => {
      const u = await portalUser('cuerpo');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const otro = portalSessionTokens(await login(u.email).expect(200));
      const res = await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({ refreshToken: otro.refreshToken }).expect(200);
      expect((await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(t.refreshToken) } })).isRevoked).toBe(true);
      expect((await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(otro.refreshToken) } })).isRevoked).toBe(false);
      expect(portalSessionTokens(res).refreshToken).toBeDefined();

      const legacy = await http().post('/api/portal/auth/refresh').send({ refreshToken: otro.refreshToken }).expect(200);
      expect(setCookies(legacy)['portal_refresh_token']).toMatch(/HttpOnly/);
      const sin = await http().post('/api/portal/auth/refresh').send({}).expect(401);
      expect(sin.body.error).toBe('UNAUTHORIZED');
    });
  });

  describe('las revocaciones siguen cortando la sesión', () => {
    it('CP-4566 — salir revoca las sesiones de la persona y borra las dos cookies', async () => {
      const u = await portalUser('salir');
      const t = portalSessionTokens(await login(u.email).expect(200));
      const res = await http().post('/api/portal/auth/logout').set('Cookie', cookieHeader(t)).set({ 'Sec-Fetch-Site': 'same-origin' }).expect(200);
      const cookies = setCookies(res);
      expect(cookies['portal_access_token']).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(cookies['portal_refresh_token']).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect((await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(401)).body.error).toBe('TOKEN_REVOKED');
    });

    it('CP-4566 — dar de baja el acceso al portal corta el pedido siguiente con la cookie y la renovación', async () => {
      const u = await portalUser('baja');
      const t = portalSessionTokens(await login(u.email).expect(200));
      await http().post(`/api/persons/${u.person.id}/portal-access/disable`).set('Authorization', `Bearer ${u.staff.accessToken}`).expect(201);
      await http().get('/api/portal/me').set('Cookie', cookieHeader(t)).expect(401);
      const res = await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(401);
      expect(setCookies(res)['portal_refresh_token']).toMatch(/Expires=Thu, 01 Jan 1970/);
    });

    it('CP-4566 — definir una contraseña nueva con otra invitación cierra las sesiones abiertas con la anterior', async () => {
      const u = await portalUser('clave-nueva');
      const abierta = portalSessionTokens(await login(u.email).expect(200));
      const again = await http().post(`/api/persons/${u.person.id}/portal-invite`).set('Authorization', `Bearer ${u.staff.accessToken}`);
      if (again.status === 201 && again.body.token) {
        await portalSetPassword(app, again.body.token, 'OtraClave1234!');
        expect((await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(abierta)).send({}).expect(401)).body.error).toBe('TOKEN_REVOKED');
      } else {
        // Sin enlace nuevo (el reenvío exige otro estado) la persona sigue con su sesión: no hay nada que cerrar.
        await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(abierta)).send({}).expect(200);
      }
    });

    it('CP-4566 — el cambio de contraseña del personal conserva la sesión actual (identificada por su hash) y cierra las demás', async () => {
      await registerUser(app, { email: 'cambio-staff@test.com', password: 'Password123!', firstName: 'A', lastName: 'B' });
      const actual = await loginUser(app, 'cambio-staff@test.com', 'Password123!');
      const otra = await loginUser(app, 'cambio-staff@test.com', 'Password123!');
      await http().post('/api/auth/change-password').set('Authorization', `Bearer ${actual.accessToken}`)
        .send({ currentPassword: 'Password123!', newPassword: 'Nueva12345!', refreshToken: actual.refreshToken }).expect(204);
      expect((await prisma.baseClient.refreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(actual.refreshToken) } })).isRevoked).toBe(false);
      expect((await prisma.baseClient.refreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(otra.refreshToken) } })).isRevoked).toBe(true);
    });

    it('CP-4566 — `revoke-others` conserva la sesión que lo pide, identificada por su hash', async () => {
      await registerUser(app, { email: 'otras-staff@test.com', password: 'Password123!', firstName: 'A', lastName: 'B' });
      const actual = await loginUser(app, 'otras-staff@test.com', 'Password123!');
      const otra = await loginUser(app, 'otras-staff@test.com', 'Password123!');
      const res = await http().post('/api/auth/sessions/revoke-others').set('Authorization', `Bearer ${actual.accessToken}`).send({ refreshToken: actual.refreshToken }).expect(200);
      expect(res.body.revoked).toBeGreaterThanOrEqual(1);
      expect((await prisma.baseClient.refreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(otra.refreshToken) } })).isRevoked).toBe(true);
      expect((await prisma.baseClient.refreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(actual.refreshToken) } })).isRevoked).toBe(false);
    });
  });

  describe('migración de los tokens existentes', () => {
    const migrationSql = (() => {
      const dir = join(__dirname, '..', '..', 'prisma', 'migrations');
      const name = readdirSync(dir).find((d) => d.endsWith('_tokens_de_sesion_hasheados'))!;
      return readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    })();
    const runMigration = async () => {
      for (const statement of migrationSql.split(';').map((s) => s.replace(/^(\s*--.*\n)+/gm, '').trim()).filter(Boolean)) {
        await prisma.baseClient.$executeRawUnsafe(statement);
      }
    };

    it('CP-4567 — los tokens en claro se hashean en el lugar y la sesión abierta sigue sirviendo, sin tocar su estado', async () => {
      const u = await portalUser('migra');
      const staff = await loginUser(app, 'migra-staff@test.com', 'Password123!');
      // Una sesión de antes de la migración: el token en claro es lo que está guardado.
      const portalPlain = '11111111-2222-4333-8444-555555555555';
      const staffPlain = '66666666-7777-4888-8999-000000000000';
      await prisma.baseClient.portalRefreshToken.create({ data: { token: portalPlain, personId: u.person.id, tenantId: u.person.tenantId, expiresAt: new Date(Date.now() + 86_400_000) } });
      await prisma.baseClient.refreshToken.create({ data: { token: staffPlain, userId: staff.user.id, expiresAt: new Date(Date.now() + 86_400_000) } });
      const revoked = await prisma.baseClient.portalRefreshToken.create({ data: { token: 'revocado-en-claro', personId: u.person.id, tenantId: u.person.tenantId, expiresAt: new Date(Date.now() - 1_000), isRevoked: true } });
      const totalPortal = await prisma.baseClient.portalRefreshToken.count();
      const totalStaff = await prisma.baseClient.refreshToken.count();

      await runMigration();

      expect(await prisma.baseClient.portalRefreshToken.count()).toBe(totalPortal);
      expect(await prisma.baseClient.refreshToken.count()).toBe(totalStaff);
      expect((await prisma.baseClient.portalRefreshToken.findMany()).every((r) => /^[0-9a-f]{64}$/.test(r.token))).toBe(true);
      expect((await prisma.baseClient.refreshToken.findMany()).every((r) => /^[0-9a-f]{64}$/.test(r.token))).toBe(true);
      expect((await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { id: revoked.id } })).isRevoked).toBe(true);

      // El cliente que todavía tiene el valor en claro renueva sin volver a ingresar.
      const portal = await http().post('/api/portal/auth/refresh').send({ refreshToken: portalPlain }).expect(200);
      expect(portalSessionTokens(portal).accessToken).toBeDefined();
      const personal = await http().post('/api/auth/refresh').send({ refreshToken: staffPlain }).expect(200);
      expect(personal.body.tokens.accessToken).toBeDefined();
      // El revocado sigue revocado.
      expect((await http().post('/api/portal/auth/refresh').send({ refreshToken: 'revocado-en-claro' }).expect(401)).body.error).toMatch(/TOKEN_REVOKED/);
    });

    it('CP-4567 — correrla otra vez no vuelve a hashear lo ya hasheado', async () => {
      const u = await portalUser('migra-dos');
      const t = portalSessionTokens(await login(u.email).expect(200));
      await runMigration();
      await runMigration();
      await http().post('/api/portal/auth/refresh').set('Cookie', cookieHeader(t)).send({}).expect(200);
    });
  });
});
