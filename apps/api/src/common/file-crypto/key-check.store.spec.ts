import type { PrismaService } from '../prisma/prisma.service';
import { PrismaKeyCheckStore } from './key-check.store';

describe('PrismaKeyCheckStore', () => {
  const findMany = jest.fn();
  const createMany = jest.fn();
  const prisma = { baseClient: { encryptionKeyCheck: { findMany, createMany } } } as unknown as PrismaService;
  const store = new PrismaKeyCheckStore(prisma);

  beforeEach(() => jest.clearAllMocks());

  it('lee los testigos con el cliente sin filtro de inmobiliaria y los entrega como Buffer', async () => {
    findMany.mockResolvedValue([{ version: 1, canary: new Uint8Array([1, 2, 3]) }]);
    const rows = await store.findAll();
    expect(findMany).toHaveBeenCalledWith({ select: { version: true, canary: true }, orderBy: { version: 'asc' } });
    expect(rows).toEqual([{ version: 1, canary: Buffer.from([1, 2, 3]) }]);
    expect(Buffer.isBuffer(rows[0].canary)).toBe(true);
  });

  it('crea el testigo sin pisar uno existente', async () => {
    createMany.mockResolvedValue({ count: 0 });
    await store.insertIfAbsent({ version: 2, canary: Buffer.from([9]) });
    expect(createMany).toHaveBeenCalledWith({
      data: [{ version: 2, canary: new Uint8Array([9]) }],
      skipDuplicates: true,
    });
  });
});
