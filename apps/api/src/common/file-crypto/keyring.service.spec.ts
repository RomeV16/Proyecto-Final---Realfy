import { Logger } from '@nestjs/common';
import { FileKeyUnavailableError } from './errors';
import { MemoryKeyCheckStore, keyEnv, readyKeyring, testMasterKey } from './file-crypto.testing';
import { Keyring, sealCanary } from './keyring';
import { BLOCKING_STATES, KeyringService } from './keyring.service';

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

async function start(env: NodeJS.ProcessEnv, store = new MemoryKeyCheckStore(), inUse?: number[]) {
  const service = new KeyringService(store, env, inUse ? async () => inUse : undefined);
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
      expect(logs()).toContain('Clave maestra de datos lista: versiones 1, activa 1.');
    });

    it('al reiniciar con la misma clave verifica el testigo existente sin reemplazarlo', async () => {
      const store = new MemoryKeyCheckStore();
      await start(keyEnv({ 1: KEY_V1 }, 1), store);
      const canary = Buffer.from(store.rows.get(1)!);
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('ready');
      expect(store.rows.get(1)!.equals(canary)).toBe(true);
    });

    it('al rotar crea el testigo de la versión nueva y sigue verificando el de la vieja', async () => {
      const store = new MemoryKeyCheckStore();
      await start(keyEnv({ 1: KEY_V1 }, 1), store);
      const { service } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2), store);
      expect(service.state).toBe('ready');
      expect([...store.rows.keys()].sort()).toEqual([1, 2]);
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

    it('sin entorno propio lee process.env (con NODE_ENV=test en jest)', async () => {
      const service = new KeyringService(new MemoryKeyCheckStore());
      expect(await service.verify()).toBe('ready');
    });
  });

  describe('CP-1718 — clave que no coincide con el testigo', () => {
    it('otra clave en la misma versión queda en key-mismatch y falla cerrado', async () => {
      const store = new MemoryKeyCheckStore();
      const original = canaryFor(KEY_V1, 1);
      store.rows.set(1, original);
      const { service } = await start(keyEnv({ 1: WRONG_V1 }, 1), store);
      expect(service.state).toBe('key-mismatch');
      expect(BLOCKING_STATES.has(service.state)).toBe(true);
      await expect(service.assertReady()).rejects.toMatchObject({ reason: 'key-mismatch' });
      expect(() => service.activeVersion()).toThrow(FileKeyUnavailableError);
      expect(() => service.fileKey(1)).toThrow(FileKeyUnavailableError);
      // El testigo bueno no se pisa.
      expect(store.rows.get(1)!.equals(original)).toBe(true);
      expect(store.rows.size).toBe(1);
      expect(logs()).toContain('versión 1 no abre su testigo');
    });

    it('también si la que no coincide es una versión vieja, no la activa', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, canaryFor(KEY_V1, 1));
      const { service } = await start(keyEnv({ 1: WRONG_V1, 2: KEY_V2 }, 2), store);
      expect(service.state).toBe('key-mismatch');
    });

    it('un testigo mal formado en la base cuenta como no coincidente', async () => {
      const store = new MemoryKeyCheckStore();
      store.rows.set(1, Buffer.from('basura'));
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

    it('con sobres envueltos por una versión que no está configurada queda en key-missing', async () => {
      const { service } = await start(keyEnv({ 2: KEY_V2 }, 2), undefined, [3, 1, 2, 1]);
      expect(service.state).toBe('key-missing');
      expect(logs()).toContain('versiones de clave maestra no configuradas (1, 3)');
    });

    it('con todas las versiones en uso configuradas queda lista', async () => {
      const { service } = await start(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2), undefined, [1, 2]);
      expect(service.state).toBe('ready');
    });
  });

  describe('CP-1720 — base caída al verificar', () => {
    it('queda unverified, falla cerrado y reintenta en la próxima consulta', async () => {
      const store = new MemoryKeyCheckStore();
      store.failing = true;
      const { service } = await start(keyEnv({ 1: KEY_V1 }, 1), store);
      expect(service.state).toBe('unverified');
      expect(BLOCKING_STATES.has(service.state)).toBe(false);
      expect(() => service.fileKey(1)).toThrow(FileKeyUnavailableError);
      // El mensaje del error de la base (con su dirección) no llega al registro.
      expect(logs()).not.toContain('postgresql://');

      store.failing = false;
      await expect(service.assertReady()).resolves.toBeUndefined();
      expect(service.state).toBe('ready');
    });

    it('las consultas simultáneas comparten una sola verificación', async () => {
      const store = new MemoryKeyCheckStore();
      const service = new KeyringService(store, keyEnv({ 1: KEY_V1 }, 1));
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
        expect(all).not.toContain(key.toString('ascii'));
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
