import { keyEnv, testMasterKey } from './file-crypto.testing';
import { CANARY_BYTES } from './format';
import {
  CI_SMOKE_MASTER_KEY,
  DEVELOPMENT_MASTER_KEY,
  Keyring,
  type KeyringLoad,
  canaryMatches,
  deriveSubkey,
  keyFingerprint,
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
      expect(files.equals(deriveSubkey(KEY_V1, 'files', 1))).toBe(true);
      expect(files.equals(KEY_V1)).toBe(false);
      files.fill(0);
      expect(keyring.subkey(1, 'files')!.equals(deriveSubkey(KEY_V1, 'files', 1))).toBe(true);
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
    it('files, fields, key-check y blind-index no coinciden entre sí ni con la clave maestra', () => {
      const derived = (['files', 'fields', 'key-check', 'blind-index'] as const).map((usage) => deriveSubkey(KEY_V1, usage, 1).toString('hex'));
      expect(new Set([...derived, KEY_V1.toString('hex')]).size).toBe(5);
      expect(deriveSubkey(KEY_V2, 'files', 1).equals(deriveSubkey(KEY_V1, 'files', 1))).toBe(false);
    });

    it('la versión entra en la derivación: la misma clave en otra versión da otras subclaves', () => {
      expect(deriveSubkey(KEY_V1, 'files', 1).equals(deriveSubkey(KEY_V1, 'files', 2))).toBe(false);
    });

    it('la huella pública es de 8 bytes, estable, no depende de la versión y no coincide con ninguna subclave', () => {
      const id = keyFingerprint(KEY_V1);
      expect(id).toMatch(/^[0-9a-f]{16}$/);
      expect(keyFingerprint(Buffer.from(KEY_V1))).toBe(id);
      expect(keyFingerprint(KEY_V2)).not.toBe(id);
      const keyring = loaded(loadKeyring(keyEnv({ 3: KEY_V1 }, 3)));
      expect(keyring.fingerprint(3)).toBe(id);
      expect(keyring.fingerprint(1)).toBeUndefined();
      for (const usage of ['files', 'fields', 'key-check', 'blind-index'] as const) {
        expect(deriveSubkey(KEY_V1, usage, 3).toString('hex').startsWith(id)).toBe(false);
      }
    });

    it('CP-3884 — vector fijo de la derivación y de la huella (si cambia, lo guardado deja de abrir)', () => {
      const key = testMasterKey('vector-v7');
      expect(deriveSubkey(key, 'files', 7).toString('hex')).toBe('4198754a19e4a4311d674e9711ecbda470722735d5b790c7e4fcd078bda7f737');
      expect(deriveSubkey(key, 'fields', 7).toString('hex')).toBe('2680f3eb6b3ecd3a9122184815003c989438d6c3b6b28dba443374cbbdfdbb12');
      expect(deriveSubkey(key, 'key-check', 7).toString('hex')).toBe('bdd5f5d7c481cc06c57d2caf04ff3c42fc0fbee89db4e541d458850bae79e869');
      // El uso nuevo no cambia ninguna de las tres subclaves anteriores.
      expect(deriveSubkey(key, 'blind-index', 7).toString('hex')).toBe('8272db52377c60fffb9189e122b7981aa365718668d1108f04d518b0fbcc4bf0');
      expect(keyFingerprint(key)).toBe('076f4a89a1b6f3a7');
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
      expect(keyring.subkey(1, 'files')!.equals(deriveSubkey(DEVELOPMENT_MASTER_KEY, 'files', 1))).toBe(true);
    });

    it.each(['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID'])(
      'en Railway (%s) nunca usa la clave de desarrollo, aunque NODE_ENV diga development',
      (marker) => {
        expect(failed(loadKeyring({ NODE_ENV: 'development', [marker]: 'piloto' })).reason).toBe('key-missing');
        // Tampoco si alguien la copia a una variable.
        const fromVar = keyEnv({ 1: DEVELOPMENT_MASTER_KEY }, 1, { NODE_ENV: 'development', [marker]: 'piloto' });
        expect(failed(loadKeyring(fromVar)).reason).toBe('key-invalid');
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
      ['de texto ASCII (una clave de prueba evidente)', Buffer.from('test-only:clave-de-ejemplo......').toString('base64')],
      ['de texto ASCII con espacios y símbolos', Buffer.from(' !"#$%&()*+,-./0123456789:;<=>?@').toString('base64')],
    ])('rechaza una clave %s y dice cómo generar una', (_label, value) => {
      const { reason, detail } = failed(loadKeyring(keyEnv({ 1: value }, 1)));
      expect(reason).toBe('key-invalid');
      expect(detail).toContain('openssl rand -base64 32');
    });

    it('acepta una clave con algún byte fuera de ASCII imprimible', () => {
      const almostText = Buffer.from('test-only:clave-de-ejemplo......');
      almostText[31] = 0x80;
      expect(loaded(loadKeyring(keyEnv({ 1: almostText }, 1))).versions).toEqual([1]);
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

    it.each(['production', 'test', 'development'])(
      'la clave pública de desarrollo desde una variable se rechaza siempre (NODE_ENV=%s)',
      (nodeEnv) => {
        const { reason, detail } = failed(loadKeyring(keyEnv({ 1: DEVELOPMENT_MASTER_KEY }, 1, { NODE_ENV: nodeEnv })));
        expect(reason).toBe('key-invalid');
        expect(detail).toContain('clave pública de desarrollo');
      },
    );

    it('la clave pública del CI pasa fuera de Railway y se rechaza en Railway', () => {
      const env = keyEnv({ 1: CI_SMOKE_MASTER_KEY }, 1);
      expect(loaded(loadKeyring(env)).versions).toEqual([1]);
      const { detail } = failed(loadKeyring({ ...env, RAILWAY_ENVIRONMENT_NAME: 'piloto' }));
      expect(detail).toContain('clave pública del CI');
    });

    it('ningún detalle de error contiene el valor de la clave', () => {
      const secretish = Buffer.from(Array.from({ length: 31 }, (_, i) => i * 7 + 3)).toString('base64');
      const ascii = Buffer.from('test-only:clave-de-ejemplo......');
      for (const env of [keyEnv({ 1: secretish }, 1), keyEnv({ 1: KEY_V1, 2: KEY_V1 }, 2), keyEnv({ 1: KEY_V1 }, 'x'), keyEnv({ 1: ascii }, 1)]) {
        const { detail } = failed(loadKeyring(env));
        expect(detail).not.toContain(secretish);
        expect(detail).not.toContain(KEY_V1.toString('base64'));
        expect(detail).not.toContain(KEY_V1.toString('ascii'));
        expect(detail).not.toContain(ascii.toString('base64'));
        expect(detail).not.toContain('clave-de-ejemplo');
      }
    });
  });

  describe('CP-1716 — testigo', () => {
    const keyring = loaded(loadKeyring(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2)));
    const other = loaded(loadKeyring(keyEnv({ 1: testMasterKey('keyring-otra'), 2: KEY_V2 }, 2)));

    it('cada testigo mide 67 bytes, tiene nonce propio y abre con su versión', () => {
      const a = sealCanary(keyring, 1);
      const b = sealCanary(keyring, 1);
      expect(a).toHaveLength(CANARY_BYTES);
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
      expect(canaryMatches(keyring, 1, new Uint8Array(canary))).toBe(true);
      expect(canaryMatches(keyring, 3, canary)).toBe(false);
    });

    it('vector fijo del testigo', () => {
      const vector = loaded(loadKeyring(keyEnv({ 7: testMasterKey('vector-v7') }, 7)));
      const canary = Buffer.from(
        '524659430100076a804bf395e8e0be03e6fd3aba05c73b24754835cc327d1fb4285d2ccecc3e486d5f80f7173c4832d3fdfb6e9bf1e0b6c255600484a364af9c91dda7',
        'hex',
      );
      expect(canaryMatches(vector, 7, canary)).toBe(true);
    });

    it('no sella un testigo para una versión que no está configurada', () => {
      expect(() => sealCanary(keyring, 3)).toThrow('la versión 3 no está configurada');
    });
  });
});
