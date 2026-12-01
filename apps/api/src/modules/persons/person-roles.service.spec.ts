import { INCLUDE_DELETED } from '../../common/prisma/soft-delete';
import { PersonRole } from '@realfy/shared';
import { ensureRole } from './person-roles.service';

function createClient(person: { tenantId: string } | null = { tenantId: 'tenant-1' }) {
  return {
    person: { findFirst: jest.fn().mockResolvedValue(person) },
    personRoleAssignment: { upsert: jest.fn().mockResolvedValue({ id: 'r1' }) },
  };
}

describe('ensureRole', () => {
  it('CP-3704 — crea el rol con la inmobiliaria de la persona, reactiva uno quitado y no toca uno vivo', async () => {
    const client = createClient();

    await ensureRole(client, 'p1', PersonRole.Apoderado);

    // También una persona eliminada: el reenvío de un conjunto que la conserva no es un vínculo nuevo.
    expect(client.person.findFirst).toHaveBeenCalledWith({
      where: { id: 'p1', deletedAt: INCLUDE_DELETED },
      select: { tenantId: true },
    });
    expect(client.personRoleAssignment.upsert).toHaveBeenCalledWith({
      where: { personId_role: { personId: 'p1', role: 'Apoderado' } },
      create: {
        personId: 'p1',
        role: 'Apoderado',
        tenantId: 'tenant-1',
        guarantorForPersonId: null,
      },
      // El único persona y rol es completo: un rol quitado vuelve en la misma fila; en uno vivo no cambia nada.
      update: { deletedAt: null, deletedById: null },
    });
  });

  it('guarda a quién garantiza cuando es garante', async () => {
    const client = createClient();

    await ensureRole(client, 'p1', PersonRole.Garante, { guarantorForPersonId: 'p9' });

    expect(client.personRoleAssignment.upsert.mock.calls[0][0].create.guarantorForPersonId).toBe('p9');
    expect(client.personRoleAssignment.upsert.mock.calls[0][0].update).toEqual({ deletedAt: null, deletedById: null, guarantorForPersonId: 'p9' });
  });

  it('falla si la persona no existe', async () => {
    const client = createClient(null);

    await expect(ensureRole(client, 'nope', PersonRole.Lead)).rejects.toThrow('not found');
    expect(client.personRoleAssignment.upsert).not.toHaveBeenCalled();
  });
});
