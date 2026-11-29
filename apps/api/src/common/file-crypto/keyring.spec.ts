import { keyEnv, testMasterKey } from './file-crypto.testing';
import { CANARY_BYTES } from './format';
import {
  DEVELOPMENT_MASTER_KEY,
  Keyring,
  type KeyringLoad,
  canaryMatches,
  deriveSubkey,
  loadKeyring,
  sealCanary,
} from './keyring';

const KEY_V1 = testMasterKey('keyring-v1');
const KEY_V2 = testMasterKey('keyring-v2');

function failed(load: KeyringLoad): { reason: string; detail: string } {
  if (load.ok) throw new Error('se esperaba una configuración inválida');
  return { reason: load.reason, detail: load.detail };
}

function loaded(load: KeyringLoad): Keyring {
  if (!load.ok) throw new Error(`se esperaba una configuración válida: ${load.detail}`);
  return load.keyring;
}

describe('clave maestra versionada', () => {
  describe('CP-1712 — configuración válida', () => {
    it('lee varias versiones y la activa', () => {
      const keyring = loaded(loadKeyring(keyEnv({ 2: KEY_V2, 1: KEY_V1 }, 2)));
      expect(keyring.versions).toEqual([1, 2]);
      expect(keyring.activeVersion).toBe(2);
      expect(keyring.has(1)).toBe(true);
      expect(keyring.has(3)).toBe(false);
    });

    it('acepta espacios alrededor del valor y trata una variable vacía como no definida', () => {
      const env = keyEnv({ 1: ` ${KEY_V1.toString('base64')}\n` }, ' 1 ');
      env.DATA_MASTER_KEY_V9 = '';
      env.DATA_MASTER_KEY_V8 = undefined;
      expect(loaded(loadKeyring(env)).versions).toEqual([1]);
      // Una versión activa vacía es como no tenerla.
      expect(failed(loadKeyring({ ...env, DATA_MASTER_KEY_ACTIVE: '  ' })).detail).toBe('falta DATA_MASTER_KEY_ACTIVE');
    });

    it('no guarda la clave maestra: solo subclaves derivadas, entregadas como copia', () => {
      const keyring = loaded(loadKeyring(keyEnv({ 1: KEY_V1 }, 1)));
      const files = keyring.subkey(1, 'files')!;
      expect(files.equals(deriveSubkey(KEY_V1, 'files'))).toBe(true);
      expect(files.equals(KEY_V1)).toBe(false);
      files.fill(0);
      expect(keyring.subkey(1, 'files')!.equals(deriveSubkey(KEY_V1, 'files'))).toBe(true);
      expect(keyring.subkey(5, 'files')).toBeUndefined();
    });

    it('destroy borra las subclaves', () => {
      const keyring = loaded(loadKeyring(keyEnv({ 1: KEY_V1 }, 1)));
      keyring.destroy();
      expect(keyring.versions).toEqual([]);
      expect(keyring.subkey(1, 'files')).toBeUndefined();
    });
  });

  describe('CP-1713 — subclaves HKDF distintas por uso y por versión', () => {
    it('files, fields y key-check no coinciden entre sí ni con la clave maestra', () => {
      const derived = (['files', 'fields', 'key-check'] as const).map((usage) => deriveSubkey(KEY_V1, usage).toString('hex'));
      expect(new Set([...derived, KEY_V1.toString('hex')]).size).toBe(4);
      expect(deriveSubkey(KEY_V2, 'files').equals(deriveSubkey(KEY_V1, 'files'))).toBe(false);
    });

    it('vector fijo de la derivación (si cambia, lo guardado deja de abrir)', () => {
      const key = testMasterKey('vector-v7');
      expect(deriveSubkey(key, 'files').toString('hex')).toBe('55b8981a3a12d1e0683127006caff4022ce141a115fe3f5be606817261a0843c');
      expect(deriveSubkey(key, 'fields').toString('hex')).toBe('616f61031c36690e1a3c27fcca25564a97ff5355a0bc6caadee9c709745e8569');
      expect(deriveSubkey(key, 'key-check').toString('hex')).toBe('97b806e43a7ce8162a9322dab4a060dca2c62cf80a0bf16537a6b7f74072b995');
    });
  });

  describe('CP-1714 — clave ausente', () => {
    it('en producción, sin ninguna variable, falla cerrado', () => {
      expect(failed(loadKeyring({ NODE_ENV: 'production' })).reason).toBe('key-missing');
    });

    it.each(['staging', '', undefined])('fuera de test y development (NODE_ENV=%p) rige lo de producción', (nodeEnv) => {
      expect(failed(loadKeyring({ NODE_ENV: nodeEnv })).reason).toBe('key-missing');
    });

    it.each(['test', 'development'])('con NODE_ENV=%s usa la clave de desarrollo, versión 1', (nodeEnv) => {
      const load = loadKeyring({ NODE_ENV: nodeEnv });
      expect(load.ok && load.development).toBe(true);
      const keyring = loaded(load);
      expect(keyring.versions).toEqual([1]);
      expect(keyring.subkey(1, 'files')!.equals(deriveSubkey(DEVELOPMENT_MASTER_KEY, 'files'))).toBe(true);
    });

    it.each(['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID'])(
      'en Railway (%s) nunca usa la clave de desarrollo, aunque NODE_ENV diga development',
      (marker) => {
        expect(failed(loadKeyring({ NODE_ENV: 'development', [marker]: 'piloto' })).reason).toBe('key-missing');
      },
    );

    it('con clave pero sin versión activa, o con versión activa sin clave', () => {
      expect(failed(loadKeyring(keyEnv({ 1: KEY_V1 })))).toMatchObject({ reason: 'key-missing', detail: 'falta DATA_MASTER_KEY_ACTIVE' });
      expect(failed(loadKeyring(keyEnv({}, 1))).reason).toBe('key-missing');
      expect(failed(loadKeyring(keyEnv({ 1: KEY_V1 }, 2))).reason).toBe('key-missing');
      // Fuera de producción tampoco se completa a medias con la de desarrollo.
      expect(failed(loadKeyring({ ...keyEnv({ 1: KEY_V1 }), NODE_ENV: 'test' })).reason).toBe('key-missing');
    });
  });

  describe('CP-1715 — clave mal formada', () => {
    it.each([
      ['corta', Buffer.alloc(16, 7).toString('base64')],
      ['larga', Buffer.concat([KEY_V1, Buffer.from([1])]).toString('base64')],
      ['hexadecimal', KEY_V1.toString('hex')],
      ['base64url', Buffer.from(Array.from({ length: 32 }, (_, i) => 250 - i)).toString('base64url')],
      ['sin relleno', KEY_V1.toString('base64').replace('=', '')],
      ['no canónica', `${KEY_V1.toString('base64').slice(0, 42)}B=`],
      ['con todos los bytes iguales', Buffer.alloc(32, 0xab).toString('base64')],
      ['en cero', Buffer.alloc(32).toString('base64')],
    ])('rechaza una clave %s', (_label, value) => {
      expect(failed(loadKeyring(keyEnv({ 1: value }, 1))).reason).toBe('key-invalid');
    });

    it.each(['DATA_MASTER_KEY_V0', 'DATA_MASTER_KEY_V01', 'DATA_MASTER_KEY_V65536', 'DATA_MASTER_KEY_V1_OLD', 'DATA_MASTER_KEY_v1', 'DATA_MASTER_KEY_'])(
      'rechaza el nombre %s aunque haya otra clave válida',
      (name) => {
        const env = keyEnv({ 1: KEY_V1 }, 1);
        env[name] = KEY_V2.toString('base64');
        expect(failed(loadKeyring(env)).reason).toBe('key-invalid');
      },
    );

    it('acepta la versión 65535', () => {
      expect(loaded(loadKeyring(keyEnv({ 65535: KEY_V1 }, 65535))).activeVersion).toBe(65535);
    });

    it.each(['uno', '0', '01', '-1', '1.0'])('rechaza la versión activa %p', (active) => {
      expect(failed(loadKeyring(keyEnv({ 1: KEY_V1 }, active))).reason).toBe('key-invalid');
    });

    it('rechaza dos versiones con la misma clave', () => {
      const { reason, detail } = failed(loadKeyring(keyEnv({ 1: KEY_V1, 2: KEY_V1 }, 2)));
      expect(reason).toBe('key-invalid');
      expect(detail).toContain('repite la clave de la versión 1');
    });

    it('en producción rechaza la clave pública de desarrollo; en test la acepta', () => {
      const env = keyEnv({ 1: DEVELOPMENT_MASTER_KEY }, 1);
      expect(failed(loadKeyring(env)).reason).toBe('key-invalid');
      const dev = loadKeyring({ ...env, NODE_ENV: 'test' });
      expect(dev.ok && dev.development).toBe(true);
    });

    it('ningún detalle de error contiene el valor de la clave', () => {
      const secretish = Buffer.from(Array.from({ length: 31 }, (_, i) => i * 7 + 3)).toString('base64');
      for (const env of [keyEnv({ 1: secretish }, 1), keyEnv({ 1: KEY_V1, 2: KEY_V1 }, 2), keyEnv({ 1: KEY_V1 }, 'x')]) {
        const { detail } = failed(loadKeyring(env));
        expect(detail).not.toContain(secretish);
        expect(detail).not.toContain(KEY_V1.toString('base64'));
        expect(detail).not.toContain(KEY_V1.toString('ascii'));
      }
    });
  });

  describe('CP-1716 — testigo', () => {
    const keyring = loaded(loadKeyring(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2)));
    const other = loaded(loadKeyring(keyEnv({ 1: testMasterKey('keyring-otra'), 2: KEY_V2 }, 2)));

    it('cada testigo mide 67 bytes, tiene nonce propio y abre con su versión', () => {
      const a = sealCanary(keyring, 1);
      const b = sealCanary(keyring, 1);
      expect(a.length).toBe(CANARY_BYTES);
      expect(a.equals(b)).toBe(false);
      expect(canaryMatches(keyring, 1, a)).toBe(true);
      expect(canaryMatches(keyring, 2, sealCanary(keyring, 2))).toBe(true);
    });

    it('no abre con otra clave, con otra versión, manipulado o mal formado', () => {
      const canary = sealCanary(keyring, 1);
      expect(canaryMatches(other, 1, canary)).toBe(false);
      expect(canaryMatches(keyring, 2, canary)).toBe(false);
      const relabeled = Buffer.from(canary);
      relabeled.writeUInt16BE(2, 5);
      expect(canaryMatches(keyring, 2, relabeled)).toBe(false);
      const tampered = Buffer.from(canary);
      tampered[30] ^= 1;
      expect(canaryMatches(keyring, 1, tampered)).toBe(false);
      expect(canaryMatches(keyring, 1, canary.subarray(1))).toBe(false);
      expect(canaryMatches(keyring, 3, canary)).toBe(false);
    });

    it('vector fijo del testigo', () => {
      const vector = loaded(loadKeyring(keyEnv({ 7: testMasterKey('vector-v7') }, 7)));
      const canary = Buffer.from(
        '5246594301000778ccb0c9ae3749ca511905a9933fbec57cd4ee9b2a5d873ebc8e20fbf2b03b2974975a9448c2f29ea15c366a19f27ef0027e25860483fa56750c0ffe',
        'hex',
      );
      expect(canaryMatches(vector, 7, canary)).toBe(true);
    });

    it('no sella un testigo para una versión que no está configurada', () => {
      expect(() => sealCanary(keyring, 3)).toThrow('la versión 3 no está configurada');
    });
  });
});
