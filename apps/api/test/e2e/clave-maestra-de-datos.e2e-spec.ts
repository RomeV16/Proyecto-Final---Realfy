import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import type { FileRef } from '../../src/common/file-crypto/file-crypto.service';
import { FileCryptoService } from '../../src/common/file-crypto/file-crypto.service';
import { KEY_CHECK_STORE, type KeyCheckStore } from '../../src/common/file-crypto/key-check.store';
import { DEVELOPMENT_MASTER_KEY, Keyring, canaryMatches } from '../../src/common/file-crypto/keyring';
import { KEY_VERSIONS_IN_USE, KeyringService, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { setupTestApp, teardownTestApp } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';

const ref: FileRef = { fileId: 'f', purpose: 'PersonDocument', variant: 'Original', ownerType: 'Person', ownerId: 'p' };

/** Clave de prueba evidente, derivada de una etiqueta: pasa la validación de formato. */
const testKey = (label: string) => createHash('sha256').update(`realfy/test-key/${label}`).digest().toString('base64');

/** Una segunda instancia de la API, contra la misma base, con otra configuración de clave. */
async function otherInstance(env: NodeJS.ProcessEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(KeyringService)
    .useFactory({
      factory: (store: KeyCheckStore, inUse: KeyVersionsInUse) => new KeyringService(store, env, inUse),
      inject: [KEY_CHECK_STORE, KEY_VERSIONS_IN_USE],
    })
    .compile();
  const other = moduleRef.createNestApplication();
  other.setGlobalPrefix('api');
  await other.init();
  return other;
}

/**
 * Arranque real con la base de las pruebas (ADR-0021): con NODE_ENV=test la API
 * usa la clave de desarrollo, escribe su testigo y el chequeo de salud queda
 * listo. Otras instancias con otra clave contra la misma base detectan que no
 * coincide, responden 503 en la salud sin publicar el motivo, no escriben ningún
 * testigo y no dejan de atender el resto.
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
    // El campo Bytes llega como Uint8Array y se acepta sin convertir.
    expect(canaryMatches(keyring, 1, row!.canary)).toBe(true);
    keyring.destroy();
  });

  it('el servicio de la aplicación cifra y abre con la clave verificada', async () => {
    const files = app.get(FileCryptoService).forTenantWithoutRequest('t');
    const sealed = await files.seal(Buffer.from('contenido de prueba'), ref);
    expect((await files.open(new Uint8Array(sealed.object), new Uint8Array(sealed.envelope), ref)).toString()).toBe(
      'contenido de prueba',
    );
  });

  it('otra clave en la versión 1: salud 503 sin el motivo, archivos cerrados y el resto de la API atiende', async () => {
    const before = await rawPrisma().encryptionKeyCheck.findMany();
    const wrongKey = testKey('otra-clave-de-ambiente');
    const other = await otherInstance({ NODE_ENV: 'production', DATA_MASTER_KEY_V1: wrongKey, DATA_MASTER_KEY_ACTIVE: '1' });
    try {
      const health = await request(other.getHttpServer()).get('/api/health');
      expect(health.status).toBe(503);
      expect(health.body).toMatchObject({ status: 'degraded', db: 'connected', files: 'unavailable' });
      expect(JSON.stringify(health.body)).not.toContain(wrongKey);
      expect(JSON.stringify(health.body)).not.toContain('mismatch');

      await expect(other.get(FileCryptoService).forTenantWithoutRequest('t').seal(Buffer.from('x'), ref)).rejects.toMatchObject({
        reason: 'key-mismatch',
      });

      // El resto de la API sigue respondiendo: un pedido sin sesión recibe 401, no un error de arranque.
      const contracts = await request(other.getHttpServer()).get('/api/contracts');
      expect(contracts.status).toBe(401);

      expect(await rawPrisma().encryptionKeyCheck.findMany()).toEqual(before);
    } finally {
      await other.close();
    }
  });

  it('versión 1 equivocada y una 2 nueva como activa: no se guarda el testigo de la 2', async () => {
    const other = await otherInstance({
      NODE_ENV: 'production',
      DATA_MASTER_KEY_V1: testKey('otra-clave-de-ambiente'),
      DATA_MASTER_KEY_V2: testKey('version-2-nueva'),
      DATA_MASTER_KEY_ACTIVE: '2',
    });
    try {
      expect((await request(other.getHttpServer()).get('/api/health')).status).toBe(503);
      expect(await rawPrisma().encryptionKeyCheck.findUnique({ where: { version: 2 } })).toBeNull();
    } finally {
      await other.close();
    }
  });
});
