import { PortalAccessReviewScheduler } from './portal-access-review.scheduler';

function build(locked: boolean) {
  const tx = { $queryRaw: jest.fn().mockResolvedValue([{ locked }]) };
  const prisma: any = { baseClient: { $transaction: jest.fn(async (fn: any) => fn(tx)) } };
  const reviews: any = { detectForTenant: jest.fn().mockResolvedValue({ created: 2, resolved: 1, notified: 4 }) };
  const tenantCron: any = {
    forEachActiveTenant: jest.fn(async (_name: string, fn: (id: string) => Promise<void>) => {
      await fn('t1');
      await fn('t2');
      return { ok: 2, failed: 0 };
    }),
  };
  return { scheduler: new PortalAccessReviewScheduler(reviews, tenantCron, prisma), reviews, tenantCron, tx };
}

describe('PortalAccessReviewScheduler', () => {
  it('CP-4589 — con el cerrojo de la base recorre las inmobiliarias activas y suma lo que abrió y cerró', async () => {
    const { scheduler, reviews, tx } = build(true);
    expect(await scheduler.runAll()).toEqual({ tenantsProcessed: 2, tenantsFailed: 0, created: 4, resolved: 2 });
    expect(reviews.detectForTenant).toHaveBeenCalledTimes(2);
    expect(String(tx.$queryRaw.mock.calls[0][0].strings.join(' '))).toContain('pg_try_advisory_xact_lock');
  });

  it('CP-4589 — si otra corrida tiene el cerrojo, esta se omite sin tocar nada', async () => {
    const { scheduler, reviews, tenantCron } = build(false);
    expect(await scheduler.runAll()).toMatchObject({ skipped: true, created: 0 });
    expect(tenantCron.forEachActiveTenant).not.toHaveBeenCalled();
    expect(reviews.detectForTenant).not.toHaveBeenCalled();
  });

  it('CP-4589 — el cron diario no corre en el ambiente de pruebas (runGuarded)', async () => {
    const { scheduler, reviews } = build(true);
    await scheduler.handleDaily();
    expect(reviews.detectForTenant).not.toHaveBeenCalled();
  });
});
