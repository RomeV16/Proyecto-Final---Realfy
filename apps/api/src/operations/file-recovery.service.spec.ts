import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileIntegrityError, FileKeyUnavailableError } from '../common/file-crypto/errors';
import { ObjectMissingError, StorageUnavailableError } from '../common/storage/object-storage';
import { FileRecoveryService } from './file-recovery.service';
import { PurgeRowError } from './files-purge.service';

const FILE_ID = '0b0f3c1e-5d2a-4f6b-9c1d-123456789abc';
const PLAIN = Buffer.from('contenido secreto');
const OBJECT = Buffer.from('objeto cifrado');

function makeFile(overrides: Record<string, unknown> = {}) {
  return {
    id: FILE_ID,
    tenantId: 'tenant-1',
    status: 'Listo',
    objectKey: 'k',
    storedSha256: createHash('sha256').update(OBJECT).digest('hex'),
    dekWrapped: Buffer.from('dek'),
    purpose: 'PersonDocument',
    variant: 'Original',
    ownerType: 'Person',
    ownerId: 'p1',
    mimeType: 'application/pdf',
    ...overrides,
  };
}

describe('CP-4903 — FileRecoveryService: descifrado del operador', () => {
  let dir: string;
  let previousDir: string | undefined;
  let file: ReturnType<typeof makeFile> | null;
  const findFirst = jest.fn();
  const open = jest.fn();
  const record = jest.fn();
  const recordQuietly = jest.fn();
  const get = jest.fn();
  let service: FileRecoveryService;

  beforeEach(() => {
    previousDir = process.env.FILES_RECOVERY_DIR;
    dir = mkdtempSync(join(tmpdir(), 'recup-'));
    process.env.FILES_RECOVERY_DIR = dir;
    file = makeFile();
    findFirst.mockReset().mockImplementation(async () => file);
    open.mockReset().mockResolvedValue(Buffer.from(PLAIN));
    record.mockReset().mockResolvedValue(undefined);
    recordQuietly.mockReset().mockResolvedValue(undefined);
    get.mockReset().mockResolvedValue(OBJECT);
    service = new FileRecoveryService(
      { baseClient: { storedFile: { findFirst } } } as never,
      { forTenantWithoutRequest: () => ({ open }) } as never,
      { record, recordQuietly } as never,
      { get } as never,
    );
  });

  afterEach(() => {
    if (previousDir === undefined) delete process.env.FILES_RECOVERY_DIR;
    else process.env.FILES_RECOVERY_DIR = previousDir;
    rmSync(dir, { recursive: true, force: true });
  });

  const ask = (patch: Record<string, unknown> = {}) =>
    service.decrypt({ fileId: FILE_ID, out: join(dir, 'salida.pdf'), confirm: FILE_ID, operator: 'ana', ...patch });

  const codeOf = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(PurgeRowError);
    return (err as PurgeRowError).code;
  };

  it('descifra al directorio de recuperación, registra el acceso concedido y entrega el contenido con permisos 0600', async () => {
    const result = await ask();
    expect(result).toEqual({ fileId: FILE_ID, mimeType: 'application/pdf', bytes: PLAIN.length });
    expect(readFileSync(join(dir, 'salida.pdf'))).toEqual(PLAIN);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'Granted', action: 'Download', actor: { type: 'Operator', id: 'ana', role: null }, subjectId: FILE_ID }),
    );
  });

  it('exige quién lo pide, un id válido y la confirmación escrita, antes de tocar nada', async () => {
    expect(await codeOf(ask({ operator: '   ' }))).toBe('OPERATOR_REQUIRED');
    expect(await codeOf(ask({ operator: null }))).toBe('OPERATOR_REQUIRED');
    expect(await codeOf(ask({ fileId: 'no-es-uuid', confirm: 'no-es-uuid' }))).toBe('FILE_ID_INVALID');
    expect(await codeOf(ask({ confirm: 'otra cosa' }))).toBe('CONFIRMATION_REQUIRED');
    expect(await codeOf(ask({ confirm: null }))).toBe('CONFIRMATION_REQUIRED');
    expect(findFirst).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it.each([
    ['una ruta relativa', 'salida.pdf'],
    ['una subcarpeta', 'sub/salida.pdf'],
    ['un nombre con retroceso', '../salida.pdf'],
    ['un nombre con caracteres no permitidos', 'sali da.pdf'],
  ])('rechaza el destino fuera del directorio de recuperación: %s', async (_name, rel) => {
    const out = rel === 'salida.pdf' ? rel : join(dir, rel);
    expect(await codeOf(ask({ out }))).toBe('OUTPUT_OUTSIDE_RECOVERY_DIR');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('rechaza un destino con segmentos sin normalizar aunque resuelva dentro del directorio', async () => {
    expect(await codeOf(ask({ out: `${dir}/./salida.pdf` }))).toBe('OUTPUT_OUTSIDE_RECOVERY_DIR');
  });

  it('se niega si el directorio de recuperación es accesible por otros usuarios', async () => {
    chmodSync(dir, 0o755);
    expect(await codeOf(ask())).toBe('OUTPUT_NOT_WRITABLE');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('informa archivo inexistente o que no está listo', async () => {
    file = null;
    expect(await codeOf(ask())).toBe('FILE_NOT_FOUND');
    file = makeFile({ status: 'Pendiente' });
    expect(await codeOf(ask())).toBe('FILE_NOT_FOUND');
  });

  it('no pisa un destino que ya existe y no registra ningún acceso', async () => {
    writeFileSync(join(dir, 'salida.pdf'), 'previo');
    expect(await codeOf(ask())).toBe('OUTPUT_NOT_WRITABLE');
    expect(readFileSync(join(dir, 'salida.pdf'), 'utf8')).toBe('previo');
    expect(record).not.toHaveBeenCalled();
    expect(recordQuietly).not.toHaveBeenCalled();
  });

  it.each([
    ['la clave no está disponible', new FileKeyUnavailableError('key-missing'), 'KEY_UNAVAILABLE'],
    ['el objeto falta', new ObjectMissingError(), 'STORAGE'],
    ['el almacén no responde', new StorageUnavailableError(), 'STORAGE'],
    ['el descifrado falla', new Error('boom'), 'DECRYPT_FAILED'],
  ])('registra el rechazo y borra el destino cuando %s', async (_name, error, reason) => {
    get.mockRejectedValueOnce(error);
    expect(await codeOf(ask())).toBe(reason);
    expect(recordQuietly).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'Denied', reason }));
    expect(record).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'salida.pdf'))).toBe(false);
  });

  it('trata un hash distinto del guardado como integridad rota', async () => {
    file = makeFile({ storedSha256: 'a'.repeat(64) });
    expect(await codeOf(ask())).toBe('DECRYPT_FAILED');
    expect(open).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'salida.pdf'))).toBe(false);
  });

  it('si el descifrado lanza un error de integridad lo registra como rechazado', async () => {
    open.mockRejectedValueOnce(new FileIntegrityError('authentication'));
    expect(await codeOf(ask())).toBe('DECRYPT_FAILED');
    expect(recordQuietly).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'Denied', reason: 'DECRYPT_FAILED' }));
  });

  it('no entrega nada si no puede dejar la fila del acceso concedido', async () => {
    record.mockRejectedValueOnce(new Error('registro caído'));
    await expect(ask()).rejects.toThrow('registro caído');
    expect(existsSync(join(dir, 'salida.pdf'))).toBe(false);
  });
});
