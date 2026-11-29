import { PropertiesService } from './properties.service';

interface Media {
  id: string;
  propertyId: string;
  sortOrder: number;
  isPrimary: boolean;
  createdAt: Date;
}

/** Cliente de Prisma mínimo con las imágenes de una propiedad en memoria. */
function createFixture(initial: Media[]) {
  const rows = [...initial];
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
    delete: jest.fn(async ({ where }: any) => {
      rows.splice(rows.findIndex((r) => r.id === where.id), 1);
    }),
  };
  const client: any = {
    propertyMedia: model,
    $queryRaw: jest.fn(async () => [{ id: 'p1' }]),
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(client)),
  };
  const media = {
    deleteMedia: jest.fn(async () => undefined),
    processAndUpload: jest.fn(async () => ({ url: 'u', thumbnailUrl: 't', sizeBytes: 1, width: 1, height: 1 })),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new PropertiesService(
    { client } as any,
    { getTenantId: () => 't1' } as any,
    media as any,
    audit as any,
  );
  client.property = { findFirst: jest.fn(async () => ({ id: 'p1' })) };
  return { service, rows, media, audit, client };
}

const media = (id: string, sortOrder: number, isPrimary = false): Media => ({
  id,
  propertyId: 'p1',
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

  it('CP-2155 — borrar una foto la quita primero de la base, la audita y recién después borra el archivo', async () => {
    const { service, media: storage, audit, client } = createFixture([media('a', 0, true), media('b', 1)]);
    const order: string[] = [];
    client.$transaction.mockImplementationOnce(async (fn: any) => {
      const result = await fn(client);
      order.push('base');
      return result;
    });
    storage.deleteMedia.mockImplementationOnce(async () => {
      order.push('archivo');
    });
    await service.deleteMedia('p1', 'b');
    expect(order).toEqual(['base', 'archivo']);
    expect(audit.record).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'DELETE', entity: 'PropertyMedia', entityId: 'b' }));
  });

  it('CP-2155 — si el archivo no se puede borrar, la foto igual queda dada de baja y el archivo huérfano se registra con su clave', async () => {
    const { service, rows, media: storage } = createFixture([media('a', 0, true), media('b', 1)]);
    const logged = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    storage.deleteMedia.mockRejectedValueOnce(new Error('sin red'));
    await expect(service.deleteMedia('p1', 'b')).resolves.toEqual({ deleted: true });
    expect(rows.map((r) => r.id)).toEqual(['a']);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('t1/properties/p1/b'), expect.any(String));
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

  it('CP-2156 — si la base falla después de subir el archivo, el archivo se quita', async () => {
    const { service, media: storage, client } = createFixture([]);
    client.propertyMedia.create.mockRejectedValueOnce(new Error('base caída'));
    await expect(service.uploadMedia('p1', file)).rejects.toThrow('base caída');
    expect(storage.deleteMedia).toHaveBeenCalled();
  });

  it('CP-2156 — si además falla el borrado del archivo, queda registrado el archivo huérfano con su clave', async () => {
    const { service, media: storage, client } = createFixture([]);
    const logged = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    client.propertyMedia.create.mockRejectedValueOnce(new Error('base caída'));
    storage.deleteMedia.mockRejectedValueOnce(new Error('sin red'));
    await expect(service.uploadMedia('p1', file)).rejects.toThrow('base caída');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('t1/properties/p1/'), expect.any(String));
  });
});
