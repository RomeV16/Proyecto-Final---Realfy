import { keyVersionsInUse } from './key-versions.module';

/** Cliente de prueba: la primera consulta es la de datos cifrados y la segunda la de índices ciegos. */
function prismaWith(wrapped: number[], indexes: number[]) {
  const $queryRaw = jest
    .fn()
    .mockResolvedValueOnce(wrapped.map((v) => ({ v })))
    .mockResolvedValueOnce(indexes.map((v) => ({ v })));
  return { prisma: { baseClient: { $queryRaw } } as never, $queryRaw };
}

describe('CP-4790 — versiones de clave en uso', () => {
  it('sin ningún dato cifrado no cuenta la versión de índice ciego de las inmobiliarias', async () => {
    const { prisma, $queryRaw } = prismaWith([], [1]);
    await expect(keyVersionsInUse(prisma)()).resolves.toEqual([]);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('con datos cifrados suma las versiones de los datos y la de índice ciego', async () => {
    const { prisma } = prismaWith([1], [1, 2]);
    await expect(keyVersionsInUse(prisma)()).resolves.toEqual([1, 1, 2]);
  });
});
