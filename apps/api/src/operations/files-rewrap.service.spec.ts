import { createHash } from 'node:crypto';
import { FilesRewrapService } from './files-rewrap.service';

const OBJECT = Buffer.from('objeto');
const HASH = createHash('sha256').update(OBJECT).digest('hex');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'f1', tenantId: 't', purpose: 'PersonDocument', variant: 'Original', ownerType: 'Person', ownerId: 'p',
    objectKey: 'k', storedSha256: HASH, dekWrapped: Buffer.from('viejo'), ...overrides,
  };
}

describe('CP-4906 — FilesRewrapService: nueva envoltura de las claves de datos', () => {
  const queryRaw = jest.fn();
  const findFirst = jest.fn();
  const updateMany = jest.fn();
  const logCreate = jest.fn();
  const rewrap = jest.fn();
  const open = jest.fn();
  const get = jest.fn();
  let activeVersion = 2;
  let configured = [1, 2];
  let service: FilesRewrapService;

  beforeEach(() => {
    activeVersion = 2;
    configured = [1, 2];
    queryRaw.mockReset();
    findFirst.mockReset().mockResolvedValue(row());
    updateMany.mockReset().mockResolvedValue({ count: 1 });
    logCreate.mockReset().mockResolvedValue({});
    rewrap.mockReset().mockResolvedValue({ changed: true, previous: Buffer.from('viejo'), envelope: Buffer.from('nuevo') });
    open.mockReset().mockResolvedValue(Buffer.alloc(3, 7));
    get.mockReset().mockResolvedValue(OBJECT);
    const db = {
      $queryRaw: queryRaw,
      storedFile: { findFirst },
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ storedFile: { updateMany }, sensitiveAccessLog: { create: logCreate } }),
    };
    service = new FilesRewrapService(
      { baseClient: db } as never,
      { forTenantWithoutRequest: () => ({ rewrap, open }) } as never,
      { activeVersion: () => activeVersion, configuredVersions: () => configured } as never,
      { get } as never,
    );
  });

  /** count(from) inicial, ids del lote, ids vacíos, count(from) final. */
  const script = (found: number, ids: string[], remaining: number) =>
    queryRaw.mockResolvedValueOnce([{ n: found }]).mockResolvedValueOnce(ids.map((id) => ({ id }))).mockResolvedValueOnce([]).mockResolvedValueOnce([{ n: remaining }]);

  it('versionCounts devuelve la cantidad de archivos por versión', async () => {
    queryRaw.mockResolvedValueOnce([{ v: 1, n: 3 }, { v: 2, n: 9 }]);
    expect(await service.versionCounts()).toEqual([{ version: 1, archivos: 3 }, { version: 2, archivos: 9 }]);
  });

  it.each([
    ['la versión de destino no es la activa', { fromVersion: 1, toVersion: 1 }, 'TARGET_NOT_ACTIVE', () => { activeVersion = 2; }],
    ['origen y destino son la misma', { fromVersion: 2, toVersion: 2 }, 'SAME_VERSION', () => undefined],
    ['falta la clave de origen', { fromVersion: 5, toVersion: 2 }, 'SOURCE_KEY_MISSING', () => undefined],
  ])('rechaza cuando %s', async (_n, options, code, setup) => {
    setup();
    await expect(service.rewrap(options)).rejects.toMatchObject({ code });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('vuelve a envolver, registra la fila Rewrap y verifica con el sobre nuevo', async () => {
    script(1, ['f1'], 0);
    const report = await service.rewrap({ fromVersion: 1, toVersion: 2, operator: 'ana' });
    expect(report).toMatchObject({ encontrados: 1, reenvueltos: 1, conflictos: 0, errores: 0, restantes: 0, detalle: [] });
    expect(updateMany.mock.calls[0][0].data.dekWrapped).toEqual(new Uint8Array(Buffer.from('nuevo')));
    expect(logCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'Rewrap', actorId: 'ana', actorType: 'Operator', outcome: 'Granted' }) });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('en seco solo cuenta', async () => {
    queryRaw.mockResolvedValueOnce([{ n: 4 }]).mockResolvedValueOnce([{ n: 4 }]);
    const report = await service.rewrap({ fromVersion: 1, toVersion: 2, dryRun: true });
    expect(report).toMatchObject({ dryRun: true, encontrados: 4, reenvueltos: 0, restantes: 4 });
    expect(rewrap).not.toHaveBeenCalled();
  });

  it('un sobre que ya está en la versión nueva no se escribe', async () => {
    rewrap.mockResolvedValue({ changed: false });
    script(1, ['f1'], 0);
    const report = await service.rewrap({ fromVersion: 1, toVersion: 2 });
    expect(report.reenvueltos).toBe(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('cuenta un conflicto cuando otro proceso cambió el sobre y no registra nada', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    script(1, ['f1'], 1);
    const report = await service.rewrap({ fromVersion: 1, toVersion: 2 });
    expect(report).toMatchObject({ conflictos: 1, reenvueltos: 0, restantes: 1 });
    expect(logCreate).not.toHaveBeenCalled();
  });

  it('informa fila inexistente y hash distinto con su código, sin mensaje', async () => {
    findFirst.mockResolvedValueOnce(null);
    findFirst.mockResolvedValueOnce(row({ id: 'f2', storedSha256: 'c'.repeat(64) }));
    findFirst.mockResolvedValueOnce({ dekWrapped: Buffer.from('nuevo') });
    script(2, ['f1', 'f2'], 1);
    const report = await service.rewrap({ fromVersion: 1, toVersion: 2 });
    expect(report.errores).toBe(2);
    expect(report.detalle).toEqual([{ id: 'f1', codigo: 'FILE_NOT_FOUND' }, { id: 'f2', codigo: 'STORED_HASH_MISMATCH' }]);
  });
});
