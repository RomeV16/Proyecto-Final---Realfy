import { releaseStaleUnverifiedRegistrations, UNVERIFIED_RESERVATION_DAYS } from './unverified-registration';

const NOW = new Date('2026-12-02T12:00:00Z');

function build(stale: { id: string; tenantId: string }[], usersByTenant: Record<string, number>) {
  return {
    user: {
      findMany: jest.fn().mockResolvedValue(stale),
      count: jest.fn(async ({ where }: any) => usersByTenant[where.tenantId] ?? 1),
      update: jest.fn().mockResolvedValue({}),
    },
    accessLink: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
}

describe('releaseStaleUnverifiedRegistrations', () => {
  it('CP-4575 — busca los registros sin verificar de más de 7 días de esa dirección y libera la cuenta: correo inválido, desactivada, sin sesiones ni enlaces', async () => {
    const tx = build([{ id: 'u1', tenantId: 't1' }], {});
    expect(await releaseStaleUnverifiedRegistrations(tx, 'Dueno@Ejemplo.test', NOW)).toBe(1);
    const where = tx.user.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ emailVerificationPending: true, emailVerifiedAt: null });
    expect(where.createdAt.lt.getTime()).toBe(NOW.getTime() - UNVERIFIED_RESERVATION_DAYS * 86_400_000);
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { email: 'liberado-u1@liberado.invalid', isActive: false } });
    expect(tx.accessLink.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', usedAt: null, revokedAt: null }, data: { revokedAt: NOW } });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: { isRevoked: true } });
  });

  it('CP-4575 — una cuenta que se sumó a una inmobiliaria con más gente no es un registro público: no se libera', async () => {
    const tx = build([{ id: 'u1', tenantId: 't1' }, { id: 'u2', tenantId: 't2' }], { t1: 3 });
    expect(await releaseStaleUnverifiedRegistrations(tx, 'x@y.test', NOW)).toBe(1);
    expect(tx.user.update).toHaveBeenCalledTimes(1);
    expect(tx.user.update.mock.calls[0][0].where).toEqual({ id: 'u2' });
  });

  it('CP-4575 — con un usuario a salvo (el que cambia de correo) no lo libera a sí mismo', async () => {
    const tx = build([], {});
    await releaseStaleUnverifiedRegistrations(tx, 'x@y.test', NOW, 'me');
    expect(tx.user.findMany.mock.calls[0][0].where.id).toEqual({ not: 'me' });
  });
});
