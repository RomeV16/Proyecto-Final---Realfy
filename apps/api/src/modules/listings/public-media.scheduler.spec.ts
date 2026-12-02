import { PublicMediaScheduler } from './public-media.scheduler';

function build(locked: boolean) {
  const tx = { $queryRaw: jest.fn(async () => [{ locked }]) };
  const prisma = { baseClient: { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } };
  const publicMedia = {
    syncTenant: jest.fn(async (opts?: { removeOnly?: boolean }) => (opts?.removeOnly ? { published: 0, removed: 3, failed: 0 } : { published: 2, removed: 1, failed: 0 })),
  };
  const tenantCron = {
    forEachActiveTenant: jest.fn(async (_n: string, fn: () => Promise<void>) => {
      await fn();
      return { ok: 1, failed: 0 };
    }),
    forEachInactiveTenant: jest.fn(async (_n: string, fn: () => Promise<void>) => {
      await fn();
      return { ok: 1, failed: 0 };
    }),
  };
  const scheduler = new PublicMediaScheduler(publicMedia as never, tenantCron as never, prisma as never);
  jest.spyOn((scheduler as any).logger, 'log').mockImplementation(() => undefined);
  return { scheduler, tx, publicMedia, tenantCron };
}

describe('PublicMediaScheduler', () => {
  it('CP-4397 — la pasada recorre las activas (publica y retira) y las dadas de baja (solo retira)', async () => {
    const { scheduler, publicMedia } = build(true);
    expect(await scheduler.syncAll()).toEqual({ published: 2, removed: 4, failed: 0, tenantsFailed: 0 });
    expect(publicMedia.syncTenant.mock.calls).toEqual([[], [{ removeOnly: true }]]);
  });

  it('CP-4381 — con el cerrojo tomado por otra pasada, esta se omite sin tocar nada (DEF-778)', async () => {
    const { scheduler, publicMedia, tenantCron } = build(false);
    expect(await scheduler.syncAll()).toMatchObject({ skipped: true, published: 0, removed: 0 });
    expect(tenantCron.forEachActiveTenant).not.toHaveBeenCalled();
    expect(publicMedia.syncTenant).not.toHaveBeenCalled();
  });
});
