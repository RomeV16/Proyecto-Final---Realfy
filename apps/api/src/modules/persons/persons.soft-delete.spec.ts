import { ConflictException, NotFoundException } from '@nestjs/common';
import { PersonsService } from './persons.service';
import { removalMocks } from '../../common/errors/assert-person-removable.testing';

describe('PersonsService.softDelete', () => {
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  function build(contracts: any[], person: any = { id: 'p-1' }, sales = 0) {
    const client: any = {
      person: {
        findFirst: jest.fn().mockResolvedValue(person),
        update: jest.fn().mockResolvedValue({ id: 'p-1', isActive: false }),
      },
      lead: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      portalRefreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      providerProfile: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      portalCredential: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      portalInvitation: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      accessLink: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      messageOutbox: { updateMany: jest.fn() },
      ...removalMocks({ contracts, sales }),
    };
    client.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(client));
    const service = new PersonsService(
      { client } as any,
      { getUserId: () => 'u-1' } as any,
      {} as any,
      {} as any,
      audit as any,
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

  it('CP-1732 — elimina a una persona sin contratos abiertos: deletedAt, autor e isActive, y arrastra sus interesados', async () => {
    const { service, client } = build([]);
    await expect(service.softDelete('p-1')).resolves.toMatchObject({ isActive: false });
    const { where, data } = client.person.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'p-1' });
    expect(data).toMatchObject({ deletedById: 'u-1', isActive: false });
    expect(data.deletedAt).toBeInstanceOf(Date);
    const leads = client.lead.updateMany.mock.calls[0][0];
    expect(leads.where).toEqual({ personId: 'p-1', status: { notIn: ['Convertido', 'Perdido'] } });
    expect(leads.data).toEqual({ deletedAt: data.deletedAt, deletedById: 'u-1', deletedVia: 'p-1', isActive: false });
    // CP-1778: la baja empieza bloqueando la fila de la persona, con su inmobiliaria.
    expect(client.$queryRaw.mock.calls[0][0].sql).toMatch(/FROM persons WHERE id = \? AND "tenantId" = \? FOR UPDATE/);
    expect(client.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.contract.findMany.mock.invocationCallOrder[0]);
    // R5: revocar en bloque también vence (y vence las ya rotadas), así la gracia del refresco no las acepta.
    expect(client.portalRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p-1', isRevoked: false },
      data: { isRevoked: true, expiresAt: expect.any(Date) },
    });
    expect(client.portalRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p-1', expiresAt: { gt: expect.any(Date) } },
      data: { expiresAt: expect.any(Date) },
    });
  });

  it('CP-2847 (DEF-524, DEF-525) — el perfil de proveedor y la credencial del portal que caen con la persona quedan en la auditoría', async () => {
    audit.record.mockClear();
    const { service, client } = build([]);
    client.providerProfile.findFirst.mockResolvedValue({ id: 'pp-1' });
    client.portalCredential.findFirst.mockResolvedValue({ id: 'cr-1' });
    await service.softDelete('p-1');
    expect(client.providerProfile.update).toHaveBeenCalledTimes(1);
    expect(client.portalCredential.update).toHaveBeenCalledWith({ where: { id: 'cr-1' }, data: { isActive: false, loginEmail: null } });
    // La auditoría de la cascada vive en `softDeletePerson` (ver person-removal.spec); acá se comprueba que el servicio se la da.
    expect(audit.record.mock.calls.map(([, input]) => [input.entity, input.entityId, input.metadata])).toEqual([
      ['ProviderProfile', 'pp-1', { operation: 'person-delete-cascade', personId: 'p-1' }],
      ['PortalCredential', 'cr-1', { operation: 'person-delete-cascade', personId: 'p-1' }],
    ]);
  });

  it('sin perfil ni credencial vivos la baja no audita nada más', async () => {
    audit.record.mockClear();
    const { service } = build([]);
    await service.softDelete('p-1');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('busca contratos Activo, en Borrador o Vencido sin cerrar donde la persona es parte o locadora vigente', async () => {
    const { service, client } = build([]);
    await service.softDelete('p-1');
    const where = client.contract.findMany.mock.calls[0][0].where;
    // CP-2990: un Vencido cerrado por la entrega (inactivo y con fecha de cierre) ya no cuenta como abierto.
    expect(where.OR).toEqual([
      { status: { in: ['Activo', 'Borrador'] } },
      { status: 'Vencido', OR: [{ isActive: true }, { closedAt: null }] },
      // R2/R3: el rescindido con las llaves sin devolver sigue abierto.
      { status: 'Rescindido', deliveredAt: null, terminationDate: { not: null } },
    ]);
    const parties = where.AND[0].OR;
    expect(parties[0]).toEqual({ persons: { some: { personId: 'p-1' } } });
    expect(parties[1].periods.some.guarantorPersonIds).toEqual({ has: 'p-1' });
    expect(parties[2].lessors.some.personId).toBe('p-1');
    // CP-1773: el cobrador vigente también.
    expect(parties[3].lessors.some.payeePersonId).toBe('p-1');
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
    expect(client.salesOperation.findMany.mock.calls[0][0].where.parties).toEqual({ some: { personId: 'p-1' } });
    expect(client.person.update).not.toHaveBeenCalled();
  });

  it('con varios contratos habla en plural', async () => {
    const { service } = build([contrato('Activo'), contrato('Borrador', 'Local 2')]);
    const err = await service.softDelete('p-1').catch((e) => e);
    expect(err.getResponse().message).toContain('contratos Activo, Vencido sin cerrar o en Borrador');
    expect(err.getResponse().message).toContain('«Local 2»');
  });

  it('una persona inexistente da 404', async () => {
    const { service } = build([], null);
    await expect(service.softDelete('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
