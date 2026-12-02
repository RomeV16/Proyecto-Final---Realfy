import { Test } from '@nestjs/testing';
import { DataKeyUnavailableError, FileKeyUnavailableError } from '../file-crypto/errors';
import { KEY_CHECK_STORE } from '../file-crypto/key-check.store';
import { MemoryKeyCheckStore, keyEnv, testMasterKey } from '../file-crypto/file-crypto.testing';
import { KEYRING_ENV, KEY_VERSIONS_IN_USE, KeyringService } from '../file-crypto/keyring.service';
import { openField, sealField } from './field-cipher';
import { PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';
import { testKeyring } from './pii.testing';

const REF = { tenantId: 'tenant-a', table: 'person_bank_accounts', column: 'cbuEnc', rowId: 'cuenta-1' };
const ENV = keyEnv({ 1: testMasterKey('registry-v1'), 2: testMasterKey('registry-v2') }, 2);

function service(env: NodeJS.ProcessEnv, registry: PiiKeyRegistry, store = new MemoryKeyCheckStore()): KeyringService {
  return new KeyringService(store, env, async () => [], registry);
}

describe('registro de claves de campos', () => {
  describe('CP-3881 — lo completa el anillo al quedar listo y se vacía al cerrar', () => {
    it('antes de verificar está vacío; ya listo, sella y abre con la versión activa', async () => {
      const registry = new PiiKeyRegistry();
      const ring = service(ENV, registry);
      expect(registry.ready).toBe(false);
      expect(() => registry.activeVersion()).toThrow(DataKeyUnavailableError);
      await ring.assertReady();
      expect(registry.ready).toBe(true);
      expect(registry.activeVersion()).toBe(2);
      expect(openField(registry, REF, sealField(registry, REF, '0170000040000000123456'))).toBe('0170000040000000123456');
    });

    it('el servicio y el registro derivan las mismas claves', async () => {
      const registry = new PiiKeyRegistry();
      const ring = service(ENV, registry);
      await ring.assertReady();
      for (const v of [1, 2]) {
        expect(ring.fieldKey(v).equals(registry.fieldKey(v))).toBe(true);
        expect(ring.blindIndexRoot(v).equals(registry.blindIndexRoot(v))).toBe(true);
      }
      expect(() => ring.fieldKey(9)).toThrow(FileKeyUnavailableError);
      expect(() => ring.blindIndexRoot(9)).toThrow(FileKeyUnavailableError);
    });

    it('CP-3926 — con la inyección de Nest, sin registro explícito, completa el del proceso', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          KeyringService,
          { provide: KEY_CHECK_STORE, useValue: new MemoryKeyCheckStore() },
          { provide: KEYRING_ENV, useValue: ENV },
          { provide: KEY_VERSIONS_IN_USE, useValue: async () => [] },
        ],
      }).compile();
      await moduleRef.init();
      expect(piiKeyRegistry.ready).toBe(true);
      expect(piiKeyRegistry.activeVersion()).toBe(2);
      await moduleRef.close();
      expect(piiKeyRegistry.ready).toBe(false);
    });

    it('al destruir el módulo se borran las claves del registro', async () => {
      const registry = new PiiKeyRegistry();
      const ring = service(ENV, registry);
      await ring.assertReady();
      ring.onModuleDestroy();
      expect(registry.ready).toBe(false);
      expect(() => registry.fieldKey(2)).toThrow(DataKeyUnavailableError);
    });
  });

  describe('CP-3882 — clave ausente o equivocada: el registro queda vacío y todo falla cerrado', () => {
    it('sin clave configurada (producción)', async () => {
      const registry = new PiiKeyRegistry();
      const ring = service({ NODE_ENV: 'production' }, registry);
      expect(await ring.verify()).toBe('key-missing');
      expect(registry.ready).toBe(false);
      expect(() => registry.fieldKey(1)).toThrow(DataKeyUnavailableError);
      expect(() => sealField(registry, REF, '1')).toThrow(DataKeyUnavailableError);
      expect(() => ring.fieldKey(1)).toThrow(DataKeyUnavailableError);
    });

    it('con una clave que no abre el testigo guardado', async () => {
      const store = new MemoryKeyCheckStore();
      await service(keyEnv({ 1: testMasterKey('registry-v1') }, 1), new PiiKeyRegistry(), store).verify();
      const registry = new PiiKeyRegistry();
      const wrong = service(keyEnv({ 1: testMasterKey('registry-otra') }, 1), registry, store);
      expect(await wrong.verify()).toBe('key-mismatch');
      expect(registry.ready).toBe(false);
      expect(() => registry.activeVersion()).toThrow(DataKeyUnavailableError);
    });

    it('con la base sin responder queda sin claves hasta verificar', async () => {
      const store = new MemoryKeyCheckStore();
      store.failing = true;
      const registry = new PiiKeyRegistry();
      const ring = service(ENV, registry, store);
      expect(await ring.verify()).toBe('unverified');
      expect(registry.ready).toBe(false);
    });
  });

  describe('CP-4511 — espera de la verificación', () => {
    it('ensureReady reintenta la verificación si el registro no está listo y no lanza si falla', async () => {
      const registry = new PiiKeyRegistry();
      const verify = jest.fn().mockImplementation(async () => registry.load(testKeyring()));
      registry.setVerifier(verify);
      await registry.ensureReady();
      expect(registry.ready).toBe(true);
      await registry.ensureReady();
      expect(verify).toHaveBeenCalledTimes(1);

      const broken = new PiiKeyRegistry();
      broken.setVerifier(async () => {
        throw new Error('base caída');
      });
      await expect(broken.ensureReady()).resolves.toBeUndefined();
      expect(broken.ready).toBe(false);
    });
  });

  describe('CP-3883 — errores', () => {
    it('DataKeyUnavailableError es 503 DATA_KEY_UNAVAILABLE y FileKeyUnavailableError conserva su código', () => {
      const data = new DataKeyUnavailableError('key-missing');
      expect(data.getStatus()).toBe(503);
      expect(data.getResponse()).toMatchObject({ error: 'DATA_KEY_UNAVAILABLE' });
      const file = new FileKeyUnavailableError('key-missing');
      expect(file).toBeInstanceOf(DataKeyUnavailableError);
      expect(file.getResponse()).toMatchObject({ error: 'FILES_KEY_UNAVAILABLE' });
      expect(file.reason).toBe('key-missing');
    });

    it('ninguno de los mensajes lleva la clave ni el valor', () => {
      const text = JSON.stringify(new DataKeyUnavailableError('key-mismatch').getResponse());
      expect(text).not.toMatch(/key-mismatch|DATA_MASTER_KEY/);
    });
  });
});
