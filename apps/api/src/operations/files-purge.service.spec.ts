import { createHash } from 'node:crypto';
import {
  FilesPurgeService,
  PurgeRowError,
  assertLegacyKey,
  errorCode,
  implicitThumbKey,
} from './files-purge.service';

const OBJECT = Buffer.from('objeto cifrado');
const HASH = createHash('sha256').update(OBJECT).digest('hex');
const OLD = new Date(Date.now() - 30 * 24 * 3600 * 1000);

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    tenantId: 'tid',
    status: 'Listo',
    deletedAt: null,
    createdAt: OLD,
    legacyObjectKey: 'tid/docs/original.pdf',
    objectKey: 'new-key',
    storedSha256: HASH,
    dekWrapped: Buffer.from('dek'),
    sizeBytes: 5,
    purpose: 'PersonDocument',
    variant: 'Original',
    ownerType: 'Person',
    ownerId: 'p1',
    ...overrides,
  };
}

describe('CP-4904 — purga de originales en claro: claves y códigos', () => {
  it('assertLegacyKey acepta claves de la inmobiliaria en la primera o la segunda posición', () => {
    expect(() => assertLegacyKey('tid/a/b.pdf', 'tid')).not.toThrow();
    expect(() => assertLegacyKey('docs/tid/b.pdf', 'tid')).not.toThrow();
  });

  it.each([
    ['', 'LEGACY_KEY_UNEXPECTED'],
    ['solo', 'LEGACY_KEY_UNEXPECTED'],
    ['tid//x', 'LEGACY_KEY_UNEXPECTED'],
    ['tid/../x', 'LEGACY_KEY_UNEXPECTED'],
    ['tid/./x', 'LEGACY_KEY_UNEXPECTED'],
    ['tid\\x', 'LEGACY_KEY_UNEXPECTED'],
    ['tid/x\u0000y', 'LEGACY_KEY_UNEXPECTED'],
    [`tid/${'a'.repeat(501)}`, 'LEGACY_KEY_UNEXPECTED'],
    ['otra/x/y.pdf', 'LEGACY_KEY_FOREIGN_TENANT'],
  ])('assertLegacyKey rechaza %j con %s', (key, code) => {
    expect(() => assertLegacyKey(key, 'tid')).toThrow(expect.objectContaining({ code }));
  });

  it('implicitThumbKey deriva la miniatura solo de claves original.<ext>', () => {
    expect(implicitThumbKey('t/foto/original.jpg')).toBe('t/foto/thumb.jpg');
    expect(implicitThumbKey('t/foto/otro.jpg')).toBeNull();
    expect(implicitThumbKey('t/foto/original.demasiado')).toBeNull();
    expect(implicitThumbKey(null)).toBeNull();
  });

  it('errorCode toma el código sin el mensaje', () => {
    expect(errorCode(new PurgeRowError('X'))).toBe('X');
    expect(errorCode({ response: { error: 'DE_RESPUESTA' } })).toBe('DE_RESPUESTA');
    expect(errorCode(new TypeError('con datos@personales.com'))).toBe('TypeError');
    expect(errorCode(null)).toBe('object');
    expect(errorCode('texto')).toBe('string');
  });
});

