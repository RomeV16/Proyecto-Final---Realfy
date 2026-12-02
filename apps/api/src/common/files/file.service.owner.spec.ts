import { ConflictException, NotFoundException } from '@nestjs/common';
import { FileService } from './file.service';

const row = (id: string, variant = 'Original') => ({
  id,
  purpose: 'PersonDocument',
  variant,
  ownerType: 'Person',
  ownerId: 'p-old',
  dekWrapped: new Uint8Array([1, 2, 3]),
});

function build(rows: Array<ReturnType<typeof row>>, updateCount = 1) {
  const tx = {
    storedFile: {
      findMany: jest.fn().mockResolvedValue(rows),
      updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
      findFirst: jest.fn().mockResolvedValue({ sharedWith: ['Inquilino'] }),
    },
    sensitiveAccessLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const crypto = {
    rewrap: jest.fn(async (envelope: Uint8Array) => ({ envelope: Buffer.from([9, 9, 9]), previous: Buffer.from(envelope), changed: true })),
  };
  const prisma = { client: { ...tx, $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) } };
  const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u1', getUserRoles: () => ['Admin'], getIpAddress: () => '10.0.0.1' };
  const files = new FileService(prisma as any, tenantContext as any, crypto as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  return { files, tx, crypto, prisma };
}

describe('FileService.reassignOwner: la fusión vuelve a envolver la clave (S3)', () => {
  it('CP-4348 — vuelve a envolver cada fila para el dueño nuevo con comparar e intercambiar, repunta el dueño y deja una fila Rewrap', async () => {
    const { files, tx, crypto } = build([row('f-1')]);
    await files.reassignOwner(tx as any, 'f-1', 'p-new');
    expect(crypto.rewrap).toHaveBeenCalledWith(expect.any(Uint8Array), expect.objectContaining({ fileId: 'f-1', ownerId: 'p-old' }), {
      owner: { ownerType: 'Person', ownerId: 'p-new' },
    });
    expect(tx.storedFile.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'f-1', dekWrapped: expect.any(Uint8Array) }), data: expect.objectContaining({ ownerId: 'p-new' }) }),
    );
    expect(tx.sensitiveAccessLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'Rewrap', outcome: 'Granted', subjectId: 'f-1' }) });
  });

  it('CP-4348 — si otro proceso cambió el sobre (ninguna fila cambia), lanza 409 y no escribe el registro; sin filas, 404', async () => {
    const lost = build([row('f-1')], 0);
    await expect(lost.files.reassignOwner(lost.tx as any, 'f-1', 'p-new')).rejects.toBeInstanceOf(ConflictException);
    expect(lost.tx.sensitiveAccessLog.create).not.toHaveBeenCalled();
    const none = build([]);
    await expect(none.files.reassignOwner(none.tx as any, 'f-1', 'p-new')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('CP-4348 — un error del cifrado (clave ausente o sobre que no abre) sube sin escribir nada', async () => {
    const { files, tx, crypto } = build([row('f-1')]);
    crypto.rewrap.mockRejectedValueOnce(new Error('FILES_KEY_UNAVAILABLE'));
    await expect(files.reassignOwner(tx as any, 'f-1', 'p-new')).rejects.toThrow('FILES_KEY_UNAVAILABLE');
    expect(tx.storedFile.updateMany).not.toHaveBeenCalled();
  });
});

describe('FileService.setSharedWith', () => {
  it('CP-4336 — escribe el cambio y una fila por tipo de cambio: Share al sumar y Unshare al quitar', async () => {
    const { files, tx } = build([]);
    await files.setSharedWith('f-1', ['Propietario']);
    expect(tx.storedFile.updateMany).toHaveBeenCalledWith({ where: { id: 'f-1' }, data: { sharedWith: ['Propietario'] } });
    expect(tx.sensitiveAccessLog.create.mock.calls.map((c: any) => c[0].data.action)).toEqual(['Share', 'Unshare']);
  });

  it('CP-4336 — sin cambios no escribe nada; un archivo inexistente da 404', async () => {
    const same = build([]);
    await same.files.setSharedWith('f-1', ['Inquilino', 'Inquilino']);
    expect(same.tx.storedFile.updateMany).not.toHaveBeenCalled();
    const missing = build([]);
    missing.tx.storedFile.findFirst.mockResolvedValueOnce(null);
    await expect(missing.files.setSharedWith('f-9', [])).rejects.toBeInstanceOf(NotFoundException);
  });
});
