import { Global, Logger, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TenantContextService } from '../tenant/tenant-context.service';
import { FileKeyUnavailableError } from './errors';
import { FileCryptoModule } from './file-crypto.module';
import { MemoryKeyCheckStore, keyEnv, readyKeyring, testMasterKey } from './file-crypto.testing';
import { KEY_CHECK_STORE } from './key-check.store';
import { DEVELOPMENT_MASTER_KEY, Keyring, keyFingerprint, sealCanary } from './keyring';
import { KEY_VERSIONS_IN_USE, KeyringService } from './keyring.service';

const KEY_V1 = testMasterKey('service-v1');
const KEY_V2 = testMasterKey('service-v2');
const WRONG_V1 = testMasterKey('service-wrong-v1');

/** Todo lo que la API escribió en el registro durante la prueba. */
function captureLogs(): () => string {
  const lines: string[] = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
  return () => lines.join('\n');
}

function canaryFor(key: Buffer, version: number): Buffer {
  const keyring = new Keyring(new Map([[version, Buffer.from(key)]]), version);
  try {
    return sealCanary(keyring, version);
  } finally {
    keyring.destroy();
  }
}

/** Testigos con el de la versión 1 de la clave de desarrollo (la que usa jest sin variables). */
function storeWithDevelopmentCanary(): MemoryKeyCheckStore {
  const store = new MemoryKeyCheckStore();
  store.rows.set(1, canaryFor(DEVELOPMENT_MASTER_KEY, 1));
  return store;
}

async function start(env: NodeJS.ProcessEnv, store = new MemoryKeyCheckStore(), inUse?: number[]) {
  const service = new KeyringService(store, env, async () => inUse ?? []);
  await service.onModuleInit();
  return { service, store };
}

