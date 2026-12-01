import { ConflictException } from '@nestjs/common';
import { PersonsService } from './persons.service';

describe('PersonsService.removeRole: el rol Proveedor', () => {
  function build(person: any) {
    const client: any = {
      // El bloqueo de la fila de la persona (`lockForRemoval`).
      $queryRaw: jest.fn().mockResolvedValue([]),
      personRoleAssignment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'r-1', personId: 'p-1', role: 'Proveedor' }),
        update: jest.fn(async ({ where, data }: any) => ({ id: where.id, personId: 'p-1', role: 'Proveedor', ...data })),
      },
      person: { findFirst: jest.fn().mockResolvedValue(person), update: jest.fn() },
      providerProfile: { update: jest.fn() },
    };
    client.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(client));
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u-1' };
    const service = new PersonsService({ client } as any, tenantContext as any, {} as any, {} as any, audit as any, {} as any);
    return { service, client, audit };
  }

  it('CP-2472 — si Proveedor es el único rol no se elimina a la persona: 409 LAST_ROLE_USE_PERSON_REMOVAL y nada cambia', async () => {
    const { service, client, audit } = build({
      id: 'p-1',
      providerProfile: { id: 'prof-1', deletedAt: null },
      roles: [{ role: 'Proveedor' }],
    });
    const err = await service.removeRole('p-1', 'r-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'LAST_ROLE_USE_PERSON_REMOVAL' });
    // El 409 sale dentro de la transacción, con la persona ya bloqueada y sus roles recalculados.
    expect(client.$queryRaw).toHaveBeenCalled();
    expect(client.providerProfile.update).not.toHaveBeenCalled();
    expect(client.person.update).not.toHaveBeenCalled();
    expect(client.personRoleAssignment.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('CP-2473 — un rol Proveedor sin perfil vivo se quita sin más, con auditoría (limpia datos anteriores)', async () => {
    for (const providerProfile of [null, { id: 'prof-1', deletedAt: new Date('2026-11-01T00:00:00Z') }]) {
      const { service, client, audit } = build({ id: 'p-1', providerProfile, roles: [{ role: 'Proveedor' }, { role: 'Propietario' }] });
      await expect(service.removeRole('p-1', 'r-1')).resolves.toEqual({ deleted: true });
      expect(client.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.personRoleAssignment.update.mock.invocationCallOrder[0]);
      // Eliminación lógica (ADR-0020): el rol queda marcado con quién y cuándo.
      expect(client.personRoleAssignment.update).toHaveBeenCalledWith({
        where: { id: 'r-1' },
        data: { deletedAt: expect.any(Date), deletedById: 'u-1' },
      });
      expect(client.person.update).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          action: 'DELETE',
          entity: 'PersonRoleAssignment',
          entityId: 'r-1',
          metadata: expect.objectContaining({ operation: 'provider-role-without-profile', personId: 'p-1' }),
        }),
      );
    }
  });

  it('CP-2477 — quitar cualquier otro rol bloquea antes la fila de la persona y recién después lo marca (CP-3704)', async () => {
    const { service, client } = build({ id: 'p-1', providerProfile: { id: 'prof-1', deletedAt: null }, roles: [{ role: 'Proveedor' }, { role: 'Propietario' }] });
    client.personRoleAssignment.findFirst.mockResolvedValue({ id: 'r-2', personId: 'p-1', role: 'Propietario' });
    await expect(service.removeRole('p-1', 'r-2')).resolves.toEqual({ deleted: true });
    expect(client.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.personRoleAssignment.update.mock.invocationCallOrder[0]);
    expect(client.personRoleAssignment.update).toHaveBeenCalledWith({
      where: { id: 'r-2' },
      data: { deletedAt: expect.any(Date), deletedById: 'u-1' },
    });
  });
});
