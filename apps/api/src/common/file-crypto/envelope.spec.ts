import { createDecipheriv, hkdfSync } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { type FileCryptoContext, type FileKeySource, openFile, rewrapEnvelope, sealFile } from './envelope';
import { FileCryptoUsageError, FileIntegrityError, FileKeyUnavailableError, FileTooLargeError } from './errors';
import { keyEnv, readyKeyring, testMasterKey } from './file-crypto.testing';
import { ENVELOPE_BYTES, MAX_PLAINTEXT_BYTES, OBJECT_OVERHEAD_BYTES, envelopeKeyVersion } from './format';
import type { KeyringService } from './keyring.service';

const KEY_V1 = testMasterKey('files-v1');
const KEY_V2 = testMasterKey('files-v2');
const OTHER_V1 = testMasterKey('other-environment-v1');

const ctxA: FileCryptoContext = {
  tenantId: 'tenant-a',
  fileId: 'file-a',
  purpose: 'PersonDocument',
  variant: 'Original',
  ownerType: 'Person',
  ownerId: 'person-a',
};
const ctxB: FileCryptoContext = { ...ctxA, fileId: 'file-b', ownerId: 'person-b' };

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('se esperaba un error');
}

function expectIntegrity(fn: () => unknown, reason: 'malformed' | 'authentication' = 'authentication'): void {
  const err = catchError(fn);
  expect(err).toBeInstanceOf(FileIntegrityError);
  expect((err as FileIntegrityError).reason).toBe(reason);
  // Hacia afuera, el mismo código y el mismo mensaje en todos los casos.
  expect((err as FileIntegrityError).getResponse()).toEqual({
    error: 'FILE_INTEGRITY_ERROR',
    message: 'El archivo no se pudo verificar y no se entrega.',
  });
}

function flipped(buf: Buffer, index: number): Buffer {
  const copy = Buffer.from(buf);
  copy[index] ^= 0x01;
  return copy;
}