describe('CP-4905 — FilesPurgeService: verificación, registro y borrado', () => {
  let files: Array<ReturnType<typeof row>>;
  const findMany = jest.fn();
  const updateMany = jest.fn();
  const tenantFind = jest.fn();
  const open = jest.fn();
  const exists = jest.fn();
  const del = jest.fn();
  const record = jest.fn();
  const recordQuietly = jest.fn();
  const get = jest.fn();
  let service: FilesPurgeService;

  beforeEach(() => {
    files = [row()];
    findMany.mockReset().mockImplementation(async ({ where, take }: { where: { id: { gt: string } }; take: number }) =>
      files.filter((f) => f.id > where.id.gt).slice(0, take));
    updateMany.mockReset().mockResolvedValue({ count: 1 });
    tenantFind.mockReset().mockResolvedValue({ id: 'tid' });
    open.mockReset().mockResolvedValue(Buffer.alloc(5, 1));
    exists.mockReset().mockResolvedValue(true);
    del.mockReset().mockResolvedValue(undefined);
    record.mockReset().mockResolvedValue(undefined);
    recordQuietly.mockReset().mockResolvedValue(undefined);
    get.mockReset().mockResolvedValue(OBJECT);
    service = new FilesPurgeService(
      { baseClient: { storedFile: { findMany, updateMany }, tenant: { findFirst: tenantFind } } } as never,
      { forTenantWithoutRequest: () => ({ open }) } as never,
      { exists, delete: del } as never,
      { record, recordQuietly } as never,
      { get } as never,
    );
  });

  it('borra el original y la miniatura hermana, registra una fila Purge por objeto y limpia la anotación', async () => {
    const report = await service.purge({ dryRun: false, operator: 'ana' });
    expect(report).toMatchObject({ verificadas: 1, objetosBorrados: 2, errores: 0, yaBorradas: 0, recientes: 0 });
    expect(del.mock.calls.map((c) => c[0])).toEqual(['tid/docs/original.pdf', 'tid/docs/thumb.jpg']);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'Purge', outcome: 'Granted', actor: { type: 'Operator', id: 'ana', role: null } }));
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'f1' }, data: { legacyObjectKey: null } });
  });

  it('en seco cuenta y verifica pero no borra, no registra ni escribe', async () => {
    const report = await service.purge({ dryRun: true });
    expect(report).toMatchObject({ dryRun: true, verificadas: 1, objetosBorrados: 2 });
    expect(del).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('no busca miniatura para propósitos sin miniatura hermana', async () => {
    files = [row({ purpose: 'Invoice' })];
    const report = await service.purge({ dryRun: false });
    expect(report.objetosBorrados).toBe(1);
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('deja intacto un archivo cifrado hace menos de la edad mínima', async () => {
    files = [row({ createdAt: new Date() })];
    const report = await service.purge({ dryRun: false });
    expect(report).toMatchObject({ recientes: 1, verificadas: 0 });
    expect(del).not.toHaveBeenCalled();
    const custom = await service.purge({ dryRun: false, minAgeDays: 0 });
    expect(custom.verificadas).toBe(1);
  });

  it('si ningún objeto sigue en el bucket quita la anotación y lo cuenta como ya borrado', async () => {
    exists.mockResolvedValue(false);
    const report = await service.purge({ dryRun: false });
    expect(report.yaBorradas).toBe(1);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    updateMany.mockClear();
    expect((await service.purge({ dryRun: true })).yaBorradas).toBe(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['archivo no listo', { status: 'Pendiente' }, undefined, 'FILE_NOT_READY'],
    ['hash distinto', { storedSha256: 'b'.repeat(64) }, undefined, 'STORED_HASH_MISMATCH'],
    ['tamaño distinto', { sizeBytes: 99 }, undefined, 'SIZE_MISMATCH'],
    ['clave de otra inmobiliaria', { legacyObjectKey: 'ajena/docs/original.pdf' }, undefined, 'LEGACY_KEY_FOREIGN_TENANT'],
  ])('informa %s sin borrar nada', async (_n, patch, _x, code) => {
    files = [row(patch)];
    const report = await service.purge({ dryRun: false });
    expect(report).toMatchObject({ errores: 1, verificadas: 0, detalle: [{ id: 'f1', codigo: code }] });
    expect(del).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('un archivo dado de baja se purga sin verificar el objeto cifrado', async () => {
    files = [row({ deletedAt: new Date(), status: 'Pendiente' })];
    const report = await service.purge({ dryRun: false });
    expect(report).toMatchObject({ verificadas: 1, errores: 0 });
    expect(get).not.toHaveBeenCalled();
  });

  it('si no puede registrar la intención no borra', async () => {
    record.mockRejectedValue(new Error('registro caído'));
    const report = await service.purge({ dryRun: false });
    expect(report.detalle).toEqual([{ id: 'f1', codigo: 'Error' }]);
    expect(del).not.toHaveBeenCalled();
  });

  it('si el borrado falla deja una fila Denied y no limpia la anotación', async () => {
    del.mockRejectedValue(new PurgeRowError('STORAGE_DOWN'));
    const report = await service.purge({ dryRun: false });
    expect(report.detalle).toEqual([{ id: 'f1', codigo: 'STORAGE_DOWN' }]);
    expect(recordQuietly).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'Denied', reason: 'STORAGE' }));
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('recorre en lotes y limita a una inmobiliaria por slug', async () => {
    files = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })];
    const report = await service.purge({ dryRun: true, tenantSlug: 'mi-inmo', batch: 2 });
    expect(report.verificadas).toBe(3);
    expect(findMany).toHaveBeenCalledTimes(3);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ tenantId: 'tid' });
  });

  it('una inmobiliaria inexistente aborta la corrida', async () => {
    tenantFind.mockResolvedValue(null);
    await expect(service.purge({ dryRun: true, tenantSlug: 'nada' })).rejects.toMatchObject({ code: 'TENANT_NOT_FOUND' });
  });
});
