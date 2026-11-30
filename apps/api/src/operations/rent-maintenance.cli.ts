import { existsSync, readdirSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { Module, type INestApplicationContext, type LogLevel } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ClsService } from 'nestjs-cls';
import { byCode } from '../common/compare';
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
  connectionLines,
  parseRentMaintenanceArgs,
  resultLine,
  resultName,
  runRentMaintenance,
  RENT_MAINTENANCE_USAGE,
  type ConnectionInfo,
  type MaintenanceResult,
  type RentMaintenanceDeps,
} from './rent-maintenance';

/**
 * Lo mínimo para correr el mantenimiento fuera del servidor HTTP: la configuración, la base, el
 * contexto de inmobiliaria y el módulo de liquidaciones. Sin `ScheduleModule.forRoot()` ningún
 * proceso programado se registra, y la reparación de la eliminación lógica del arranque
 * (`SoftDeleteCoherenceModule`) no está: al armarlo solo corren la conexión a la base
 * (`PrismaService.onModuleInit`) y el registro de quién hace la cuenta de las diferencias
 * (`LiquidacionesService.onModuleInit`), que no escriben (CP-3234). No lee ningún `.env`: usa solo las
 * variables del proceso.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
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
class RentMaintenanceCliModule {}

const READ_ONLY_OPTION = '-c default_transaction_read_only=on';

/** La misma URL con la sesión en solo lectura (`options` de libpq, que también entiende Prisma). */
export function readOnlyUrl(url: string): string {
  const at = url.indexOf('?');
  const base = at === -1 ? url : url.slice(0, at);
  const params = at === -1 ? [] : url.slice(at + 1).split('&').filter(Boolean);
  const i = params.findIndex((p) => p.startsWith('options='));
  if (i === -1) params.push(`options=${encodeURIComponent(READ_ONLY_OPTION)}`);
  else params[i] = `${params[i]}${encodeURIComponent(` ${READ_ONLY_OPTION}`)}`;
  return `${base}?${params.join('&')}`;
}

/**
 * El contexto del comando sobre `DATABASE_URL`: en prueba (`readOnly`), con la sesión de la base en solo
 * lectura, así que cualquier escritura (también de un gancho de arranque) falla en lugar de escribir.
 */
export async function createRentMaintenanceContext(opts: { readOnly: boolean; logger?: false | LogLevel[] }): Promise<INestApplicationContext> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL');
  process.env.DATABASE_URL = opts.readOnly ? readOnlyUrl(url) : url;
  try {
    return await NestFactory.createApplicationContext(RentMaintenanceCliModule, { logger: opts.logger ?? ['error', 'warn'], abortOnError: false });
  } finally {
    process.env.DATABASE_URL = url;
  }
}

/** La última carpeta de migraciones que trae el código (desde la raíz del repositorio o desde `apps/api`). */
function codeMigration(): string | null {
  for (const dir of [join(process.cwd(), 'apps/api/prisma/migrations'), join(process.cwd(), 'prisma/migrations')]) {
    if (!existsSync(dir)) continue;
    const names = readdirSync(dir).filter((n) => /^\d{14}_/.test(n)).sort(byCode);
    return names.at(-1) ?? null;
  }
  return null;
}

/** Servidor y puerto de una URL de conexión: nunca el usuario ni la clave. */
export function serverOf(url: string): { host: string; port: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname || 'desconocido', port: parsed.port || '5432' };
  } catch {
    // Una URL que no se puede leer: la base igual la dice el servidor.
    return { host: 'desconocido', port: '5432' };
  }
}

