import { Module, type INestApplicationContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ClsService } from 'nestjs-cls';
import { AuditModule } from '../common/audit/audit.module';
import { CommonMessagingModule } from '../common/messaging/messaging.module';
import { PdfModule } from '../common/pdf/pdf.module';
import { ReadPolicyModule } from '../common/read-policy/read-policy.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { PrismaService } from '../common/prisma/prisma.service';
import { SchedulerModule } from '../common/scheduler/scheduler.module';
import { TenantContextModule } from '../common/tenant/tenant-context.module';
import { TenantContextService } from '../common/tenant/tenant-context.service';
import { LiquidacionesModule } from '../modules/liquidaciones/liquidaciones.module';
import { LiquidacionesService } from '../modules/liquidaciones/liquidaciones.service';
import {
  formatRentMaintenanceReport,
  formatTenantList,
  parseRentMaintenanceArgs,
  runRentMaintenance,
  RENT_MAINTENANCE_USAGE,
  type MaintenanceResult,
  type RentMaintenanceDeps,
} from './rent-maintenance';

/**
 * Lo mínimo para correr el mantenimiento fuera del servidor HTTP: la configuración, la base, el
 * contexto de inmobiliaria y el módulo de liquidaciones. Sin `ScheduleModule.forRoot()` ningún
 * proceso programado se registra, así que el comando no dispara crons ni envíos mientras corre.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    TenantContextModule,
    PrismaModule,
    AuditModule,
    SchedulerModule,
    CommonMessagingModule,
    PdfModule,
    ReadPolicyModule,
    LiquidacionesModule,
  ],
})
export class RentMaintenanceCliModule {}

/** Las piezas del comando sobre un contexto de la aplicación ya creado (el del comando o el de una prueba). */
export function rentMaintenanceDeps(app: INestApplicationContext): RentMaintenanceDeps {
  const prisma = app.get(PrismaService);
  const cls = app.get(ClsService);
  const tenantContext = app.get(TenantContextService);
  const liquidaciones = app.get(LiquidacionesService);
  return {
    // La lista de inmobiliarias es lo único que se lee sin contexto, como en los procesos programados.
    listTenants: (tenantId) =>
      prisma.baseClient.tenant.findMany({
        where: tenantId ? { id: tenantId } : { isActive: true },
        select: { id: true, name: true, isActive: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    inTenant: (tenantId, fn) =>
      cls.run({ ifNested: 'override' }, async () => {
        tenantContext.setTenantId(tenantId);
        return fn();
      }),
    recalculateDrafts: (body) => liquidaciones.recalculateDrafts(body) as Promise<MaintenanceResult>,
    propertiesOf: (ids) =>
      ids.length === 0
        ? Promise.resolve([])
        : prisma.client.contract.findMany({
            where: { id: { in: ids } },
            select: { id: true, property: { select: { title: true, street: true, number: true, floor: true, apartment: true } } },
          }),
  };
}

/**
 * El comando sobre un contexto ya creado: imprime con `write` y devuelve el código de salida (0 bien,
 * 1 si alguna inmobiliaria falló, 2 error de uso).
 */
export async function runRentMaintenanceCommand(app: INestApplicationContext, argv: string[], write: (text: string) => void): Promise<number> {
  let options;
  try {
    options = parseRentMaintenanceArgs(argv);
  } catch (err) {
    write(`${(err as Error).message}\n\n${RENT_MAINTENANCE_USAGE}\n`);
    return 2;
  }
  if (options.help) {
    write(`${RENT_MAINTENANCE_USAGE}\n`);
    return 0;
  }
  const deps = rentMaintenanceDeps(app);
  if (options.list) {
    const all = await app.get(PrismaService).baseClient.tenant.findMany({ select: { id: true, name: true, isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    write(formatTenantList(all));
    return 0;
  }
  let report;
  try {
    report = await runRentMaintenance(deps, options);
  } catch (err) {
    write(`${(err as Error).message}\n`);
    return 2;
  }
  write(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatRentMaintenanceReport(report));
  return report.totals.failedTenants > 0 ? 1 : 0;
}

/** Punto de entrada de `node dist/main mantenimiento-alquileres …`: crea el contexto, corre y lo cierra. */
export async function rentMaintenanceCli(argv: string[]): Promise<number> {
  const app = await NestFactory.createApplicationContext(RentMaintenanceCliModule, { logger: ['error', 'warn'] });
  try {
    return await runRentMaintenanceCommand(app, argv, (text) => process.stdout.write(text));
  } finally {
    await app.close();
  }
}
