import {
  asBytes,
  CANARY_BYTES,
  ENVELOPE_BYTES,
  MAX_AAD_FIELD_BYTES,
  MAX_PLAINTEXT_BYTES,
  OBJECT_OVERHEAD_BYTES,
  assertKeyVersion,
  canaryHeader,
  encodeAad,
  envelopeHeader,
  envelopeKeyVersion,
  objectHeader,
  parseCanary,
  parseEnvelope,
  parseObject,
} from './format';
import { FileCryptoUsageError, FileIntegrityError } from './errors';

function expectMalformed(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(FileIntegrityError);
  expect((caught as FileIntegrityError).reason).toBe('malformed');
}

/** Un sobre con la estructura correcta (el contenido cifrado no importa para el parseo). */
function envelopeLike(version: number): Buffer {
  return Buffer.concat([envelopeHeader(version), Buffer.alloc(ENVELOPE_BYTES - 7, 0x11)]);
}

describe('formato del cifrado de sobre', () => {
  describe('CP-1700 — tamaños y cabeceras documentados', () => {
    it('el objeto agrega 33 bytes: marca, formato, nonce y etiqueta', () => {
      expect(OBJECT_OVERHEAD_BYTES).toBe(4 + 1 + 12 + 16);
      expect(objectHeader()).toEqual(Buffer.from([0x52, 0x46, 0x59, 0x46, 0x01]));
    });

    it('el sobre y el testigo miden 67 bytes y llevan la versión en big-endian', () => {
      expect(ENVELOPE_BYTES).toBe(4 + 1 + 2 + 12 + 32 + 16);
      expect(CANARY_BYTES).toBe(67);
      expect(envelopeHeader(0x0102)).toEqual(Buffer.from([0x52, 0x46, 0x59, 0x4b, 0x01, 0x01, 0x02]));
      expect(canaryHeader(1)).toEqual(Buffer.from([0x52, 0x46, 0x59, 0x43, 0x01, 0x00, 0x01]));
    });

    it('el tope en memoria es de 15 MiB', () => {
      expect(MAX_PLAINTEXT_BYTES).toBe(15 * 1024 * 1024);
    });
  });

  describe('CP-1701 — datos asociados con largo prefijado', () => {
    it('codifica etiqueta y campos con su largo en dos bytes', () => {
      expect(encodeAad('ab', ['c', Buffer.from([0x00, 0xff])])).toEqual(
        Buffer.from([0, 2, 0x61, 0x62, 0, 1, 0x63, 0, 2, 0x00, 0xff]),
      );
    });

    it('es inyectiva: mover un separador o partir un campo cambia los bytes', () => {
      const a = encodeAad('l', ['ab', 'c']);
      const b = encodeAad('l', ['a', 'bc']);
      const c = encodeAad('l', ['a b', 'c']);
      const d = encodeAad('l', ['a', 'b c']);
      expect(new Set([a, b, c, d].map((x) => x.toString('hex'))).size).toBe(4);
    });

    it('rechaza campos vacíos o demasiado largos', () => {
      expect(() => encodeAad('l', [''])).toThrow(FileCryptoUsageError);
      expect(() => encodeAad('', ['x'])).toThrow(FileCryptoUsageError);
      expect(() => encodeAad('l', ['x'.repeat(MAX_AAD_FIELD_BYTES + 1)])).toThrow(FileCryptoUsageError);
      expect(encodeAad('l', ['x'.repeat(MAX_AAD_FIELD_BYTES)])).toHaveLength(2 + 1 + 2 + MAX_AAD_FIELD_BYTES);
    });

    it('los campos de texto son ASCII imprimible: sustitutos sueltos, no ASCII y controles se rechazan', () => {
      // En UTF-8 los dos sustitutos sueltos darían el mismo U+FFFD: la codificación dejaría de ser inyectiva.
      expect(Buffer.from('\ud800', 'utf8').equals(Buffer.from('\udfff', 'utf8'))).toBe(true);
      for (const bad of ['\ud800', '\udfff', 'ñ', 'a\u0000b', 'tab\t', 'é', '\u007f']) {
        expect(() => encodeAad('l', [bad])).toThrow('ASCII imprimible');
        expect(() => encodeAad(bad, ['x'])).toThrow(FileCryptoUsageError);
      }
      expect(() => encodeAad('l', [' ~ 0-9 A-Z a-z !'])).not.toThrow();
      // Los campos binarios (las cabeceras) no tienen esa restricción.
      expect(() => encodeAad('l', [Buffer.from([0x00, 0xff])])).not.toThrow();
    });
  });

  describe('CP-1702 — parseo estricto del objeto', () => {
    const minimal = Buffer.concat([objectHeader(), Buffer.alloc(12 + 16)]);

    it('acepta el mínimo (contenido vacío) y separa sus partes', () => {
      const parsed = parseObject(minimal);
      expect(parsed.header).toHaveLength(5);
      expect(parsed.nonce).toHaveLength(12);
      expect(parsed.ciphertext).toHaveLength(0);
      expect(parsed.tag).toHaveLength(16);
    });

    it('rechaza un objeto truncado, sin marca, de otro formato o de más del tope', () => {
      expectMalformed(() => parseObject(minimal.subarray(0, minimal.length - 1)));
      expectMalformed(() => parseObject(Buffer.alloc(0)));
      const otherMagic = Buffer.from(minimal);
      otherMagic[3] = 0x4b; // "RFYK": un sobre no es un objeto
      expectMalformed(() => parseObject(otherMagic));
      for (const format of [0x00, 0x02, 0xff]) {
        const otherFormat = Buffer.from(minimal);
        otherFormat[4] = format;
        expectMalformed(() => parseObject(otherFormat));
      }
      expectMalformed(() => parseObject(Buffer.alloc(OBJECT_OVERHEAD_BYTES + MAX_PLAINTEXT_BYTES + 1)));
    });

    it('acepta un Uint8Array (como llegan los Bytes de Prisma) sin copiarlo, y rechaza otro tipo como error de uso', () => {
      const backing = new ArrayBuffer(minimal.length + 8);
      const view = new Uint8Array(backing, 4, minimal.length);
      view.set(minimal);
      const parsed = parseObject(view);
      expect(parsed.ciphertext).toHaveLength(0);
      expect(parsed.header.buffer).toBe(backing);
      expect(asBytes(view, 'x').byteOffset).toBe(4);
      expect(asBytes(minimal, 'x')).toBe(minimal);
      for (const bad of ['RFYF', null, undefined, [0x52], new Uint16Array(4)]) {
        expect(() => parseObject(bad as unknown as Buffer)).toThrow(FileCryptoUsageError);
      }
      expect(() => parseObject(null as unknown as Buffer)).toThrow('el objeto cifrado tiene que ser un Buffer o un Uint8Array');
    });
  });

  describe('CP-1703 — parseo estricto del sobre y del testigo', () => {
    it('lee la versión de la cabecera sin abrir el sobre', () => {
      expect(envelopeKeyVersion(envelopeLike(1))).toBe(1);
      expect(envelopeKeyVersion(envelopeLike(65535))).toBe(65535);
      const parsed = parseEnvelope(envelopeLike(3));
      expect([parsed.header.length, parsed.nonce.length, parsed.ciphertext.length, parsed.tag.length]).toEqual([7, 12, 32, 16]);
    });

    it('rechaza cualquier largo distinto de 67, otra marca, otro formato y la versión 0', () => {
      const ok = envelopeLike(1);
      expectMalformed(() => parseEnvelope(ok.subarray(0, 66)));
      expectMalformed(() => parseEnvelope(Buffer.concat([ok, Buffer.from([0])])));
      const otherMagic = Buffer.from(ok);
      otherMagic[0] = 0x72;
      expectMalformed(() => parseEnvelope(otherMagic));
      const otherFormat = Buffer.from(ok);
      otherFormat[4] = 0x02;
      expectMalformed(() => parseEnvelope(otherFormat));
      const versionZero = Buffer.from(ok);
      versionZero.writeUInt16BE(0, 5);
      expectMalformed(() => parseEnvelope(versionZero));
      expect(() => parseEnvelope(null as unknown as Buffer)).toThrow(FileCryptoUsageError);
      expect(() => parseCanary({} as unknown as Buffer)).toThrow(FileCryptoUsageError);
      expect(envelopeKeyVersion(new Uint8Array(envelopeLike(9)))).toBe(9);
    });

    it('un sobre no pasa por testigo ni al revés', () => {
      const canaryLike = Buffer.concat([canaryHeader(1), Buffer.alloc(60)]);
      expect(parseCanary(canaryLike).version).toBe(1);
      expectMalformed(() => parseCanary(envelopeLike(1)));
      expectMalformed(() => parseEnvelope(canaryLike));
    });
  });

  describe('versiones de clave', () => {
    it('acepta de 1 a 65535 y rechaza el resto', () => {
      expect(() => assertKeyVersion(1)).not.toThrow();
      expect(() => assertKeyVersion(65535)).not.toThrow();
      for (const bad of [0, -1, 65536, 1.5, Number.NaN]) {
        expect(() => assertKeyVersion(bad)).toThrow(FileCryptoUsageError);
        expect(() => envelopeHeader(bad)).toThrow(FileCryptoUsageError);
      }
    });
  });
});
