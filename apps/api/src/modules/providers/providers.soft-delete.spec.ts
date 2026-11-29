import { ConflictException } from '@nestjs/common';
import { ProvidersService } from './providers.service';

describe('ProvidersService.softDelete', () => {
  function build(contracts: any[] = []) {
    const tx = {
      person: { update: jest.fn().mockResolvedValue({}) },
      providerProfile: { update: jest.fn().mockResolvedValue({}) },
    };
    const client = {
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'pv-1', providerProfile: { id: 'prof-1' } }) },
      contract: { findMany: jest.fn().mockResolvedValue(contracts) },
      salesOperation: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn().mockImplementation((fn: any) => fn(tx)),
    };
    const service = new ProvidersService({ client } as any, {} as any, {} as any);
    return { service, client, tx };
  }

  it('CP-1487 — da de baja a un proveedor sin contratos abiertos (persona y perfil)', async () => {
    const { service, tx } = build();
    await expect(service.softDelete('pv-1')).resolves.toEqual({ deleted: true });
    expect(tx.person.update).toHaveBeenCalledWith({ where: { id: 'pv-1' }, data: { isActive: false } });
    expect(tx.providerProfile.update).toHaveBeenCalledWith({ where: { id: 'prof-1' }, data: { isActive: false } });
  });

  it('CP-1487 — un proveedor parte de un contrato abierto no se elimina', async () => {
    const { service, tx } = build([
      {
        id: 'c-1',
        status: 'Activo',
        startDate: new Date('2026-01-01T00:00:00Z'),
        endDate: new Date('2028-01-01T00:00:00Z'),
        property: { title: 'Depto Centro' },
      },
    ]);
    const err = await service.softDelete('pv-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_HAS_OPEN_CONTRACTS' });
    expect(tx.person.update).not.toHaveBeenCalled();
  });
});
