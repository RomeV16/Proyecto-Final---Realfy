import { Test, TestingModule } from '@nestjs/testing';
import { FiscalScheduler } from '../fiscal.scheduler';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ArcaService } from '../arca/arca.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { LibroIvaService } from '../libro-iva.service';
import { EmissionService } from '../emission.service';
import { TenantCron } from '../../../common/scheduler/tenant-cron';
import { makeTenantCron } from '../../../common/scheduler/tenant-cron.testing';

// ─── Minimal mock factories ───────────────────────────────────────────────────

const makePrismaMock = () => ({
  baseClient: {
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    tenant: {
      findMany: jest.fn().mockResolvedValue([{ id: 'tenant-1', name: 'Test Tenant' }]),
    },
  },
  client: {
    arcaCertificate: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    arcaIssuer: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    arcaRequestLog: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    comprobante: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    libroIvaExport: {
      upsert: jest.fn().mockResolvedValue({}),
    },
  },
});

const makeArcaMock = () => ({
  verifyDelegation: jest.fn(),
});

const makeNotificationsMock = () => ({
  createNotification: jest.fn().mockResolvedValue({}),
});

const makeLibroIvaMock = () => ({
  generateForPeriod: jest.fn().mockResolvedValue([]),
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Build a certificate fixture with notAfter offset from now in days. */
const makeCert = (daysOffset: number, isActive = true) => ({
  id: `cert-${daysOffset}`,
  tenantId: 'tenant-1',
  notAfter: new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000),
  isActive,
  isProduction: false,
  tenant: { id: 'tenant-1', name: 'Test Tenant' },
});

const makeIssuer = (delegationStatus = 'Active') => ({
  id: 'issuer-1',
  tenantId: 'tenant-1',
  cuit: '20-11111111-1',
  businessName: 'Owner S.A.',
  delegationStatus,
});

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('FiscalScheduler', () => {
  let scheduler: FiscalScheduler;
  let prisma: ReturnType<typeof makePrismaMock>;
  let arca: ReturnType<typeof makeArcaMock>;
  let notifications: ReturnType<typeof makeNotificationsMock>;
  let libroIva: ReturnType<typeof makeLibroIvaMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    arca = makeArcaMock();
    notifications = makeNotificationsMock();
    libroIva = makeLibroIvaMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FiscalScheduler,
        { provide: PrismaService, useValue: prisma },
        { provide: ArcaService, useValue: arca },
        { provide: NotificationsService, useValue: notifications },
        { provide: LibroIvaService, useValue: libroIva },
        { provide: EmissionService, useValue: {} },
        { provide: TenantCron, useFactory: () => makeTenantCron([], prisma as any).tenantCron },
      ],
    }).compile();

    scheduler = module.get(FiscalScheduler);
  });

  afterEach(() => jest.clearAllMocks());

  describe('onApplicationBootstrap', () => {
    const saved = process.env['NODE_ENV'];
    afterEach(() => {
      process.env['NODE_ENV'] = saved;
    });

    it('CP-2776 (M5): no espera la conciliación (vuelve enseguida) y en pruebas no corre', () => {
      const reconcile = jest.spyOn(scheduler, 'reconcileEmissions').mockImplementation(() => new Promise(() => undefined));
      expect(scheduler.onApplicationBootstrap()).toBeUndefined();
      expect(reconcile).not.toHaveBeenCalled(); // NODE_ENV=test
    });

    it('CP-2776 (M5): fuera de pruebas la lanza sin esperarla y un error no tira el arranque', async () => {
      process.env['NODE_ENV'] = 'production';
      const reconcile = jest.spyOn(scheduler, 'reconcileEmissions').mockRejectedValue(new Error('ARCA lento'));
      expect(scheduler.onApplicationBootstrap()).toBeUndefined();
      await new Promise((r) => setImmediate(r));
      expect(reconcile).toHaveBeenCalledTimes(1);
    });
  });

  // ── A. checkCertificateExpiry ─────────────────────────────────────────────

  describe('checkCertificateExpiry', () => {
    it('should send a low-priority notification when cert expires in 10 days', async () => {
      const cert = makeCert(10);
      prisma.client.arcaCertificate.findMany.mockResolvedValue([cert]);
      prisma.client.arcaRequestLog.findFirst.mockResolvedValue(null); // not warned yet
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);

      const result = await scheduler.checkCertificateExpiry();

      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-1',
          userId: 'admin-1',
          type: 'FiscalCertExpiry',
        }),
      );
      // low-priority: title should NOT contain "urgente" or "vencido"
      const callArg = notifications.createNotification.mock.calls[0][0];
      expect(callArg.title).toMatch(/vence en 10 días/i);
      expect(result.notified).toBe(1);
    });

    it('should send a high-priority notification when cert expires in 5 days', async () => {
      const cert = makeCert(5);
      prisma.client.arcaCertificate.findMany.mockResolvedValue([cert]);
      prisma.client.arcaRequestLog.findFirst.mockResolvedValue(null);
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);

      await scheduler.checkCertificateExpiry();

      const callArg = notifications.createNotification.mock.calls[0][0];
      expect(callArg.title).toMatch(/urgente/i);
    });

    it('should deactivate cert and send critical notification when already expired', async () => {
      const cert = makeCert(-2); // 2 days past expiry
      prisma.client.arcaCertificate.findMany.mockResolvedValue([cert]);
      prisma.client.arcaRequestLog.findFirst.mockResolvedValue(null);
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);

      await scheduler.checkCertificateExpiry();

      expect(prisma.client.arcaCertificate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: cert.id },
          data: { isActive: false },
        }),
      );
      const callArg = notifications.createNotification.mock.calls[0][0];
      expect(callArg.title).toMatch(/vencido/i);
    });

    it('idempotency: does NOT send a second notification when already warned today at the same level', async () => {
      const cert = makeCert(10);
      prisma.client.arcaCertificate.findMany.mockResolvedValue([cert]);
      // Simulate already-warned log
      prisma.client.arcaRequestLog.findFirst.mockResolvedValue({ id: 'existing-log' });

      await scheduler.checkCertificateExpiry();

      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('idempotency: running twice same-day does NOT send two notifications', async () => {
      const cert = makeCert(10);
      prisma.client.arcaCertificate.findMany.mockResolvedValue([cert]);
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);

      // First run — no prior log
      prisma.client.arcaRequestLog.findFirst.mockResolvedValueOnce(null);
      await scheduler.checkCertificateExpiry();

      // Second run — findFirst returns the log created by first run
      prisma.client.arcaRequestLog.findFirst.mockResolvedValueOnce({ id: 'log-1' });
      await scheduler.checkCertificateExpiry();

      // Notification sent exactly once
      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    });

    it('returns 0 checked and 0 notified when no expiring certs exist', async () => {
      prisma.client.arcaCertificate.findMany.mockResolvedValue([]);

      const result = await scheduler.checkCertificateExpiry();

      expect(result.checked).toBe(0);
      expect(result.notified).toBe(0);
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });
  });

  // ── B. healthcheckDelegations ─────────────────────────────────────────────

  describe('healthcheckDelegations', () => {
    it('flips status to Revoked and notifies when delegation auth fails', async () => {
      const issuer = makeIssuer('Active');
      prisma.client.arcaIssuer.findMany.mockResolvedValue([issuer]);
      arca.verifyDelegation.mockResolvedValue({ ok: false, error: 'auth error' });
      // Simulate issuer updated to Revoked by verifyDelegation internals
      prisma.client.arcaIssuer.findUnique.mockResolvedValue({ delegationStatus: 'Revoked' });
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);

      const result = await scheduler.healthcheckDelegations();

      expect(notifications.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-1',
          userId: 'admin-1',
          type: 'FiscalDelegationRevoked',
        }),
      );
      expect(result.revoked).toBe(1);
      expect(result.refreshed).toBe(0);
    });

    it('increments refreshed when delegation is healthy', async () => {
      const issuer = makeIssuer('Active');
      prisma.client.arcaIssuer.findMany.mockResolvedValue([issuer]);
      arca.verifyDelegation.mockResolvedValue({ ok: true });

      const result = await scheduler.healthcheckDelegations();

      expect(result.refreshed).toBe(1);
      expect(result.revoked).toBe(0);
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('skips revoked issuers from query (only active + non-revoked are fetched)', async () => {
      // The scheduler queries { delegationStatus: { not: 'Revoked' } }
      // This test verifies that if the mock returns empty (simulating no
      // qualifying issuers), nothing is processed.
      prisma.client.arcaIssuer.findMany.mockResolvedValue([]);

      const result = await scheduler.healthcheckDelegations();

      expect(result.checked).toBe(0);
      expect(arca.verifyDelegation).not.toHaveBeenCalled();
    });

    it('does not notify when transient failure leaves status unchanged', async () => {
      const issuer = makeIssuer('Active');
      prisma.client.arcaIssuer.findMany.mockResolvedValue([issuer]);
      arca.verifyDelegation.mockResolvedValue({ ok: false, error: 'network timeout' });
      // Status NOT updated to Revoked (transient error path in verifyDelegation)
      prisma.client.arcaIssuer.findUnique.mockResolvedValue({ delegationStatus: 'Active' });

      const result = await scheduler.healthcheckDelegations();

      expect(notifications.createNotification).not.toHaveBeenCalled();
      expect(result.revoked).toBe(0);
    });
  });
});
