import { softDeletePerson } from './person-removal';

describe('softDeletePerson: lo que cae con la persona', () => {
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  function build(opts: { profile?: any; credential?: any; invitations?: any[] } = {}) {
    audit.record.mockClear();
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
      portalInvitation: {
        findMany: jest.fn().mockResolvedValue(opts.invitations ?? []),
        updateMany: jest.fn().mockResolvedValue({ count: (opts.invitations ?? []).length }),
      },
    };
    return tx;
  }

  const run = (tx: any) => softDeletePerson(tx, 'p-1', 'u-1', audit as any);

  it('CP-2843 (DEF-524) — el perfil de proveedor vivo recibe la misma marca de baja que la persona', async () => {
    const tx = build({ profile: { id: 'pp-1', personId: 'p-1', isActive: true } });
    const result = await run(tx);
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
    const result = await run(tx);
    expect(tx.providerProfile.update).not.toHaveBeenCalled();
    expect(result.providerProfileId).toBeNull();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('CP-2845 (DEF-525) — la credencial activa del portal queda inactiva y se revocan las sesiones', async () => {
    const tx = build({ credential: { id: 'cr-1', personId: 'p-1', isActive: true } });
    const result = await run(tx);
    expect(tx.inquilinoCredential.findFirst).toHaveBeenCalledWith({ where: { personId: 'p-1', isActive: true } });
    expect(tx.inquilinoCredential.update).toHaveBeenCalledWith({ where: { id: 'cr-1' }, data: { isActive: false } });
    // R5: revocar en bloque también vence (y vence las ya rotadas), así la gracia del refresco no las acepta.
    expect(tx.portalRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p-1', isRevoked: false },
      data: { isRevoked: true, expiresAt: expect.any(Date) },
    });
    expect(tx.portalRefreshToken.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p-1', expiresAt: { gt: expect.any(Date) } },
      data: { expiresAt: expect.any(Date) },
    });
    expect(result.credentialId).toBe('cr-1');
  });

  it('CP-2846 (DEF-525) — sin credencial activa no escribe nada', async () => {
    const tx = build();
    const result = await run(tx);
    expect(tx.inquilinoCredential.update).not.toHaveBeenCalled();
    expect(result.credentialId).toBeNull();
  });

  it('CP-2866 (DEF-525) — las invitaciones pendientes del portal vencen en la misma baja', async () => {
    const tx = build({ invitations: [{ id: 'inv-1', personId: 'p-1', token: 'secreto', expiresAt: new Date('2027-01-01'), acceptedAt: null }] });
    const result = await run(tx);
    const where = tx.portalInvitation.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ personId: 'p-1', acceptedAt: null, expiresAt: { gt: expect.any(Date) } });
    const update = tx.portalInvitation.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({ id: { in: ['inv-1'] } });
    expect(update.data.expiresAt).toBeInstanceOf(Date);
    expect(result.invitationIds).toEqual(['inv-1']);
  });

  it('CP-2867 — cada perfil, credencial e invitación que cae deja su auditoría con el antes y el después, sin hash ni token', async () => {
    const tx = build({
      profile: { id: 'pp-1', personId: 'p-1', isActive: true, deletedAt: null },
      credential: { id: 'cr-1', personId: 'p-1', isActive: true, passwordHash: 'hash-secreto' },
      invitations: [{ id: 'inv-1', personId: 'p-1', token: 'tok-secreto', expiresAt: new Date('2027-01-01'), acceptedAt: null }],
    });
    await run(tx);
    const calls = audit.record.mock.calls.map(([, input]) => input);
    expect(calls.map((c) => [c.action, c.entity, c.entityId, c.metadata])).toEqual([
      ['UPDATE', 'ProviderProfile', 'pp-1', { operation: 'person-delete-cascade', personId: 'p-1' }],
      ['UPDATE', 'InquilinoCredential', 'cr-1', { operation: 'person-delete-cascade', personId: 'p-1' }],
      ['UPDATE', 'PortalInvitation', 'inv-1', { operation: 'person-delete-cascade', personId: 'p-1' }],
    ]);
    expect(calls[0].before).toMatchObject({ id: 'pp-1', deletedAt: null });
    expect(calls[0].after).toMatchObject({ id: 'pp-1', deletedAt: expect.any(String), deletedById: 'u-1' });
    expect(calls[1].before).toMatchObject({ isActive: true });
    expect(calls[1].after).toMatchObject({ isActive: false });
    expect(JSON.stringify(calls)).not.toMatch(/hash-secreto|tok-secreto/);
  });
});