/** A qué base se conectó el contexto, sin usuario ni clave, y qué ve. */
async function connectionOf(app: INestApplicationContext): Promise<ConnectionInfo> {
  const prisma = app.get(PrismaService);
  const db = prisma.baseClient;
  const [[server], [last], tenants, activeTenants, contracts] = await Promise.all([
    db.$queryRaw<{ database: string; ro: string }[]>`SELECT current_database() AS database, current_setting('default_transaction_read_only') AS ro`,
    db.$queryRaw<{ name: string | null }[]>`SELECT max(migration_name) AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
    db.tenant.count(),
    db.tenant.count({ where: { isActive: true } }),
    db.contract.count(),
  ]);
  const { host, port } = serverOf(process.env.DATABASE_URL ?? '');
  return {
    host,
    port,
    database: server.database,
    readOnly: server.ro === 'on',
    tenants,
    activeTenants,
    contracts,
    codeMigration: codeMigration(),
    dbMigration: last?.name ?? null,
    deployment: process.env.RAILWAY_DEPLOYMENT_ID ?? null,
    commit: process.env.RAILWAY_GIT_COMMIT_SHA ?? null,
  };
}

/** Las piezas del comando sobre un contexto de la aplicación ya creado (el del comando o el de una prueba). */
function rentMaintenanceDeps(app: INestApplicationContext): RentMaintenanceDeps {
  const prisma = app.get(PrismaService);
  const cls = app.get(ClsService);
  const tenantContext = app.get(TenantContextService);
  const liquidaciones = app.get(LiquidacionesService);
  // Queda en la auditoría de lo que se aplique: vino del comando, desde qué equipo y con qué usuario del sistema.
  const origin = { via: 'comando de operación mantenimiento-alquileres', host: hostname(), user: userInfo().username };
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
    recalculateDrafts: (body) => liquidaciones.recalculateDrafts(body, body.dryRun ? undefined : origin) as Promise<MaintenanceResult>,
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
 * 1 si alguna inmobiliaria falló, 2 error de uso). La prueba exige una sesión de solo lectura; aplicar,
 * una con escritura y `--base` con el nombre de la base conectada.
 */
export async function runRentMaintenanceCommand(app: INestApplicationContext, argv: string[], write: (text: string) => void): Promise<number> {
  const { code, json } = await executeRentMaintenance(app, argv, write);
  // El código de salida no atraviesa `railway ssh` (un 2 llega como 1): la última línea de texto lo dice. El JSON es
  // un solo documento y lleva el resultado en `resultado`.
  if (!json) write(`${resultLine(code)}\n`);
  return code;
}

async function executeRentMaintenance(app: INestApplicationContext, argv: string[], write: (text: string) => void): Promise<{ code: number; json: boolean }> {
  let options;
  try {
    options = parseRentMaintenanceArgs(argv);
  } catch (err) {
    write(`${(err as Error).message}\n\n${RENT_MAINTENANCE_USAGE}\n`);
    return { code: 2, json: false };
  }
  if (options.help) {
    write(`${RENT_MAINTENANCE_USAGE}\n`);
    return { code: 0, json: false };
  }
  const connection = await connectionOf(app);
  if (options.apply) {
    if (!options.base) {
      write(`${connectionLines(connection).join('\n')}\n\nPara aplicar hay que indicar --base ${connection.database} (el nombre de la base conectada).\n`);
      return { code: 2, json: false };
    }
    if (options.base !== connection.database) {
      write(`${connectionLines(connection).join('\n')}\n\n--base ${options.base} no coincide: la base conectada es ${connection.database}. No se aplicó nada.\n`);
      return { code: 2, json: false };
    }
    if (connection.readOnly) {
      write('La sesión es de solo lectura: para aplicar, el comando abre la base con escritura.\n');
      return { code: 2, json: false };
    }
  } else if (!connection.readOnly) {
    write('La sesión no quedó en solo lectura: la prueba no se corre.\n');
    return { code: 2, json: false };
  }
  if (options.list) {
    const all = await app.get(PrismaService).baseClient.tenant.findMany({ select: { id: true, name: true, isActive: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    write(`${connectionLines(connection).join('\n')}\n\n${formatTenantList(all)}`);
    return { code: 0, json: false };
  }
  let report;
  try {
    report = { connection, ...(await runRentMaintenance(rentMaintenanceDeps(app), options)) };
  } catch (err) {
    write(`${(err as Error).message}\n`);
    return { code: 2, json: false };
  }
  const code = report.totals.failedTenants > 0 ? 1 : 0;
  write(options.json ? `${JSON.stringify({ ...report, resultado: resultName(code) }, null, 2)}\n` : formatRentMaintenanceReport(report));
  return { code, json: options.json };
}

/**
 * Punto de entrada de `node dist/main mantenimiento-alquileres …`: sin `DATABASE_URL` falla (no busca un
 * `.env`); abre el contexto en solo lectura salvo con `--aplicar`, corre y lo cierra.
 */
export async function rentMaintenanceCli(argv: string[], write: (text: string) => void = (text) => process.stdout.write(text)): Promise<number> {
  if (!process.env.DATABASE_URL) {
    write('Falta DATABASE_URL: el comando usa solo la base de esa variable (no lee ningún .env). Correlo dentro del servicio de la API o exportala antes.\n');
    write(`${resultLine(2)}\n`);
    return 2;
  }
  let apply = false;
  try {
    apply = parseRentMaintenanceArgs(argv).apply;
  } catch {
    // El error de uso lo informa el comando, con la ayuda.
  }
  const app = await createRentMaintenanceContext({ readOnly: !apply });
  try {
    return await runRentMaintenanceCommand(app, argv, write);
  } finally {
    await app.close();
  }
}
