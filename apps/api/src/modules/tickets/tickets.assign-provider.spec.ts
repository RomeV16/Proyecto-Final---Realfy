import { TicketsService } from './tickets.service';

const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const PROVIDER_ID = '33333333-3333-4333-8333-333333333333';

function build(opts: { deleted?: unknown[]; provider?: unknown } = {}) {
  const client: any = {
    ticket: {
      findUnique: jest.fn().mockResolvedValue({ id: TICKET_ID, status: 'Abierto', tenantId: 't1' }),
      update: jest.fn().mockResolvedValue({ id: TICKET_ID, status: 'ProveedorAsignado', providerId: PROVIDER_ID }),
    },
    person: {
      findMany: jest.fn().mockResolvedValue(opts.deleted ?? []),
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.provider === undefined ? { id: PROVIDER_ID, deletedAt: null, providerProfile: { id: 'prof-1' } } : opts.provider),
    },
  };
  client.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(client));
  const service = new TicketsService({ client } as any, {} as any, {} as any, {} as any);
  return { service, client };
}

describe('TicketsService.assignProvider', () => {
  it('CP-2475 — lee a la persona dentro de la transacción (con FOR SHARE) antes de escribir el ticket', async () => {
    const { service, client } = build();
    await service.assignProvider(TICKET_ID, { providerId: PROVIDER_ID });
    const [open] = client.$transaction.mock.invocationCallOrder;
    const [read] = client.person.findMany.mock.invocationCallOrder;
    const [write] = client.ticket.update.mock.invocationCallOrder;
    expect(open).toBeLessThan(read);
    expect(read).toBeLessThan(write);
  });

  it('CP-2475 — una persona eliminada responde 409 PERSON_INACTIVE y no escribe el ticket', async () => {
    const { service, client } = build({ deleted: [{ id: PROVIDER_ID }] });
    await expect(service.assignProvider(TICKET_ID, { providerId: PROVIDER_ID })).rejects.toMatchObject({
      response: { error: 'PERSON_INACTIVE' },
    });
    expect(client.ticket.update).not.toHaveBeenCalled();
  });

  it('CP-2463 — un proveedor pausado, sin el rol o con el perfil eliminado responde 404 PROVIDER_NOT_FOUND', async () => {
    const { service, client } = build({ provider: null });
    await expect(service.assignProvider(TICKET_ID, { providerId: PROVIDER_ID })).rejects.toMatchObject({
      response: { error: 'PROVIDER_NOT_FOUND' },
    });
    expect(client.ticket.update).not.toHaveBeenCalled();
  });
});
