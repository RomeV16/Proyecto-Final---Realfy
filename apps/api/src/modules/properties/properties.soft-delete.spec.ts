import { ConflictException, NotFoundException } from '@nestjs/common';
import { PropertiesService } from './properties.service';
import { removalMocks } from '../../common/errors/assert-person-removable.testing';

describe('PropertiesService.softDelete', () => {
  function build(contracts: any[], property: any = { id: 'pr-1' }, sales = 0) {
    const tx = {
      ...removalMocks({ contracts, sales }),
      service: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      property: { update: jest.fn().mockResolvedValue({ id: 'pr-1', deletedAt: new Date() }) },
    };
    const client = {
      property: { findFirst: jest.fn().mockResolvedValue(property), update: tx.property.update },
      $transaction: jest.fn().mockImplementation((fn: any) => fn(tx)),
    };
    const service = new PropertiesService(
      { client } as any,
      { getUserId: () => 'u-1' } as any,
      {} as any,
      { syncPropertyQuietly: jest.fn() } as any,
      {} as any,
    );
    return { service, client, tx };
  }

  const contrato = (status: string) => ({
    id: 'c-1',
    status,
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2028-01-01T00:00:00Z'),
  });

  it('CP-1733 — elimina la propiedad (deletedAt y autor) sin tocar el estado de sus servicios', async () => {
    const { service, tx } = build([]);
    await expect(service.softDelete('pr-1')).resolves.toMatchObject({ id: 'pr-1' });
    const { where, data } = tx.property.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'pr-1' });
    expect(data).toMatchObject({ deletedById: 'u-1' });
    expect(data).not.toHaveProperty('isActive');
    expect(data.deletedAt).toBeInstanceOf(Date);
    expect(tx.service.updateMany).not.toHaveBeenCalled();
  });

  it('bloquea la baja con contratos Activo o en Borrador', async () => {
    const { service, tx } = build([contrato('Borrador')]);
    const err = await service.softDelete('pr-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PROPERTY_HAS_ACTIVE_CONTRACTS', activeContracts: 1 });
    // CP-2990: un Vencido cerrado por la entrega (inactivo y con fecha de cierre) ya no cuenta como abierto.
    expect(tx.contract.findMany.mock.calls[0][0].where.OR).toEqual([
      { status: { in: ['Activo', 'Borrador'] } },
      { status: 'Vencido', OR: [{ isActive: true }, { closedAt: null }] },
      // R2/R3: el rescindido con las llaves sin devolver sigue ocupándola.
      { status: 'Rescindido', deliveredAt: null, terminationDate: { not: null } },
    ]);
    expect(tx.property.update).not.toHaveBeenCalled();
  });

  it('CP-1484 — un contrato Vencido también bloquea la baja', async () => {
    const { service, tx } = build([contrato('Vencido')]);
    const err = await service.softDelete('pr-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PROPERTY_HAS_ACTIVE_CONTRACTS' });
    expect(tx.property.update).not.toHaveBeenCalled();
  });

  it('CP-1486 — una venta abierta bloquea la baja', async () => {
    const { service, tx } = build([], { id: 'pr-1' }, 1);
    const err = await service.softDelete('pr-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PROPERTY_HAS_OPEN_SALES' });
    expect(tx.property.update).not.toHaveBeenCalled();
  });

  it('una propiedad inexistente da 404', async () => {
    const { service } = build([], null);
    await expect(service.softDelete('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
