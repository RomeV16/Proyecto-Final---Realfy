import { PropertiesService } from './properties.service';

interface Media {
  id: string;
  propertyId: string;
  fileId?: string | null;
  sortOrder: number;
  isPrimary: boolean;
  createdAt: Date;
  deletedAt?: Date;
  deletedById?: string | null;
}

/** Cliente de Prisma mínimo con las imágenes de una propiedad en memoria. */
function createFixture(initial: Media[]) {
  // `rows` son las filas vivas; lo marcado con `deletedAt` pasa a `deleted`, como si la extensión de eliminación lógica
  // lo ocultara de las lecturas.
  const rows = [...initial];
  const deleted: Media[] = [];
  const sorted = () => [...rows].sort((a, b) => a.sortOrder - b.sortOrder);
  const model = {
    findFirst: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id && r.propertyId === where.propertyId) ?? null),
    findFirstOrThrow: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id)!),
    findMany: jest.fn(async ({ where }: any) => sorted().filter((r) => r.propertyId === where.propertyId)),
    aggregate: jest.fn(async () => ({ _max: { sortOrder: rows.length ? Math.max(...rows.map((r) => r.sortOrder)) : null } })),
    create: jest.fn(async ({ data }: any) => {
      const row = { createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const row = rows.find((r) => r.id === where.id && r.propertyId === where.propertyId);
      if (row) Object.assign(row, data);
      return { count: row ? 1 : 0 };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const [row] = rows.splice(rows.findIndex((r) => r.id === where.id), 1);
      deleted.push(Object.assign(row, data));
      return row;
    }),
    delete: jest.fn(),
  };
  const client: any = {
    propertyMedia: model,
    $queryRaw: jest.fn(async () => [{ id: 'p1' }]),
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(client)),
  };
  const files = {
    store: jest.fn(async () => ({ id: 'file-1', thumbnailId: 'file-1-t' })),
    remove: jest.fn(async () => undefined),
  };
  const publicMedia = { syncPropertyQuietly: jest.fn(async () => undefined) };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new PropertiesService(
    { client } as any,
    { getTenantId: () => 't1', getUserId: () => 'u1' } as any,
    files as any,
    publicMedia as any,
    audit as any,
  );
  client.property = { findFirst: jest.fn(async () => ({ id: 'p1' })) };
  client.storedFile = {
    findFirstOrThrow: jest.fn(async () => ({ sizeBytes: 100, width: 10, height: 8, mimeType: 'image/jpeg' })),
  };
  return { service, rows, deleted, files, publicMedia, audit, client };
}

const media = (id: string, sortOrder: number, isPrimary = false, fileId: string | null = null): Media => ({
  id,
  propertyId: 'p1',
  fileId,
  sortOrder,
  isPrimary,
  createdAt: new Date(2026, 0, sortOrder + 1),
});

const file = { buffer: Buffer.from('x'), mimetype: 'image/jpeg', originalname: 'a.jpg' };