describe('cifrado de sobre de archivos', () => {
  let v1: KeyringService;
  let v1v2Active1: KeyringService;
  let v1v2Active2: KeyringService;
  let onlyV2: KeyringService;
  let otherEnv: KeyringService;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    v1 = await readyKeyring(keyEnv({ 1: KEY_V1 }, 1));
    v1v2Active1 = await readyKeyring(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 1));
    v1v2Active2 = await readyKeyring(keyEnv({ 1: KEY_V1, 2: KEY_V2 }, 2));
    onlyV2 = await readyKeyring(keyEnv({ 2: KEY_V2 }, 2));
    otherEnv = await readyKeyring(keyEnv({ 1: OTHER_V1 }, 1));
  });

  afterAll(() => jest.restoreAllMocks());

  describe('CP-1704 — ida y vuelta', () => {
    it.each([
      ['vacío', 0],
      ['1 byte', 1],
      ['un bloque AES exacto', 16],
      ['un bloque más un byte', 17],
      ['4 KiB', 4096],
    ])('contenido %s', (_label, size) => {
      const plaintext = Buffer.alloc(size, 0x5a);
      const sealed = sealFile(plaintext, ctxA, v1);
      expect(sealed.object.length).toBe(size + OBJECT_OVERHEAD_BYTES);
      expect(sealed.envelope.length).toBe(ENVELOPE_BYTES);
      expect(sealed.keyVersion).toBe(1);
      expect(openFile(sealed.object, sealed.envelope, ctxA, v1)).toEqual(plaintext);
    });

    it('10 MB de contenido', () => {
      const plaintext = Buffer.alloc(10 * 1000 * 1000);
      for (let i = 0; i < plaintext.length; i += 4096) plaintext.writeUInt32BE((i * 2654435761) >>> 0, i);
      const sealed = sealFile(plaintext, ctxA, v1);
      // El objeto no contiene el contenido en claro.
      expect(sealed.object.includes(plaintext.subarray(4096, 4096 + 64))).toBe(false);
      expect(openFile(sealed.object, sealed.envelope, ctxA, v1).equals(plaintext)).toBe(true);
    });

    it('en el tope exacto cifra, y un byte más se rechaza antes de cifrar', () => {
      const atLimit = Buffer.alloc(MAX_PLAINTEXT_BYTES, 1);
      const sealed = sealFile(atLimit, ctxA, v1);
      expect(openFile(sealed.object, sealed.envelope, ctxA, v1).length).toBe(MAX_PLAINTEXT_BYTES);
      const err = catchError(() => sealFile(Buffer.alloc(MAX_PLAINTEXT_BYTES + 1), ctxA, v1));
      expect(err).toBeInstanceOf(FileTooLargeError);
      expect((err as FileTooLargeError).getStatus()).toBe(413);
      expect((err as FileTooLargeError).limitBytes).toBe(MAX_PLAINTEXT_BYTES);
    });
  });

  describe('CP-1705 — nonces y claves de datos nuevos en cada cifrado', () => {
    it('cien cifrados del mismo contenido no repiten nonce, sobre ni texto cifrado', () => {
      const plaintext = Buffer.from('mismo contenido');
      const objectNonces = new Set<string>();
      const envelopeNonces = new Set<string>();
      const bodies = new Set<string>();
      for (let i = 0; i < 100; i += 1) {
        const { object, envelope } = sealFile(plaintext, ctxA, v1);
        objectNonces.add(object.subarray(5, 17).toString('hex'));
        envelopeNonces.add(envelope.subarray(7, 19).toString('hex'));
        bodies.add(object.subarray(17).toString('hex'));
      }
      expect(objectNonces.size).toBe(100);
      expect(envelopeNonces.size).toBe(100);
      expect(bodies.size).toBe(100);
    });
  });

  describe('CP-1706 — manipulación de cada parte', () => {
    const plaintext = Buffer.from('DNI frente: contenido de prueba');
    let sealed: ReturnType<typeof sealFile>;
    beforeAll(() => {
      sealed = sealFile(plaintext, ctxA, v1);
    });

    it.each([
      ['la marca', 0, 'malformed'],
      ['el byte de formato', 4, 'malformed'],
      ['el nonce', 5, 'authentication'],
      ['el texto cifrado', 20, 'authentication'],
      ['la etiqueta', -1, 'authentication'],
    ] as const)('un bit cambiado en %s del objeto', (_part, index, reason) => {
      const at = index < 0 ? sealed.object.length + index : index;
      expectIntegrity(() => openFile(flipped(sealed.object, at), sealed.envelope, ctxA, v1), reason);
    });

    it.each([
      ['la marca', 1, 'malformed'],
      ['el byte de formato', 4, 'malformed'],
      ['el nonce', 10, 'authentication'],
      ['la clave envuelta', 30, 'authentication'],
      ['la etiqueta', ENVELOPE_BYTES - 1, 'authentication'],
    ] as const)('un bit cambiado en %s del sobre', (_part, index, reason) => {
      expectIntegrity(() => openFile(sealed.object, flipped(sealed.envelope, index), ctxA, v1), reason);
    });

    it('la versión de clave cambiada en el sobre, a otra configurada, no abre', () => {
      const sealed12 = sealFile(plaintext, ctxA, v1v2Active1);
      const relabeled = Buffer.from(sealed12.envelope);
      relabeled.writeUInt16BE(2, 5);
      expectIntegrity(() => openFile(sealed12.object, relabeled, ctxA, v1v2Active1));
    });

    it('un objeto truncado o con bytes de más no abre', () => {
      expectIntegrity(() => openFile(sealed.object.subarray(0, sealed.object.length - 1), sealed.envelope, ctxA, v1));
      expectIntegrity(() => openFile(sealed.object.subarray(0, 20), sealed.envelope, ctxA, v1), 'malformed');
      expectIntegrity(() => openFile(Buffer.concat([sealed.object, Buffer.from([0])]), sealed.envelope, ctxA, v1));
      expectIntegrity(() => openFile(sealed.object, sealed.envelope.subarray(0, 66), ctxA, v1), 'malformed');
    });
  });

  describe('CP-1707 — datos asociados: intercambio y reasignación', () => {
    const sealedA = () => sealFile(Buffer.from('documento de A'), ctxA, v1);

    it('el objeto de A en el lugar de B, o el sobre de A en la fila de B, no abren', () => {
      const a = sealedA();
      const b = sealFile(Buffer.from('documento de B'), ctxB, v1);
      expectIntegrity(() => openFile(a.object, b.envelope, ctxB, v1));
      expectIntegrity(() => openFile(b.object, a.envelope, ctxB, v1));
      expectIntegrity(() => openFile(a.object, a.envelope, ctxB, v1));
      expectIntegrity(() => openFile(b.object, b.envelope, ctxA, v1));
    });

    it.each([
      ['otra inmobiliaria', { tenantId: 'tenant-b' }],
      ['otro registro', { fileId: 'file-z' }],
      ['otro dueño', { ownerId: 'person-z' }],
      ['otro tipo de dueño', { ownerType: 'Contract' }],
      ['otro propósito', { purpose: 'TicketPhoto' }],
      ['otra variante', { variant: 'Miniatura' }],
    ])('el mismo objeto leído con %s falla', (_label, change) => {
      const a = sealedA();
      expectIntegrity(() => openFile(a.object, a.envelope, { ...ctxA, ...change }, v1));
    });

    it('el contexto se compara por bytes: un campo partido distinto no abre', () => {
      const ctx = { ...ctxA, ownerType: 'Person', ownerId: 'x' };
      const a = sealFile(Buffer.from('x'), ctx, v1);
      expectIntegrity(() => openFile(a.object, a.envelope, { ...ctx, ownerType: 'Perso', ownerId: 'nx' }, v1));
    });

    it('rechaza un contexto incompleto sin cifrar ni descifrar nada', () => {
      const a = sealedA();
      for (const field of Object.keys(ctxA) as Array<keyof FileCryptoContext>) {
        const broken = { ...ctxA, [field]: '' };
        expect(() => sealFile(Buffer.from('x'), broken, v1)).toThrow(FileCryptoUsageError);
        expect(() => openFile(a.object, a.envelope, broken, v1)).toThrow(FileCryptoUsageError);
      }
      expect(() => sealFile(Buffer.from('x'), undefined as unknown as FileCryptoContext, v1)).toThrow(FileCryptoUsageError);
      expect(() => sealFile('texto' as unknown as Buffer, ctxA, v1)).toThrow(FileCryptoUsageError);
    });
  });

  describe('CP-1708 — clave maestra equivocada o de otra versión', () => {
    it('la misma versión con otra clave (otro ambiente) no abre, sin distinguirse de una manipulación', () => {
      const a = sealFile(Buffer.from('de este ambiente'), ctxA, v1);
      expectIntegrity(() => openFile(a.object, a.envelope, ctxA, otherEnv));
    });

    it('una versión que no está configurada falla con FILES_KEY_UNAVAILABLE', () => {
      const a = sealFile(Buffer.from('envuelto con v1'), ctxA, v1);
      const err = catchError(() => openFile(a.object, a.envelope, ctxA, onlyV2));
      expect(err).toBeInstanceOf(FileKeyUnavailableError);
      expect((err as FileKeyUnavailableError).reason).toBe('version-not-configured');
      expect((err as FileKeyUnavailableError).getStatus()).toBe(503);
      expect((err as FileKeyUnavailableError).getResponse()).toEqual({
        error: 'FILES_KEY_UNAVAILABLE',
        message: 'Los archivos no están disponibles en este momento.',
      });
    });

    it('lo nuevo se envuelve con la versión activa', () => {
      expect(sealFile(Buffer.from('x'), ctxA, v1v2Active1).keyVersion).toBe(1);
      const sealed = sealFile(Buffer.from('x'), ctxA, v1v2Active2);
      expect(sealed.keyVersion).toBe(2);
      expect(envelopeKeyVersion(sealed.envelope)).toBe(2);
    });
  });

  describe('CP-1709 — rotación: volver a envolver sin recifrar', () => {
    it('de v1 a v2, el objeto no cambia y sigue abriendo cuando se retira v1', () => {
      const plaintext = Buffer.from('contrato firmado escaneado');
      const original = sealFile(plaintext, ctxA, v1v2Active1);
      const objectBefore = Buffer.from(original.object);

      const rotated = rewrapEnvelope(original.envelope, ctxA, v1v2Active2);
      expect(rotated.keyVersion).toBe(2);
      expect(envelopeKeyVersion(rotated.envelope)).toBe(2);
      expect(original.object.equals(objectBefore)).toBe(true);

      expect(openFile(original.object, rotated.envelope, ctxA, v1v2Active2)).toEqual(plaintext);
      expect(openFile(original.object, rotated.envelope, ctxA, onlyV2)).toEqual(plaintext);
      // El sobre viejo necesita v1: con v1 retirada ya no abre.
      expect(() => openFile(original.object, original.envelope, ctxA, onlyV2)).toThrow(FileKeyUnavailableError);
      // Mientras v1 siga configurada, el sobre viejo también abre.
      expect(openFile(original.object, original.envelope, ctxA, v1v2Active2)).toEqual(plaintext);
    });

    it('el destino es siempre la versión activa: para volver a la 1 se activa la 1', () => {
      const original = sealFile(Buffer.from('x'), ctxA, v1v2Active2);
      const back = rewrapEnvelope(original.envelope, ctxA, v1v2Active1);
      expect(back.keyVersion).toBe(1);
      expect(openFile(original.object, back.envelope, ctxA, v1)).toEqual(Buffer.from('x'));
      // Sin la versión del sobre configurada no hay nada que volver a envolver.
      expect(() => rewrapEnvelope(original.envelope, ctxA, v1)).toThrow(FileKeyUnavailableError);
    });

    it('cada sobre nuevo tiene su propio nonce', () => {
      const original = sealFile(Buffer.from('x'), ctxA, v1);
      const a = rewrapEnvelope(original.envelope, ctxA, v1);
      const b = rewrapEnvelope(original.envelope, ctxA, v1);
      expect(a.envelope.subarray(7, 19).equals(b.envelope.subarray(7, 19))).toBe(false);
      expect(a.envelope.equals(original.envelope)).toBe(false);
    });

    it('un sobre manipulado o de otro registro no se vuelve a envolver', () => {
      const original = sealFile(Buffer.from('x'), ctxA, v1v2Active1);
      expectIntegrity(() => rewrapEnvelope(flipped(original.envelope, 40), ctxA, v1v2Active2));
      expectIntegrity(() => rewrapEnvelope(original.envelope, ctxB, v1v2Active2));
    });
  });

  describe('CP-1710 — cambio legítimo de dueño', () => {
    it('el sobre vuelve a envolverse para el dueño nuevo; el viejo deja de abrir', () => {
      const plaintext = Buffer.from('documento de la persona fusionada');
      const original = sealFile(plaintext, ctxA, v1);
      const owner = { ownerType: 'Person', ownerId: 'person-merged' };
      const moved = rewrapEnvelope(original.envelope, ctxA, v1, { owner });
      expect(openFile(original.object, moved.envelope, { ...ctxA, ...owner }, v1)).toEqual(plaintext);
      expectIntegrity(() => openFile(original.object, moved.envelope, ctxA, v1));
    });

    it('no permite cambiar la inmobiliaria ni el registro, ni un dueño vacío', () => {
      const original = sealFile(Buffer.from('x'), ctxA, v1);
      const sneaky = { ownerType: 'Person', ownerId: 'p', tenantId: 'tenant-b', fileId: 'file-z' };
      const moved = rewrapEnvelope(original.envelope, ctxA, v1, { owner: sneaky });
      // Lo que no es dueño se ignora: el sobre sigue atado a tenant-a y file-a.
      expect(openFile(original.object, moved.envelope, { ...ctxA, ownerId: 'p' }, v1)).toEqual(Buffer.from('x'));
      expect(() => rewrapEnvelope(original.envelope, ctxA, v1, { owner: { ownerType: 'Person', ownerId: '' } })).toThrow(
        FileCryptoUsageError,
      );
    });
  });

  describe('CP-1711 — vector fijo del formato 1', () => {
    // Generado una vez con la clave de prueba `testMasterKey('vector-v7')`, versión 7.
    // Si esta prueba falla, cambió el formato: lo ya guardado dejaría de abrir.
    const VECTOR_KEY = testMasterKey('vector-v7');
    const VECTOR_CTX: FileCryptoContext = {
      tenantId: 'tenant-vector',
      fileId: 'file-vector',
      purpose: 'PersonDocument',
      variant: 'Original',
      ownerType: 'Person',
      ownerId: 'person-vector',
    };
    const VECTOR_PLAINTEXT = 'Realfy: vector de prueba del formato 1.';
    const VECTOR_OBJECT = Buffer.from(
      '52465946012c5dcb139a0cc4507b4990be8ff0d3e94adb0538bdbcef0c4086747d61244bb0fcf38c57b0e32d45814e6c195a82deb5e973f733f0c39c7fada6d4fcbbf8c894e88915',
      'hex',
    );
    const VECTOR_ENVELOPE = Buffer.from(
      '5246594b01000759104bce43ddd5f8394ffbd030503151cc49c87f68fd10a2f51b9c7793934f54dd0b5bd88528e4b1ed8e6ab62178314a3579239b84bcfa4156715270',
      'hex',
    );

    it('la versión actual del código lo abre', async () => {
      const keys = await readyKeyring(keyEnv({ 7: VECTOR_KEY }, 7));
      expect(openFile(VECTOR_OBJECT, VECTOR_ENVELOPE, VECTOR_CTX, keys).toString('utf8')).toBe(VECTOR_PLAINTEXT);
    });

    it('se abre siguiendo solo la especificación escrita, con node:crypto', () => {
      const field = (s: string | Buffer) => {
        const bytes = typeof s === 'string' ? Buffer.from(s, 'utf8') : s;
        const len = Buffer.alloc(2);
        len.writeUInt16BE(bytes.length);
        return Buffer.concat([len, bytes]);
      };
      const gcm = (key: Buffer, data: Buffer, headerLen: number, aad: Buffer) => {
        const nonce = data.subarray(headerLen, headerLen + 12);
        const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
        decipher.setAAD(aad);
        decipher.setAuthTag(data.subarray(data.length - 16));
        return Buffer.concat([decipher.update(data.subarray(headerLen + 12, data.length - 16)), decipher.final()]);
      };
      const kek = Buffer.from(hkdfSync('sha256', VECTOR_KEY, Buffer.from('realfy/keyring/v1'), 'realfy/kek/files', 32));
      const envHeader = VECTOR_ENVELOPE.subarray(0, 7);
      expect(envHeader.toString('hex')).toBe('5246594b010007');
      const dek = gcm(
        kek,
        VECTOR_ENVELOPE,
        7,
        Buffer.concat(['realfy/dek/v1', envHeader, 'tenant-vector', 'file-vector', 'Person', 'person-vector'].map(field)),
      );
      const objHeader = VECTOR_OBJECT.subarray(0, 5);
      expect(objHeader.toString('hex')).toBe('5246594601');
      const plain = gcm(
        dek,
        VECTOR_OBJECT,
        5,
        Buffer.concat(['realfy/file/v1', objHeader, 'tenant-vector', 'file-vector', 'PersonDocument', 'Original'].map(field)),
      );
      expect(plain.toString('utf8')).toBe(VECTOR_PLAINTEXT);
    });
  });

  describe('fuente de claves', () => {
    it('cada operación borra la copia de la subclave que pidió', () => {
      const handed: Buffer[] = [];
      const spy: FileKeySource = {
        activeVersion: () => v1.activeVersion(),
        fileKey: (version) => {
          const key = v1.fileKey(version);
          handed.push(key);
          return key;
        },
      };
      const sealed = sealFile(Buffer.from('x'), ctxA, spy);
      openFile(sealed.object, sealed.envelope, ctxA, spy);
      rewrapEnvelope(sealed.envelope, ctxA, spy);
      // Sellar: envolver. Abrir: desenvolver. Volver a envolver: desenvolver, envolver y verificar.
      expect(handed.length).toBe(5);
      for (const key of handed) expect(key.equals(Buffer.alloc(32))).toBe(true);
    });
  });
});
