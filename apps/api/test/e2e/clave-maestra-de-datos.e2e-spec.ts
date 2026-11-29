import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { FileCryptoService } from '../../src/common/file-crypto/file-crypto.service';
import { KEY_CHECK_STORE, type KeyCheckStore } from '../../src/common/file-crypto/key-check.store';
import { DEVELOPMENT_MASTER_KEY, Keyring, canaryMatches } from '../../src/common/file-crypto/keyring';
import { KeyringService } from '../../src/common/file-crypto/keyring.service';
import { setupTestApp, teardownTestApp } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';

/**
 * Arranque real con la base de las pruebas (ADR-0021): con NODE_ENV=test la API
 * usa la clave de desarrollo, escribe su testigo y el chequeo de salud queda en
 * `ready`. Una segunda instancia con otra clave contra la misma base detecta que
 * no coincide y responde 503 en la salud, sin dejar de atender el resto.
 */
describe('CP-1725 — clave maestra de datos al arrancar (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = (await setupTestApp()).app;
  });

  afterAll(async () => {
    await teardownTestApp();
  });

  it('la salud informa la clave lista y el testigo de la versión 1 abre con la clave de desarrollo', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'connected', files: 'ready' });

    const row = await rawPrisma().encryptionKeyCheck.findUnique({ where: { version: 1 } });
    expect(row).not.toBeNull();
    const keyring = new Keyring(new Map([[1, Buffer.from(DEVELOPMENT_MASTER_KEY)]]), 1);
    expect(canaryMatches(keyring, 1, Buffer.from(row!.canary))).toBe(true);
    keyring.destroy();
  });

  it('el servicio de la aplicación cifra y abre con la clave verificada', async () => {
    const files = app.get(FileCryptoService);
    const ctx = { tenantId: 't', fileId: 'f', purpose: 'PersonDocument', variant: 'Original', ownerType: 'Person', ownerId: 'p' };
    const sealed = await files.seal(Buffer.from('contenido de prueba'), ctx);
    expect((await files.open(sealed.object, sealed.envelope, ctx)).toString()).toBe('contenido de prueba');
  });

  it('otra clave contra la misma base: salud 503 key-mismatch, archivos cerrados y el resto de la API atiende', async () => {
    const before = await rawPrisma().encryptionKeyCheck.findMany();
    const wrongKey = Buffer.from('test-only:otra-clave-de-ambiente', 'ascii').toString('base64');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(KeyringService)
      .useFactory({
        factory: (store: KeyCheckStore) =>
          new KeyringService(store, { NODE_ENV: 'production', DATA_MASTER_KEY_V1: wrongKey, DATA_MASTER_KEY_ACTIVE: '1' }),
        inject: [KEY_CHECK_STORE],
      })
      .compile();
    const other = moduleRef.createNestApplication();
    other.setGlobalPrefix('api');
    await other.init();
    try {
      const health = await request(other.getHttpServer()).get('/api/health');
      expect(health.status).toBe(503);
      expect(health.body).toMatchObject({ status: 'degraded', db: 'connected', files: 'key-mismatch' });
      expect(JSON.stringify(health.body)).not.toContain(wrongKey);

      const ctx = { tenantId: 't', fileId: 'f', purpose: 'PersonDocument', variant: 'Original', ownerType: 'Person', ownerId: 'p' };
      await expect(other.get(FileCryptoService).seal(Buffer.from('x'), ctx)).rejects.toMatchObject({ reason: 'key-mismatch' });

      // El resto de la API sigue respondiendo: un pedido sin sesión recibe 401, no un error de arranque.
      const contracts = await request(other.getHttpServer()).get('/api/contracts');
      expect(contracts.status).toBe(401);

      // La instancia equivocada no tocó el testigo bueno.
      expect(await rawPrisma().encryptionKeyCheck.findMany()).toEqual(before);
    } finally {
      await other.close();
    }
  });
});
