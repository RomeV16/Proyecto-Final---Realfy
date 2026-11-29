import { softDeletePerson } from './person-removal';

describe('softDeletePerson: lo que cae con la persona', () => {
  function build(opts: { profile?: any; credential?: any } = {}) {
    const tx: any = {
      person: { update: jest.fn().mockResolvedValue({ id: 'p-1', isActive: false }) },
      lead: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      portalRefreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      providerProfile: {
        findFirst: jest.fn().mockResolvedValue(opts.profile ?? null),
        update: jest.fn().mockResolvedValue({}),
      },
      inquilinoCredential: {
        findFirst: jest.fn().mockResolvedValue(opts.credential ?? null),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    return tx;
  }

  it('CP-2843 (DEF-524) — el perfil de proveedor vivo recibe la misma marca de baja que la persona', async () => {
    const tx = build({ profile: { id: 'pp-1', personId: 'p-1', isActive: true } });
    const result = await softDeletePerson(tx, 'p-1', 'u-1');
    expect(tx.providerProfile.findFirst).toHaveBeenCalledWith({ where: { personId: 'p-1' } });
    const personData = tx.person.update.mock.calls[0][0].data;
    expect(tx.providerProfile.update).toHaveBeenCalledWith({
      where: { id: 'pp-1' },
      data: { deletedAt: personData.deletedAt, deletedById: 'u-1' },
    });
    expect(result.providerProfileId).toBe('pp-1');
  });

  it('CP-2844 (DEF-524) — sin perfil de proveedor vivo no toca ninguno (el perfil ya dado de baja conserva su fecha)', async () => {
    const tx = build();
    const result = await softDeletePerson(tx, 'p-1', 'u-1');
    expect(tx.providerProfile.update).not.toHaveBeenCalled();
    expect(result.providerProfileId).toBeNull();
  });

  it('CP-2845 (DEF-525) — la credencial activa del portal queda inactiva y se revocan las sesiones', async () => {
    const tx = build({ credential: { id: 'cr-1', personId: 'p-1', isActive: true } });
    const result = await softDeletePerson(tx, 'p-1', 'u-1');
    expect(tx.inquilinoCredential.findFirst).toHaveBeenCalledWith({ where: { personId: 'p-1', isActive: true } });
    expect(tx.inquilinoCredential.update).toHaveBeenCalledWith({ where: { id: 'cr-1' }, data: { isActive: false } });
    expect(tx.portalRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p-1', isRevoked: false },
      data: { isRevoked: true },
    });
    expect(result.credentialId).toBe('cr-1');
  });

  it('CP-2846 (DEF-525) — sin credencial activa no escribe nada', async () => {
    const tx = build();
    const result = await softDeletePerson(tx, 'p-1', 'u-1');
    expect(tx.inquilinoCredential.update).not.toHaveBeenCalled();
    expect(result.credentialId).toBeNull();
  });
});
