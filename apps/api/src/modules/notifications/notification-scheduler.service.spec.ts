import { Logger } from '@nestjs/common';
import { NotificationSchedulerService } from './notification-scheduler.service';
import { makeTenantCron } from '../../common/scheduler/tenant-cron.testing';

const mockCreateNotification = jest.fn();
const mockEnqueue = jest.fn().mockResolvedValue({ id: 'm', status: 'Pending', statusReason: null, created: true });

const mockNotificationsService = {
  createNotification: mockCreateNotification,
} as any;

const mockOutbox = { enqueue: mockEnqueue } as any;

function createMockPrismaService() {
  return {
    baseClient: {
      tenant: { findMany: jest.fn() },
      user: { findMany: jest.fn() },
    },
    client: {
      service: { findMany: jest.fn() },
      contract: { findMany: jest.fn() },
      liquidacion: { findMany: jest.fn() },
      lead: { findMany: jest.fn() },
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    },
  } as any;
}

describe('NotificationSchedulerService', () => {
  let scheduler: NotificationSchedulerService;
  let prisma: ReturnType<typeof createMockPrismaService>;
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = createMockPrismaService();
    scheduler = new NotificationSchedulerService(
      prisma,
      mockNotificationsService,
      mockOutbox,
      makeTenantCron([], prisma).tenantCron,
    );
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('no-ops all jobs when NODE_ENV=test (runGuarded skips)', async () => {
    process.env.NODE_ENV = 'test';

    await scheduler.handleServiceDueReminders();
    await scheduler.handleContractExpiryWarnings();
    await scheduler.handleOverdueLiquidaciones();

    expect(prisma.baseClient.tenant.findMany).not.toHaveBeenCalled();
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('creates service-due notifications for due services', async () => {
    process.env.NODE_ENV = 'production';
    prisma.baseClient.tenant.findMany.mockResolvedValue([
      { id: 't1', name: 'Inmo Uno' },
    ]);
    const today = new Date();
    prisma.client.service.findMany.mockResolvedValue([
      {
        id: 's1',
        propertyId: 'p1',
        dueDay: today.getDate(),
        serviceType: 'Expensas',
        isActive: true,
        property: { title: 'Depto Centro' },
      },
    ]);
    prisma.baseClient.user.findMany.mockResolvedValue([
      { id: 'u1', email: 'admin@inmo.test' },
    ]);

    await scheduler.handleServiceDueReminders();

    expect(mockCreateNotification).toHaveBeenCalledTimes(1);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        userId: 'u1',
        type: 'ServiceDueReminder',
        // El servicio no tiene pantalla: el aviso lleva a la ficha de la propiedad.
        entityType: 'Property',
        entityId: 'p1',
      }),
    );
  });

  it('does not throw when a tenant query rejects (per-tenant guard)', async () => {
    process.env.NODE_ENV = 'production';
    prisma.baseClient.tenant.findMany.mockResolvedValue([
      { id: 't1', name: 'Inmo Uno' },
    ]);
    prisma.client.contract.findMany.mockRejectedValue(
      new Error('db down'),
    );

    await expect(
      scheduler.handleContractExpiryWarnings(),
    ).resolves.toBeUndefined();
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  // ── Avisos de vencimiento de contrato (CP-242, DEF-22) ─────────────────────

  describe('contract-expiry-warnings: un aviso por contrato y umbral', () => {
    let END_DATE = new Date('2026-03-26T00:00:00.000Z');
    const users = [
      { id: 'u1', email: 'admin@inmo.test' },
      { id: 'u2', email: 'gerente@inmo.test' },
    ];
    let stored: any[];

    /** "Hoy" a media tarde de Buenos Aires para el día dado. */
    const setToday = (isoDay: string) =>
      jest.useFakeTimers({ now: new Date(`${isoDay}T15:00:00.000Z`) });

    beforeEach(() => {
      process.env.NODE_ENV = 'production';
      stored = [];
      END_DATE = new Date('2026-03-26T00:00:00.000Z');
      prisma.client.notification = {
        findFirst: jest.fn(async ({ where }: any) =>
          stored.find((n) =>
            Object.entries(where).every(([key, value]: [string, any]) =>
              value && typeof value === 'object' && 'contains' in value
                ? String(n[key]).includes(value.contains)
                : n[key] === value,
            ),
          ) ?? null,
        ),
      };
      mockCreateNotification.mockImplementation(async (params: any) => {
        const row = { id: `n${stored.length + 1}`, ...params };
        stored.push(row);
        return row;
      });
      prisma.baseClient.tenant.findMany.mockResolvedValue([{ id: 't1', name: 'Inmo Uno' }]);
      prisma.baseClient.user.findMany.mockResolvedValue(users);
      // Como la base: solo devuelve el contrato si vence dentro del rango pedido.
      prisma.client.contract.findMany.mockImplementation(async ({ where }: any) =>
        END_DATE >= where.OR[1].endDate.gte && END_DATE <= where.OR[1].endDate.lte
          ? [{ id: 'c1', endDate: END_DATE, property: { title: 'Depto Centro' } }]
          : [],
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('correr el barrido dos veces el mismo día no duplica avisos ni mails', async () => {
      setToday('2026-03-01'); // faltan 25 días

      await scheduler.handleContractExpiryWarnings();
      await scheduler.handleContractExpiryWarnings();

      expect(stored).toHaveLength(2); // uno por usuario
      expect(mockEnqueue).toHaveBeenCalledTimes(2);
    });

    it('CP-2374 — con un fin nuevo (prórroga o renovación) el mismo umbral vuelve a avisar', async () => {
      setToday('2026-03-01'); // faltan 25 días: umbral 30
      await scheduler.handleContractExpiryWarnings();
      expect(stored.filter((n) => n.userId === 'u1')).toHaveLength(1);

      // El contrato se prorrogó y vence 20 días después: es otro fin, otro aviso, aunque el umbral sea el mismo.
      END_DATE = new Date('2026-03-21T00:00:00.000Z');
      setToday('2026-03-01'); // faltan 20 días: umbral 30
      await scheduler.handleContractExpiryWarnings();

      const ofUser = stored.filter((n) => n.userId === 'u1');
      expect(ofUser).toHaveLength(2);
      expect(ofUser[0].message).not.toBe(ofUser[1].message);
    });

    it('en días consecutivos avisa una vez por umbral: 30, 15 y 7 días', async () => {
      const days = [
        '2026-03-01', // 25 días: umbral 30
        '2026-03-02', // 24 días: ya avisado
        '2026-03-10', // 16 días: ya avisado
        '2026-03-11', // 15 días: umbral 15
        '2026-03-12', // 14 días: ya avisado
        '2026-03-19', // 7 días: umbral 7
        '2026-03-20', // 6 días: ya avisado
        '2026-03-25', // 1 día: ya avisado
      ];
      for (const day of days) {
        setToday(day);
        await scheduler.handleContractExpiryWarnings();
      }

      const ofUser = stored.filter((n) => n.userId === 'u1');
      expect(ofUser).toHaveLength(3);
      expect(ofUser[0].title).toContain('30 días');
      expect(ofUser[1].title).toContain('15 días');
      expect(ofUser[2].title).toContain('7 días');
      expect(stored).toHaveLength(6);
      expect(mockEnqueue).toHaveBeenCalledTimes(6);
    });

    it('un contrato que entra directo al último umbral recibe un solo aviso', async () => {
      for (const day of ['2026-03-20', '2026-03-21', '2026-03-22']) {
        setToday(day); // 6, 5 y 4 días
        await scheduler.handleContractExpiryWarnings();
      }

      expect(stored.filter((n) => n.userId === 'u1')).toHaveLength(1);
      expect(stored[0].title).toContain('7 días');
    });

    it('avisa según el fin real (prórroga de palabra) y no según el fin pactado', async () => {
      const ACTUAL_END = new Date('2026-03-08T00:00:00.000Z');
      // Como la base: el fin efectivo es el real si existe y si no el pactado.
      prisma.client.contract.findMany.mockImplementation(async ({ where }: any) => {
        const [withActual] = where.OR;
        const inRange =
          ACTUAL_END >= withActual.actualEndDate.gte && ACTUAL_END <= withActual.actualEndDate.lte;
        return inRange
          ? [{ id: 'c1', endDate: new Date('2026-02-20T00:00:00.000Z'), actualEndDate: ACTUAL_END, property: { title: 'Depto Centro' } }]
          : [];
      });
      setToday('2026-03-01'); // el fin pactado ya pasó; el real está a 7 días

      await scheduler.handleContractExpiryWarnings();

      const ofUser = stored.filter((n) => n.userId === 'u1');
      expect(ofUser).toHaveLength(1);
      expect(ofUser[0].title).toContain('7 días');
      expect(ofUser[0].message).toContain('08/03/2026');
    });

    it('no avisa lo que vence después de 30 días', async () => {
      setToday('2026-02-10'); // faltan 44 días

      await scheduler.handleContractExpiryWarnings();

      expect(stored).toHaveLength(0);
    });
  });

  describe('overdue-liquidaciones: el mail va por la bandeja de salida', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
      prisma.baseClient.tenant.findMany.mockResolvedValue([{ id: 't1', name: 'Inmo Uno' }]);
      prisma.baseClient.user.findMany.mockResolvedValue([{ id: 'u1', email: 'liq@inmo.test' }]);
      prisma.client.liquidacion.findMany.mockResolvedValue([
        {
          id: 'l1',
          period: new Date('2026-10-01T12:00:00.000Z'),
          dueDate: new Date('2026-10-10T12:00:00.000Z'),
          contract: { property: { title: 'Depto Centro' } },
        },
      ]);
    });

    it('encola un aviso al personal por notificación creada, con su clave', async () => {
      mockCreateNotification.mockResolvedValueOnce({ id: 'n-77' });
      await scheduler.handleOverdueLiquidaciones();
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      const [, input] = mockEnqueue.mock.calls[0];
      expect(input).toMatchObject({
        channel: 'Email',
        templateKey: 'staff_alert',
        to: 'liq@inmo.test',
        relatedType: 'Notification',
        relatedId: 'n-77',
        idempotencyKey: 'Notification:n-77:Email',
      });
      expect(input.vars).toMatchObject({ subject: 'Liquidación vencida — Depto Centro', agency: 'Inmo Uno' });
    });

    it('si el aviso ya existía (no se creó otro) tampoco se encola el mail', async () => {
      mockCreateNotification.mockResolvedValueOnce(null);
      await scheduler.handleOverdueLiquidaciones();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('un error al encolar no corta el barrido', async () => {
      mockCreateNotification.mockResolvedValueOnce({ id: 'n-1' });
      mockEnqueue.mockRejectedValueOnce(new Error('NO_CONTACT_ADDRESS'));
      await expect(scheduler.handleOverdueLiquidaciones()).resolves.toBeUndefined();
    });
  });

  describe('zona horaria de los crons', () => {
    it.each([
      'handleServiceDueReminders',
      'handleContractExpiryWarnings',
      'handleOverdueLiquidaciones',
      'handleStaleLeadAlerts',
    ])('%s corre en hora de Buenos Aires', (method) => {
      const options = Reflect.getMetadata(
        'SCHEDULE_CRON_OPTIONS',
        (NotificationSchedulerService.prototype as any)[method],
      );

      expect(options.timeZone).toBe('America/Argentina/Buenos_Aires');
    });
  });
});
