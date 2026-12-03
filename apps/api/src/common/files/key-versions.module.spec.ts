import { keyVersionsInUse } from './key-versions.module';

/** Cliente de prueba: consultas: datos cifrados, (si no hay) índices ciegos o bajas `hmac:`, versiones de las inmobiliarias. */
function prismaWith(wrapped: number[], indexes: number[], indexed = false) {
  const $queryRaw = jest.fn().mockResolvedValueOnce(wrapped.map((v) => ({ v })));
  if (wrapped.length === 0) $queryRaw.mockResolvedValueOnce([{ used: indexed }]);
  $queryRaw.mockResolvedValueOnce(indexes.map((v) => ({ v })));
  return { prisma: { baseClient: { $queryRaw } } as never, $queryRaw };
}

describe('CP-4790 — versiones de clave en uso', () => {
  it('sin ningún dato cifrado no cuenta la versión de índice ciego de las inmobiliarias', async () => {
    const { prisma, $queryRaw } = prismaWith([], [1]);
    await expect(keyVersionsInUse(prisma)()).resolves.toEqual([]);
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('CP-4793 con valores de índice ciego o bajas hmac: y sin datos cifrados, la versión de la inmobiliaria sí cuenta', async () => {
    const { prisma } = prismaWith([], [1], true);
    await expect(keyVersionsInUse(prisma)()).resolves.toEqual([1]);
  });

  it('con datos cifrados suma las versiones de los datos y la de índice ciego', async () => {
    const { prisma } = prismaWith([1], [1, 2]);
    await expect(keyVersionsInUse(prisma)()).resolves.toEqual([1, 1, 2]);
  });
});
