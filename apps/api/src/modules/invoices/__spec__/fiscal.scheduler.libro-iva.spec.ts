/**
 * FiscalScheduler — Libro IVA Ventas: el mes anterior, el libro presentado, el aviso, y la conciliación de emisiones.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { FiscalScheduler } from '../fiscal.scheduler';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ArcaService } from '../arca/arca.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { LibroIvaService } from '../libro-iva.service';
import { EmissionService } from '../emission.service';
import { TenantCron } from '../../../common/scheduler/tenant-cron';
import { makeTenantCron } from '../../../common/scheduler/tenant-cron.testing';

async function build(generated: any[] = [{ id: 'l-1', rowCount: 4 }]) {
  const prisma: any = {
    baseClient: {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
      tenant: { findMany: jest.fn().mockResolvedValue([{ id: 'tenant-1', name: 'Inmobiliaria' }]) },
    },
    client: {
      arcaCertificate: { findFirst: jest.fn().mockResolvedValue({ isProduction: true, updatedAt: new Date() }) },
    },
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  const libroIva = { generateForPeriod: jest.fn().mockResolvedValue(generated) };
  const emission = { reconcileStale: jest.fn().mockResolvedValue({ authorized: 0, released: 0, unknown: 0, failed: 0 }) };
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      FiscalScheduler,
      { provide: PrismaService, useValue: prisma },
      { provide: ArcaService, useValue: {} },
      { provide: EmissionService, useValue: emission },
      { provide: NotificationsService, useValue: notifications },
      { provide: LibroIvaService, useValue: libroIva },
      { provide: TenantCron, useFactory: () => makeTenantCron([], prisma).tenantCron },
    ],
  }).compile();
  return { scheduler: module.get(FiscalScheduler), prisma, notifications, libroIva, emission };
}

describe('CP-1937: Libro IVA: proceso automático y aviso', () => {
  it('genera el libro del mes anterior sin pisar los presentados', async () => {
    const { scheduler, libroIva } = await build();
    await scheduler.generateLibroIvaVentas();
    expect(libroIva.generateForPeriod).toHaveBeenCalledTimes(1);
    const [tenantId, period, options] = libroIva.generateForPeriod.mock.calls[0];
    expect(tenantId).toBe('tenant-1');
    expect(period).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    expect(options).toMatchObject({ skipPresented: true });
  });

  it('el aviso mensual lleva a la pantalla fiscal y no a un enlace del almacenamiento', async () => {
    const { scheduler, notifications } = await build();
    await scheduler.generateLibroIvaVentas();
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    const { message } = notifications.createNotification.mock.calls[0][0];
    expect(message).toContain('/configuracion/fiscal?tab=libroIva&period=');
    expect(message).not.toContain('storage.example');
    expect(message).not.toMatch(/https?:\/\//);
  });

  it('si no se generó ningún libro (ninguno nuevo o todos presentados) no avisa', async () => {
    const { scheduler, notifications } = await build([]);
    await expect(scheduler.generateLibroIvaVentas()).resolves.toEqual({ processed: 0, skipped: 1 });
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });
});

describe('CP-1958: conciliación periódica de emisiones', () => {
  it('concilia los intentos sin resolver de cada inmobiliaria, de todos los ambientes', async () => {
    const { scheduler, emission } = await build();
    emission.reconcileStale.mockResolvedValue({ authorized: 1, released: 2, unknown: 0, failed: 0 });
    const total = await scheduler.reconcileEmissions();
    expect(emission.reconcileStale).toHaveBeenCalledWith('tenant-1');
    expect(total).toEqual({ authorized: 1, released: 2, unknown: 0, failed: 0 });
  });

  it('CP-2330: si un intento no se pudo guardar avisa a los administradores y sigue con las demás inmobiliarias', async () => {
    const { scheduler, emission, notifications } = await build();
    emission.reconcileStale.mockResolvedValue({ authorized: 0, released: 0, unknown: 0, failed: 2, alerts: 2 });
    const total = await scheduler.reconcileEmissions();
    expect(total.failed).toBe(2);
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification.mock.calls[0][0]).toMatchObject({ type: 'FiscalEmissionUnresolved', userId: 'admin-1' });
  });
});
