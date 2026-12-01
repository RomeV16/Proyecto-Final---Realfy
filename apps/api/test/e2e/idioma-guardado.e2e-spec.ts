import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  loginUser,
  createPortalInvitation,
  portalSetPassword,
  portalLogin,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';

/** Idioma de la interfaz guardado en la cuenta, del personal y del inquilino (CP-3483 a CP-3487). */
describe('Idioma guardado por usuario (e2e)', () => {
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

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const PASSWORD = 'Password123!';

  async function admin(email = 'idioma@test.com') {
    return registerUser(app, { email, password: PASSWORD, firstName: 'Ada', lastName: 'Admin' });
  }

  it('CP-3483: una cuenta nueva nace en español y el ingreso devuelve su idioma', async () => {
    const a = await admin();
    expect(a.user.locale).toBe('es');
    const login = await loginUser(app, 'idioma@test.com', PASSWORD);
    expect(login.user.locale).toBe('es');
  });

  it('CP-3484: elegir inglés lo guarda en la cuenta y el próximo ingreso, desde cualquier dispositivo, lo devuelve', async () => {
    const a = await admin();
    const res = await http().patch('/api/auth/locale').set(as(a.accessToken)).send({ locale: 'en' }).expect(200);
    expect(res.body).toEqual({ locale: 'en' });
    const otroDispositivo = await loginUser(app, 'idioma@test.com', PASSWORD);
    expect(otroDispositivo.user.locale).toBe('en');
    await http().patch('/api/auth/locale').set(as(a.accessToken)).send({ locale: 'es' }).expect(200);
    expect((await loginUser(app, 'idioma@test.com', PASSWORD)).user.locale).toBe('es');
  });

  it('CP-3485: un idioma que la aplicación no tiene se rechaza y no cambia nada; sin sesión no se guarda', async () => {
    const a = await admin();
    for (const locale of ['fr', '', 'EN', null, 5]) {
      await http().patch('/api/auth/locale').set(as(a.accessToken)).send({ locale }).expect(400);
    }
    await http().patch('/api/auth/locale').set(as(a.accessToken)).send({}).expect(400);
    await http().patch('/api/auth/locale').send({ locale: 'en' }).expect(401);
    expect((await loginUser(app, 'idioma@test.com', PASSWORD)).user.locale).toBe('es');
  });

  it('CP-3486: cada persona guarda el suyo: elegir inglés no toca a otro usuario', async () => {
    const a = await admin();
    const otro = await admin('otro-idioma@test.com');
    await http().patch('/api/auth/locale').set(as(a.accessToken)).send({ locale: 'en' }).expect(200);
    expect((await loginUser(app, 'otro-idioma@test.com', PASSWORD)).user.locale).toBe('es');
    expect(otro.user.locale).toBe('es');
  });

  it('CP-3487: el inquilino con acceso al portal guarda su propio idioma y el ingreso lo devuelve', async () => {
    const staff = await admin();
    const persona = await http()
      .post('/api/persons')
      .set(as(staff.accessToken))
      .send({ firstName: 'Ines', lastName: 'Inquilina', email: 'ines-idioma@test.com' })
      .expect(201);
    const invitacion = await createPortalInvitation(app, staff.accessToken, persona.body.id);
    await portalSetPassword(app, invitacion.token, 'PortalPass123!');
    const ingreso = await portalLogin(app, 'ines-idioma@test.com', 'PortalPass123!');
    expect(ingreso.person.locale).toBe('es');

    await http().patch('/api/portal/auth/locale').set(as(staff.accessToken)).send({ locale: 'en' }).expect(401);
    await http().patch('/api/portal/auth/locale').set(as(ingreso.tokens.accessToken)).send({ locale: 'fr' }).expect(400);
    await http().patch('/api/portal/auth/locale').set(as(ingreso.tokens.accessToken)).send({ locale: 'en' }).expect(200);
    expect((await portalLogin(app, 'ines-idioma@test.com', 'PortalPass123!')).person.locale).toBe('en');
    // El personal no cambió.
    expect((await loginUser(app, 'idioma@test.com', PASSWORD)).user.locale).toBe('es');
  });
});
