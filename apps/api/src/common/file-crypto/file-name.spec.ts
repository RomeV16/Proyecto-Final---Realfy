import { type FileCryptoContext, openFile, openFileName, rewrapEnvelope, sealFile } from './envelope';
import { FileCryptoUsageError, FileIntegrityError } from './errors';
import { keyEnv, readyKeyring, testMasterKey } from './file-crypto.testing';
import { MAX_NAME_BYTES, NAME_OVERHEAD_BYTES } from './format';
import type { KeyringService } from './keyring.service';

const ctxA: FileCryptoContext = {
  tenantId: 'tenant-a',
  fileId: 'file-a',
  purpose: 'PersonDocument',
  variant: 'Original',
  ownerType: 'Person',
  ownerId: 'person-a',
};
const ctxB: FileCryptoContext = { ...ctxA, fileId: 'file-b' };

function integrityReason(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(FileIntegrityError);
    return (err as FileIntegrityError).reason;
  }
  throw new Error('se esperaba un error de integridad');
}

function flipped(buf: Buffer, index: number): Buffer {
  const copy = Buffer.from(buf);
  copy[index] ^= 0x01;
  return copy;
}

/**
 * Nombre original cifrado con la clave de datos del propio archivo (plan de documentos, §3.2; ADR-0024): la base no
 * guarda «DNI de Fulano.jpg» en claro, y el nombre no se puede mover a otro archivo ni leerse como contenido.
 */
describe('CP-3352 — nombre original cifrado con la clave de datos del archivo', () => {
  let keys: KeyringService;
  let rotated: KeyringService;

  beforeAll(async () => {
    keys = await readyKeyring(keyEnv({ 1: testMasterKey('nombres-v1') }, 1));
    rotated = await readyKeyring(keyEnv({ 1: testMasterKey('nombres-v1'), 2: testMasterKey('nombres-v2') }, 2));
  });

  it('ida y vuelta con acentos, eñes y emoji; el nombre viaja aparte del contenido y no lo contiene en claro', () => {
    const name = 'DNI de Peña — frente 📄.jpg';
    const sealed = sealFile(Buffer.from('contenido'), ctxA, keys, { name });
    expect(sealed.name).toBeInstanceOf(Buffer);
    expect(sealed.name!.length).toBe(Buffer.byteLength(name, 'utf8') + NAME_OVERHEAD_BYTES);
    expect(sealed.name!.toString('latin1')).not.toContain('Pe');
    expect(openFileName(sealed.name!, sealed.envelope, ctxA, keys)).toBe(name);
    expect(openFile(sealed.object, sealed.envelope, ctxA, keys).toString()).toBe('contenido');
  });

  it('sin nombre no hay nombre cifrado', () => {
    expect(sealFile(Buffer.from('x'), ctxA, keys).name).toBeUndefined();
  });

  it('el nombre de A no abre en el registro B ni con el sobre de B, y un byte cambiado no abre', () => {
    const a = sealFile(Buffer.from('a'), ctxA, keys, { name: 'a.pdf' });
    const b = sealFile(Buffer.from('b'), ctxB, keys, { name: 'b.pdf' });
    expect(integrityReason(() => openFileName(a.name!, a.envelope, ctxB, keys))).toBe('authentication');
    expect(integrityReason(() => openFileName(a.name!, b.envelope, ctxB, keys))).toBe('authentication');
    expect(integrityReason(() => openFileName(a.name!, a.envelope, { ...ctxA, tenantId: 'tenant-b' }, keys))).toBe(
      'authentication',
    );
    for (const index of [6, 20, a.name!.length - 1]) {
      expect(integrityReason(() => openFileName(flipped(a.name!, index), a.envelope, ctxA, keys))).toBe('authentication');
    }
  });

  it('CP-3399 — el nombre queda atado al propósito y a la variante: con otro propósito u otra variante no abre (B4)', () => {
    const a = sealFile(Buffer.from('a'), ctxA, keys, { name: 'DNI.jpg' });
    expect(integrityReason(() => openFileName(a.name!, a.envelope, { ...ctxA, purpose: 'PropertyPhoto' }, keys))).toBe('authentication');
    expect(integrityReason(() => openFileName(a.name!, a.envelope, { ...ctxA, variant: 'Miniatura' }, keys))).toBe('authentication');
  });

  it('el nombre no se lee como contenido ni el contenido como nombre: la marca es distinta', () => {
    const a = sealFile(Buffer.from('contenido'), ctxA, keys, { name: 'a.pdf' });
    expect(integrityReason(() => openFile(a.name!, a.envelope, ctxA, keys))).toBe('malformed');
    expect(integrityReason(() => openFileName(a.object, a.envelope, ctxA, keys))).toBe('malformed');
  });

  it('volver a envolver la clave de datos (rotación o dueño nuevo) no toca el nombre: sigue abriendo con el sobre nuevo', () => {
    const a = sealFile(Buffer.from('a'), ctxA, keys, { name: 'garantía.pdf' });
    const moved = rewrapEnvelope(a.envelope, ctxA, rotated, { owner: { ownerType: 'Person', ownerId: 'person-z' } });
    expect(moved.changed).toBe(true);
    const ctxZ = { ...ctxA, ownerId: 'person-z' };
    expect(openFileName(a.name!, moved.envelope, ctxZ, rotated)).toBe('garantía.pdf');
    expect(integrityReason(() => openFileName(a.name!, moved.envelope, ctxA, rotated))).toBe('authentication');
  });

  it('un nombre vacío o más largo que el tope es un error de uso, antes de cifrar', () => {
    expect(() => sealFile(Buffer.from('x'), ctxA, keys, { name: '' })).toThrow(FileCryptoUsageError);
    expect(() => sealFile(Buffer.from('x'), ctxA, keys, { name: 'a'.repeat(MAX_NAME_BYTES + 1) })).toThrow(
      FileCryptoUsageError,
    );
    const atLimit = 'ñ'.repeat(MAX_NAME_BYTES / 2);
    const sealed = sealFile(Buffer.from('x'), ctxA, keys, { name: atLimit });
    expect(openFileName(sealed.name!, sealed.envelope, ctxA, keys)).toBe(atLimit);
  });

  it('un nombre cifrado truncado o con bytes de más no abre', () => {
    const a = sealFile(Buffer.from('a'), ctxA, keys, { name: 'a.pdf' });
    expect(integrityReason(() => openFileName(a.name!.subarray(0, NAME_OVERHEAD_BYTES), a.envelope, ctxA, keys))).toBe(
      'malformed',
    );
    expect(integrityReason(() => openFileName(Buffer.concat([a.name!, Buffer.from([0])]), a.envelope, ctxA, keys))).toBe(
      'authentication',
    );
  });
});
