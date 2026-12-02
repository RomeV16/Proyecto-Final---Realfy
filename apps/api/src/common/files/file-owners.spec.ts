import type { PrismaService } from '../prisma/prisma.service';
import { FileOwners } from './file-owners';

describe('FileOwners.linked', () => {
  const build = (found: unknown) => {
    const findFirst = jest.fn().mockResolvedValue(found);
    return { owners: new FileOwners({ client: { ticketAttachment: { findFirst } } } as unknown as PrismaService), findFirst };
  };

  it('CP-3916 una foto de reclamo tiene que estar usada por un adjunto de un comentario de ese reclamo', async () => {
    const used = build({ id: 'a1' });
    expect(await used.owners.linked({ id: 'f1', purpose: 'TicketPhoto', ownerId: 't1' })).toBe(true);
    expect(used.findFirst).toHaveBeenCalledWith({ where: { fileId: 'f1', comment: { ticketId: 't1' } }, select: { id: true } });
    expect(await build(null).owners.linked({ id: 'f1', purpose: 'TicketPhoto', ownerId: 't1' })).toBe(false);
  });

  it('CP-3916 los propósitos que todavía no tienen fila de negocio en el almacén no se comprueban', async () => {
    const { owners, findFirst } = build(null);
    expect(await owners.linked({ id: 'f2', purpose: 'ContractDocument', ownerId: 'c1' })).toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });
});
