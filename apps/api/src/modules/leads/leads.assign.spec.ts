import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LeadsService } from './leads.service';

const USER = '11111111-1111-4111-8111-111111111111';

function build(user: unknown) {
  const lead = { id: 'l1', tenantId: 't1', assignedToUserId: null };
  const client = {
    lead: {
      findFirst: jest.fn().mockResolvedValue(lead),
      update: jest.fn().mockImplementation(async ({ data }) => ({ ...lead, ...data })),
    },
    user: { findFirst: jest.fn().mockResolvedValue(user) },
  };
  const service = new LeadsService({ client, baseClient: client } as any, { getTenantId: () => 't1' } as any, {} as any);
  return { service, client };
}

describe('LeadsService.assign (CP-1656, CP-1657)', () => {
  it('asigna a un usuario activo de la inmobiliaria que gestiona interesados', async () => {
    const { service, client } = build({ id: USER, isActive: true, roles: ['Ventas'] });
    await expect(service.assign('l1', { assignedToUserId: USER })).resolves.toMatchObject({ assignedToUserId: USER });
    expect(client.user.findFirst).toHaveBeenCalledWith({
      where: { id: USER, tenantId: 't1' },
      select: { id: true, isActive: true, roles: true },
    });
  });

  it('404 si el usuario no existe o es de otra inmobiliaria', async () => {
    const { service, client } = build(null);
    const err = await service.assign('l1', { assignedToUserId: USER }).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.getResponse()).toMatchObject({ error: 'USER_NOT_FOUND' });
    expect(client.lead.update).not.toHaveBeenCalled();
  });

  it('400 si el usuario está dado de baja', async () => {
    const { service, client } = build({ id: USER, isActive: false, roles: ['Ventas'] });
    const err = await service.assign('l1', { assignedToUserId: USER }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ error: 'USER_INACTIVE' });
    expect(client.lead.update).not.toHaveBeenCalled();
  });

  it.each(['Soporte', 'Liquidaciones', 'Marketing', 'Lectura'])('400 si el rol %s no gestiona interesados', async (role) => {
    const { service, client } = build({ id: USER, isActive: true, roles: [role] });
    const err = await service.assign('l1', { assignedToUserId: USER }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ error: 'USER_CANNOT_MANAGE_LEADS' });
    expect(client.lead.update).not.toHaveBeenCalled();
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('acepta el rol %s', async (role) => {
    const { service } = build({ id: USER, isActive: true, roles: [role] });
    await expect(service.assign('l1', { assignedToUserId: USER })).resolves.toBeDefined();
  });
});
