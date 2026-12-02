import { INestApplication } from '@nestjs/common';
import request from 'supertest';

// Valores chicos antes de levantar la aplicación: el módulo lee el ambiente al crearse.
process.env.MAX_CONCURRENT_REQUESTS = '2';
process.env.MAX_QUEUED_REQUESTS = '1';
process.env.QUEUE_WAIT_MS = '5000';
process.env.RETRY_AFTER_SECONDS = '4';

import { setupTestApp, teardownTestApp, registerUser } from '../helpers/test-utils';
import { LoadShield } from '../../src/common/load-shield/load-shield';

/**
 * CP-4122: la protección contra la saturación (DEF-727) está montada en la aplicación real. Con los lugares
 * ocupados y la cola llena, un pedido de negocio recibe 503 `SERVER_BUSY` con `Retry-After`, la salud responde
 * igual, y al liberarse un lugar todo vuelve a funcionar.
 */
describe('Protección contra la saturación (e2e)', () => {
  let app: INestApplication;
  let shield: LoadShield;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    shield = app.get(LoadShield);
  });

  afterAll(async () => {
    await teardownTestApp();
  });

  it('CP-4122 — cola llena: 503 SERVER_BUSY con Retry-After; la salud pasa; al liberar, vuelve a responder', async () => {
    const http = () => request(app.getHttpServer());
    const admin = await registerUser(app, {
      email: `sat-${Date.now()}@test.com`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Saturacion',
    });
    const token = admin.accessToken;
    expect((await http().get('/api/properties').set('Authorization', `Bearer ${token}`)).status).toBe(200);

    // Dos lugares ocupados y uno en cola: el siguiente se rechaza.
    const a = await shield.acquire();
    const b = await shield.acquire();
    const queued = shield.acquire();
    expect(shield.queued).toBe(1);

    const busy = await http().get('/api/properties').set('Authorization', `Bearer ${token}`);
    expect(busy.status).toBe(503);
    expect(busy.headers['retry-after']).toBe('4');
    expect(busy.body).toMatchObject({ statusCode: 503, errorCode: 'SERVER_BUSY', error: 'SERVER_BUSY' });
    expect(typeof busy.body.correlationId).toBe('string');

    const login = await http().post('/api/auth/login').send({ email: 'nadie@test.com', password: 'x' });
    expect(login.status).toBe(503);

    const health = await http().get('/api/health');
    expect([200, 503]).toContain(health.status);
    expect(health.body.errorCode).not.toBe('SERVER_BUSY');

    a!();
    const c = await queued;
    b!();
    c!();
    expect(shield.inFlight).toBe(0);
    expect((await http().get('/api/properties').set('Authorization', `Bearer ${token}`)).status).toBe(200);
  });
});
