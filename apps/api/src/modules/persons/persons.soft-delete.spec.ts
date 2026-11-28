import { ConflictException, NotFoundException } from '@nestjs/common';
import { PersonsService } from './persons.service';

describe('PersonsService.softDelete', () => {
  function build(contracts: any[], person: any = { id: 'p-1' }, sales = 0) {
    const client = {
      person: {
        findFirst: jest.fn().mockResolvedValue(person),
        update: jest.fn().mockResolvedValue({ id: 'p-1', isActive: false }),
      },
      contract: { findMany: jest.fn().mockResolvedValue(contracts) },
      salesOperation: { count: jest.fn().mockResolvedValue(sales) },
    };
    const service = new PersonsService(
      { client } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, client };
  }

  const contrato = (status: string, title = 'Depto Centro') => ({
    id: 'c-1',
    status,
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2028-01-01T00:00:00Z'),
    property: { title },
  });

  it('da de baja a una persona sin contratos abiertos', async () => {
    const { service, client } = build([]);
    await expect(service.softDelete('p-1')).resolves.toMatchObject({ isActive: false });
    expect(client.person.update).toHaveBeenCalledWith({ where: { id: 'p-1' }, data: { isActive: false } });
  });

  it('busca contratos Activo o en Borrador donde la persona es parte o locadora vigente', async () => {
    const { service, client } = build([]);
    await service.softDelete('p-1');
    const where = client.contract.findMany.mock.calls[0][0].where;
    expect(where.status.in).toEqual(['Activo', 'Borrador', 'Vencido']);
    expect(where.OR[0]).toEqual({ persons: { some: { personId: 'p-1' } } });
    expect(where.OR[1].lessors.some.personId).toBe('p-1');
  });

  it('responde 409 y nombra el contrato si es parte de uno abierto', async () => {
    const { service, client } = build([contrato('Borrador')]);
    const err = await service.softDelete('p-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({
      error: 'PERSON_HAS_OPEN_CONTRACTS',
      contracts: [{ id: 'c-1', status: 'Borrador' }],
    });
    expect(err.getResponse().message).toContain('«Depto Centro»');
    expect(client.person.update).not.toHaveBeenCalled();
  });

  it('CP-1484 — un contrato Vencido también bloquea la baja', async () => {
    const { service, client } = build([contrato('Vencido')]);
    const err = await service.softDelete('p-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_HAS_OPEN_CONTRACTS' });
    expect(err.getResponse().contracts[0]).toMatchObject({ id: 'c-1', status: 'Vencido', property: 'Depto Centro' });
    expect(client.person.update).not.toHaveBeenCalled();
  });

  it('CP-1486 — una venta abierta bloquea la baja', async () => {
    const { service, client } = build([], { id: 'p-1' }, 1);
    const err = await service.softDelete('p-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_HAS_OPEN_SALES' });
    expect(client.salesOperation.count.mock.calls[0][0].where.parties).toEqual({ some: { personId: 'p-1' } });
    expect(client.person.update).not.toHaveBeenCalled();
  });

  it('con varios contratos habla en plural', async () => {
    const { service } = build([contrato('Activo'), contrato('Borrador', 'Local 2')]);
    const err = await service.softDelete('p-1').catch((e) => e);
    expect(err.getResponse().message).toContain('contratos Activo, Vencido o en Borrador');
    expect(err.getResponse().message).toContain('«Local 2»');
  });

  it('una persona inexistente da 404', async () => {
    const { service } = build([], null);
    await expect(service.softDelete('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
