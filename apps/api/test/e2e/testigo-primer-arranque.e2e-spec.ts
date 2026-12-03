import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { KEY_CHECK_STORE, type KeyCheckStore } from '../../src/common/file-crypto/key-check.store';
import { KEY_VERSIONS_IN_USE, KeyringService, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { setupTestApp, teardownTestApp } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';

const key = createHash('sha256').update('realfy/test-key/primer-arranque').digest().toString('base64');

async function instance(env: NodeJS.ProcessEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(KeyringService)
    .useFactory({
      factory: (store: KeyCheckStore, inUse: KeyVersionsInUse) => new KeyringService(store, env, inUse),
      inject: [KEY_CHECK_STORE, KEY_VERSIONS_IN_USE],
    })
    .compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

const production = { NODE_ENV: 'production', DATA_MASTER_KEY_V1: key, DATA_MASTER_KEY_ACTIVE: '1' };

/**
 * Primer arranque de una base que venía de antes del cifrado: la migración deja
 * `piiIndexKeyVersion = 1` en las inmobiliarias, pero no hay ningún dato cifrado
 * ni testigo. Sellar el testigo es lo esperado; con datos cifrados y sin testigo
 * el arranque sigue cerrado (DEF-835).
 */
describe('Testigo de la clave en el primer arranque (e2e)', () => {
  beforeAll(async () => {
    await setupTestApp();
  });

  afterAll(async () => {
    await teardownTestApp();
  });

  let tenantId: string;

  beforeEach(async () => {
    await rawPrisma().encryptionKeyCheck.deleteMany();
    // Una inmobiliaria existente, como la que deja la migración (versión de índice 1 por defecto).
    tenantId ??= (
      await rawPrisma().tenant.create({
        data: { name: 'Inmobiliaria previa al cifrado', cuit: '30-71234567-8', province: 'CABA', timezone: 'America/Buenos_Aires' },
      })
    ).id;
  });

  it('CP-4791 con una inmobiliaria en versión 1, sin datos cifrados y sin testigos, arranca y sella el testigo', async () => {
    expect(await rawPrisma().tenant.count({ where: { piiIndexKeyVersion: 1 } })).toBeGreaterThan(0);
    expect(await rawPrisma().person.count({ where: { OR: [{ dniEnc: { not: null } }, { cuitEnc: { not: null } }] } })).toBe(0);
    const app = await instance(production);
    try {
      const health = await request(app.getHttpServer()).get('/api/health');
      expect(health.status).toBe(200);
      expect(health.body).toMatchObject({ status: 'ok', files: 'ready' });
      expect(await rawPrisma().encryptionKeyCheck.findUnique({ where: { version: 1 } })).not.toBeNull();
    } finally {
      await app.close();
    }
  });

  it('CP-4792 con un valor cifrado con la versión 1 y sin testigo sigue cerrado y no escribe testigo', async () => {
    const person = await rawPrisma().person.create({ data: { tenantId, firstName: 'Ana', lastName: 'Pérez' }, select: { id: true } });
    // Cabecera de sobre: la versión de clave va en los bytes 5 y 6.
    await rawPrisma().person.update({
      where: { id: person.id },
      data: { dniEnc: new Uint8Array([0, 0, 0, 0, 0, 0, 1, 9, 9, 9]) },
    });
    const app = await instance(production);
    try {
      const health = await request(app.getHttpServer()).get('/api/health');
      expect(health.status).toBe(503);
      expect(await rawPrisma().encryptionKeyCheck.count()).toBe(0);
    } finally {
      await app.close();
      await rawPrisma().person.delete({ where: { id: person.id } });
    }
  });

  it('CP-4793 una baja con dirección hmac: sin testigo sigue cerrado y no escribe testigo', async () => {
    const consent = await rawPrisma().contactConsent.create({
      data: { tenantId, channel: 'Email', address: `hmac:1:${'a'.repeat(64)}`, status: 'OptOut', source: 'Manual' },
    });
    const app = await instance(production);
    try {
      expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(503);
      expect(await rawPrisma().encryptionKeyCheck.count()).toBe(0);
    } finally {
      await app.close();
      await rawPrisma().contactConsent.delete({ where: { id: consent.id } });
    }
  });

  it('CP-4794 un valor de índice ciego de una persona sin testigo sigue cerrado', async () => {
    const person = await rawPrisma().person.create({ data: { tenantId, firstName: 'Beto', lastName: 'Gómez', dniBidx: 'b'.repeat(64) }, select: { id: true } });
    const app = await instance(production);
    try {
      expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(503);
      expect(await rawPrisma().encryptionKeyCheck.count()).toBe(0);
    } finally {
      await app.close();
      await rawPrisma().person.delete({ where: { id: person.id } });
    }
  });
});