describe('imágenes de la propiedad: portada y orden', () => {
  it('CP-2081 — reordenar deja como portada a la primera de la lista y renumera todas', async () => {
    const { service, rows } = createFixture([media('a', 0, true), media('b', 1), media('c', 2)]);
    const result = await service.reorderMedia('p1', ['c', 'a', 'b']);
    expect(result.map((m: Media) => m.id)).toEqual(['c', 'a', 'b']);
    expect(rows.find((r) => r.id === 'c')).toMatchObject({ isPrimary: true, sortOrder: 0 });
    expect(rows.filter((r) => r.isPrimary)).toHaveLength(1);
  });

  it('CP-2082 — las imágenes que el pedido no nombra quedan al final en su orden y las ajenas se ignoran', async () => {
    const { service, rows } = createFixture([media('a', 0, true), media('b', 1), media('c', 2)]);
    await service.reorderMedia('p1', ['b', 'otra-propiedad']);
    expect(rows.sort((x, y) => x.sortOrder - y.sortOrder).map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(rows.find((r) => r.id === 'b')?.isPrimary).toBe(true);
    expect(rows.find((r) => r.id === 'a')?.isPrimary).toBe(false);
  });

  it('CP-2083 — al borrar la portada, la siguiente imagen pasa a serlo', async () => {
    const { service, rows } = createFixture([media('a', 0, true), media('b', 1), media('c', 2)]);
    await service.deleteMedia('p1', 'a');
    expect(rows.map((r) => r.id)).toEqual(['b', 'c']);
    expect(rows.find((r) => r.id === 'b')).toMatchObject({ isPrimary: true, sortOrder: 0 });
    expect(rows.find((r) => r.id === 'c')).toMatchObject({ isPrimary: false, sortOrder: 1 });
  });

  it('CP-2084 — al borrar una imagen que no es la portada, la portada no cambia', async () => {
    const { service, rows } = createFixture([media('a', 0, true), media('b', 1)]);
    await service.deleteMedia('p1', 'b');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a', isPrimary: true });
  });

  it('CP-4398 — borrar una foto da de baja su archivo dentro de la misma transacción que quita la fila y la audita (DEF-779)', async () => {
    const { service, files, audit, client } = createFixture([media('a', 0, true), media('b', 1, false, 'file-b')]);
    const order: string[] = [];
    client.$transaction.mockImplementationOnce(async (fn: any) => {
      const result = await fn(client);
      order.push('commit');
      return result;
    });
    files.remove.mockImplementationOnce(async () => {
      order.push('archivo');
    });
    await service.deleteMedia('p1', 'b');
    expect(order).toEqual(['archivo', 'commit']);
    expect(files.remove).toHaveBeenCalledWith('file-b', client);
    expect(audit.record).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'DELETE', entity: 'PropertyMedia', entityId: 'b' }));
  });

  it('CP-4398 — si el archivo no se puede dar de baja, la transacción entera falla y la foto no se pierde a medias (DEF-779)', async () => {
    const { service, files } = createFixture([media('a', 0, true), media('b', 1, false, 'file-b')]);
    files.remove.mockRejectedValueOnce(new Error('sin red'));
    await expect(service.deleteMedia('p1', 'b')).rejects.toThrow('sin red');
  });

  it('CP-2155 — borrar una foto que no existe responde 404 y no audita', async () => {
    const { service, audit } = createFixture([media('a', 0, true)]);
    await expect(service.deleteMedia('p1', 'zzz')).rejects.toMatchObject({ response: { error: 'MEDIA_NOT_FOUND' } });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('CP-2156 — subir a una galería vacía deja la foto como portada en la posición 0', async () => {
    const { service, rows } = createFixture([]);
    const created = await service.uploadMedia('p1', file);
    expect(created).toMatchObject({ isPrimary: true, sortOrder: 0 });
    expect(rows).toHaveLength(1);
  });

  it('CP-2156 — la posición sigue al máximo, la galería queda renumerada y la portada no cambia', async () => {
    // Después de un borrado quedaron las posiciones 0 y 5: la nueva va a la 6 (con la cantidad serían dos fotos y la 2).
    const { service, rows } = createFixture([media('a', 0, true), media('b', 5)]);
    const created = await service.uploadMedia('p1', file);
    expect(rows.map((r) => r.id)).toContain(created.id);
    expect(rows.filter((r) => r.isPrimary).map((r) => r.id)).toEqual(['a']);
    expect(rows.map((r) => r.sortOrder).sort()).toEqual([0, 1, 2]);
  });

  it('CP-2156 — si la base falla después de guardar el archivo, el archivo se da de baja', async () => {
    const { service, files, client } = createFixture([]);
    client.propertyMedia.create.mockRejectedValueOnce(new Error('base caída'));
    await expect(service.uploadMedia('p1', file)).rejects.toThrow('base caída');
    expect(files.remove).toHaveBeenCalledWith('file-1');
  });

  it('CP-2156 — si además falla la baja del archivo, queda registrado el archivo sin fila con su id', async () => {
    const { service, files, client } = createFixture([]);
    const logged = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    client.propertyMedia.create.mockRejectedValueOnce(new Error('base caída'));
    files.remove.mockRejectedValueOnce(new Error('sin red'));
    await expect(service.uploadMedia('p1', file)).rejects.toThrow('base caída');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('archivo=file-1'), expect.any(String));
  });

  it('CP-4382 — la foto subida se guarda en el almacén privado y la fila apunta a él, sin dirección directa', async () => {
    const { service, files, rows } = createFixture([]);
    const created = await service.uploadMedia('p1', file);
    expect(files.store).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'PropertyPhoto', ownerId: 'p1', originalName: 'a.jpg' }),
    );
    expect(created).toMatchObject({ fileId: 'file-1', thumbFileId: 'file-1-t', mimeType: 'image/jpeg', sizeBytes: 100, width: 10, height: 8 });
    expect(rows[0]).not.toHaveProperty('url');
    expect(rows[0]).not.toHaveProperty('thumbnailUrl');
  });

  it('CP-4382 — subir y borrar una foto sincronizan la copia pública de la propiedad', async () => {
    const { service, publicMedia } = createFixture([media('b', 1, true, 'file-b')]);
    await service.uploadMedia('p1', file);
    await service.deleteMedia('p1', 'b');
    expect(publicMedia.syncPropertyQuietly).toHaveBeenCalledTimes(2);
    expect(publicMedia.syncPropertyQuietly).toHaveBeenCalledWith('p1');
  });

  it('CP-4732 — borrar una foto la marca eliminada por quien la quitó y no la borra de la base', async () => {
    const { service, rows, deleted, client } = createFixture([media('a', 0, true), media('b', 1, false, 'file-b')]);
    await service.deleteMedia('p1', 'b');
    expect(client.propertyMedia.delete).not.toHaveBeenCalled();
    expect(rows.map((r) => r.id)).toEqual(['a']);
    expect(deleted).toEqual([expect.objectContaining({ id: 'b', deletedById: 'u1', deletedAt: expect.any(Date) })]);
  });

  it('CP-4733 — una foto anterior al almacén (sin archivo) se marca eliminada y su objeto en claro queda, sin dar de baja ningún archivo', async () => {
    const { service, files, deleted } = createFixture([media('a', 0, true)]);
    await service.deleteMedia('p1', 'a');
    expect(files.remove).not.toHaveBeenCalled();
    expect(deleted).toHaveLength(1);
  });
});