describe('KeyringService: arranque y estado de la clave maestra', () => {
  let logs: () => string;
  beforeEach(() => {
    logs = captureLogs();
  });
  afterEach(() => jest.restoreAllMocks());

  describe('CP-1717 — clave correcta', () => {
    it('la primera vez crea el testigo de la versión activa y queda lista', async () => {
      const { service, store } = await start(keyEnv({ 1: KEY_V1 }, 1));
      expect(service.state).toBe('ready');
      expect(store.rows.has(1)).toBe(true);
      expect(service.activeVersion()).toBe(1);
      expect(service.fileKey(1)).toHaveLength(32);
      await expect(service.assertReady()).resolves.toBeUndefined();
      expect(logs()).toContain('Se guardó el testigo de la versión 1');
      expect(logs()).toContain('Clave maestra de datos lista: versiones 1, activa 1.');
    });

    it('registra la huella pública de cada versión configurada, nunca la clave', async () => {
      await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2));
      expect(logs()).toContain(`huellas v1 ${keyFingerprint(KEY_V1)}, v2 ${keyFingerprint(KEY_V2)}`);
    });

    it('al reiniciar con la misma clave verifica el testigo existente sin reemplazarlo', async () => {
      const store = new MemoryKeyCheckStore();
      await start(keyEnv({ 1: KEY_V1 }, 1), store);
      const canary = Buffer.from(store.rows.get(1)!);
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('ready');
      expect(store.rows.get(1)!.equals(canary)).toBe(true);
      expect(store.inserts).toBe(1);
    });

    it('al rotar crea el testigo de la versión nueva y sigue verificando el de la vieja', async () => {
      const store = new MemoryKeyCheckStore();
      await start(keyEnv({ 1: KEY_V1 }, 1), store);
      const { service } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2), store);
      expect(service.state).toBe('ready');
      expect([...store.rows.keys()].sort((a, b) => a - b)).toEqual([1, 2]);
    });

    it('una versión no activa y sin testigo se acepta: todavía no envolvió nada', async () => {
      const { service, store } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 1));
      expect(service.state).toBe('ready');
      expect([...store.rows.keys()]).toEqual([1]);
    });

    it('la versión retirada conserva su testigo, que ya no se exige', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      const { service } = await start(keyEnv({ 2: KEY_V2 }, 2), store);
      expect(service.state).toBe('ready');
    });

    it('el ayudante de pruebas no entrega un anillo que no quedó listo', async () => {
      await expect(readyKeyring({ NODE_ENV: 'production' })).rejects.toThrow('el anillo de prueba quedó en key-missing');
    });

    it('en test, sin configurar nada, usa la clave de desarrollo y lo avisa', async () => {
      const { service } = await start({ NODE_ENV: 'test' });
      expect(service.state).toBe('ready');
      expect(logs()).toContain('Se usa la clave maestra de desarrollo');
    });
  });

  describe('CP-1718 — clave que no coincide con el testigo', () => {
    it('otra clave en la misma versión queda en key-mismatch y falla cerrado', async () => {
      const store = new MemoryKeyCheckStore();
      const original = canaryFor(KEY_V1, 1);
      store.rows.set(1, original);
      const { service } = await start(keyEnv({ 1: WRONG_V1 }, 1), store);
      expect(service.state).toBe('key-mismatch');
      await expect(service.assertReady()).rejects.toMatchObject({ reason: 'key-mismatch' });
      expect(() => service.activeVersion()).toThrow(FileKeyUnavailableError);
      expect(() => service.fileKey(1)).toThrow(FileKeyUnavailableError);
      expect(store.rows.get(1)!.equals(original)).toBe(true);
      expect(store.inserts).toBe(0);
      expect(logs()).toContain('versión 1 no abre su testigo');
    });

    it('si la vieja no coincide, no se guarda el testigo de la activa nueva (no se fija un arranque fallido)', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      const { service } = await start(keyEnv({ 1: WRONG_V1, 2: KEY_V2 }, 2), store);
      expect(service.state).toBe('key-mismatch');
      expect(store.rows.has(2)).toBe(false);
      expect(store.inserts).toBe(0);
      // Corregida la vieja, el mismo valor de la 2 arranca y recién ahí se guarda su testigo.
      const { service: fixed } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2), store);
      expect(fixed.state).toBe('ready');
      expect(store.rows.has(2)).toBe(true);
    });

    it('un testigo mal formado en la base cuenta como no coincidente', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, Buffer.from('basura'));
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('key-mismatch');
    });

    it('si otra réplica guardó antes un testigo con otra clave, se detecta al releer', async () => {
      const store = new MemoryKeyCheckStore();
      jest.spyOn(store, 'insertIfAbsent').mockImplementation(async () => {
        store.rows.set(1, canaryFor(WRONG_V1, 1));
      });
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('key-mismatch');
    });

    it('si el almacén no guarda el testigo de la versión activa, no queda lista', async () => {
      const store = new MemoryKeyCheckStore();
      jest.spyOn(store, 'insertIfAbsent').mockResolvedValue(undefined);
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('key-mismatch');
    });

    it('la verificación no se repite: el estado es definitivo hasta reiniciar', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      const { service } = await start(keyEnv({ 1: WRONG_V1 }, 1), store);
      const reads = store.reads;
      await service.verify();
      await expect(service.assertReady()).rejects.toThrow(FileKeyUnavailableError);
      expect(store.reads).toBe(reads);
    });
  });

  describe('CP-1719 — clave ausente o mal formada al arrancar', () => {
    it('en producción, sin clave, queda en key-missing sin tocar la base', async () => {
      const { service, store } = await start({ NODE_ENV: 'production' });
      expect(service.state).toBe('key-missing');
      expect(store.reads).toBe(0);
      await expect(service.assertReady()).rejects.toMatchObject({ reason: 'key-missing' });
      expect(logs()).toContain('Los archivos quedan deshabilitados');
    });

    it('con una clave mal formada queda en key-invalid', async () => {
      const { service } = await start(keyEnv({ 1: 'no-es-una-clave' }, 1));
      expect(service.state).toBe('key-invalid');
      expect(() => service.fileKey(1)).toThrow(FileKeyUnavailableError);
    });

    it('con sobres envueltos por una versión que no está configurada queda en key-missing, sin guardar testigos', async () => {
      const { service, store } = await start(keyEnv({ 2: KEY_V2 }, 2), undefined, [3, 1, 2, 1]);
      expect(service.state).toBe('key-missing');
      expect(store.inserts).toBe(0);
      expect(logs()).toContain('versiones de clave maestra no configuradas (1, 3)');
    });

    it('con todas las versiones en uso configuradas queda lista', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      store.rows.set(2, canaryFor(KEY_V2, 2));
      const { service } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2), store, [1, 2]);
      expect(service.state).toBe('ready');
    });

    it('CP-3400 — una versión que envuelve archivos y no tiene testigo no se acepta: key-mismatch, sin guardar testigos (B7)', async () => {
      // La base perdió la fila del testigo (una restauración parcial): con cualquier clave en esa versión quedaría lista.
      const { service, store } = await start(keyEnv({ 1: WRONG_V1 }, 1), new MemoryKeyCheckStore(), [1]);
      expect(service.state).toBe('key-mismatch');
      expect(store.inserts).toBe(0);
      expect(logs()).toContain('no tiene testigo');
    });

    it('CP-3400 — en producción, sin el proveedor de versiones en uso, la clave no queda lista; en pruebas y desarrollo, sí (B7)', async () => {
      const production = new KeyringService(new MemoryKeyCheckStore(), keyEnv({ 1: KEY_V1 }, 1));
      expect(await production.verify()).toBe('key-missing');
      expect(logs()).toContain('versiones en uso');
      const development = new KeyringService(new MemoryKeyCheckStore(), { NODE_ENV: 'development' });
      expect(await development.verify()).toBe('ready');
    });
  });

  describe('CP-1726 — punto de extensión para las versiones en uso', () => {
    @Global()
    @Module({ providers: [{ provide: TenantContextService, useValue: { getTenantId: () => 't-1' } }], exports: [TenantContextService] })
    class FakeTenantModule {}

    async function moduleWithVersionsInUse(versions: number[]) {
      // Así lo va a proveer el almacén de archivos: un módulo global que exporta el token.
      @Global()
      @Module({ providers: [{ provide: KEY_VERSIONS_IN_USE, useValue: async () => versions }], exports: [KEY_VERSIONS_IN_USE] })
      class FakeFileStoreModule {}

      const moduleRef = await Test.createTestingModule({ imports: [FakeTenantModule, FakeFileStoreModule, FileCryptoModule] })
        .overrideProvider(KEY_CHECK_STORE)
        .useValue(storeWithDevelopmentCanary())
        .compile();
      await moduleRef.init();
      return moduleRef;
    }

    it('un proveedor del token KEY_VERSIONS_IN_USE en otro módulo hace que se exijan esas versiones', async () => {
      // En jest NODE_ENV=test: solo está la versión 1 (la de desarrollo).
      const missing = await moduleWithVersionsInUse([1, 4]);
      expect(missing.get(KeyringService).state).toBe('key-missing');
      await missing.close();
      const ok = await moduleWithVersionsInUse([1]);
      expect(ok.get(KeyringService).state).toBe('ready');
      await ok.close();
    });
  });

  describe('CP-1720 — base caída al verificar', () => {
    it('queda unverified, registra el código del error sin su mensaje, y al volver la base queda lista', async () => {
      const store = new MemoryKeyCheckStore();
      store.failing = true;
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('unverified');
      expect(() => service.fileKey(1)).toThrow(FileKeyUnavailableError);
      expect(logs()).toContain('(Error P1001)');
      expect(logs()).not.toContain('postgresql://');
      expect(store.inserts).toBe(0);

      store.failing = false;
      await expect(service.assertReady()).resolves.toBeUndefined();
      expect(service.state).toBe('ready');
    });

    it('un error sin código o que no es un Error se registra por su nombre o su tipo', async () => {
      for (const [thrown, label] of [
        [new TypeError('detalle privado'), '(TypeError)'],
        [Object.assign(new Error('x'), { code: 'con espacios y datos privados' }), '(Error)'],
        ['texto suelto', '(string)'],
      ] as const) {
        const store = new MemoryKeyCheckStore();
        jest.spyOn(store, 'findAll').mockRejectedValueOnce(thrown);
        await start(keyEnv({ 1: KEY_V1 }, 1), store);
        expect(logs()).toContain(label);
      }
      expect(logs()).not.toContain('detalle privado');
      expect(logs()).not.toContain('datos privados');
    });

    it('las consultas simultáneas comparten una sola verificación', async () => {
      const store = new MemoryKeyCheckStore();
      const service = new KeyringService(store, keyEnv({ 1: KEY_V1 }, 1), async () => []);
      const states = await Promise.all([service.verify(), service.verify(), service.verify()]);
      expect(states).toEqual(['ready', 'ready', 'ready']);
      // Una lectura inicial y otra después de crear el testigo.
      expect(store.reads).toBe(2);
    });
  });

  describe('CP-1721 — higiene', () => {
    it('ningún registro contiene la clave, en base64, hex ni texto', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      await start(keyEnv({ 1: KEY_V1 }, 1), new MemoryKeyCheckStore());
      await start(keyEnv({ 1: WRONG_V1 }, 1), store);
      await start(keyEnv({ 1: KEY_V1, 2: KEY_V1 }, 1));
      const all = logs();
      for (const key of [KEY_V1, WRONG_V1]) {
        expect(all).not.toContain(key.toString('base64'));
        expect(all).not.toContain(key.toString('hex'));
      }
    });

    it('quita las claves de process.env después de leerlas, y deja la versión activa', async () => {
      const saved = { ...process.env };
      try {
        Object.assign(process.env, keyEnv({ 1: KEY_V1 }, 1, { NODE_ENV: 'test' }));
        process.env.DATA_MASTER_KEY_V2 = '';
        const service = new KeyringService(new MemoryKeyCheckStore());
        expect(await service.verify()).toBe('ready');
        expect(service.fileKey(1)).toHaveLength(32);
        expect(Object.keys(process.env).filter((k) => k.startsWith('DATA_MASTER_KEY_'))).toEqual(['DATA_MASTER_KEY_ACTIVE']);
      } finally {
        for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
        Object.assign(process.env, saved);
      }
    });

    it('con un entorno propio no toca process.env', async () => {
      process.env.DATA_MASTER_KEY_V9 = 'centinela';
      try {
        await start(keyEnv({ 1: KEY_V1 }, 1));
        expect(process.env.DATA_MASTER_KEY_V9).toBe('centinela');
      } finally {
        delete process.env.DATA_MASTER_KEY_V9;
      }
    });

    it('fileKey entrega una copia: borrarla no afecta al anillo', async () => {
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1));
      const first = service.fileKey(1);
      const copy = Buffer.from(first);
      first.fill(0);
      expect(service.fileKey(1).equals(copy)).toBe(true);
      expect(() => service.fileKey(2)).toThrow(expect.objectContaining({ reason: 'version-not-configured' }));
    });

    it('al cerrar el módulo borra las subclaves y deja de entregar claves', async () => {
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1));
      service.onModuleDestroy();
      expect(() => service.fileKey(1)).toThrow(expect.objectContaining({ reason: 'unverified' }));
      service.onModuleDestroy();
    });
  });
});
