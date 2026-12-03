import { Module, type INestApplicationContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FileCryptoModule } from '../common/file-crypto/file-crypto.module';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { KeyVersionsModule } from '../common/files/key-versions.module';
import { PiiBackfillService, type BackfillReport, type VerifyReport } from '../common/pii/pii-backfill.service';
import { PiiModule } from '../common/pii/pii.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { TenantContextModule } from '../common/tenant/tenant-context.module';

/**
 * Comando de operación del relleno del cifrado de datos personales (ADR-0027):
 *
 *   node dist/main cifrar-datos-personales [--verificar] [--lote <n>] [--json]
 *
 * Sin opciones cifra lo que quede pendiente (lo mismo que hace la API al arrancar y cada 10 minutos, así que correrlo a
 * mano es seguro y no pisa a la API: el relleno se serializa con un bloqueo de la base). Con `--verificar` no escribe:
 * cuenta los pendientes y comprueba que todo lo cifrado abre con los datos de su fila y da el texto en claro; sale con 0
 * solo si no hay pendientes ni discrepancias. La salida nunca trae un dato personal: solo cantidades, tablas e ids.
 */
export const PII_BACKFILL_COMMAND = 'cifrar-datos-personales';

export const PII_BACKFILL_USAGE = `Uso: node dist/main ${PII_BACKFILL_COMMAND} [opciones]

Cifra el CUIT, el DNI, el CBU, el alias y el titular que todavía están en claro (y vacía el texto), y sella los datos
personales de la auditoría anterior. Usa solo DATABASE_URL y las
claves maestras del ambiente (no lee ningún archivo .env).

  --verificar   no escribe: cuenta pendientes y comprueba que lo cifrado abre, que los índices coinciden y que lo sellado en la
                auditoría se abre
  --lote <n>    filas por transacción (por defecto 200, máximo 1000)
  --json        el informe en JSON
  --ayuda       esta ayuda

Código de salida: 0 bien (con --verificar, nada pendiente ni discrepancias), 1 hay pendientes o discrepancias,
2 error de uso o sin clave.`;

export interface PiiBackfillOptions {
  verify: boolean;
  batch: number | null;
  json: boolean;
  help: boolean;
}

export function parsePiiBackfillArgs(argv: string[]): PiiBackfillOptions {
  const options: PiiBackfillOptions = { verify: false, batch: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verificar') options.verify = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--ayuda' || arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--lote') {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1 || value > 1000) throw new Error('--lote necesita un entero entre 1 y 1000');
      options.batch = value;
    } else throw new Error(`Opción desconocida: ${arg}`);
  }
  return options;
}

const total = (p: { persons: number; bankAccounts: number }) => p.persons + p.bankAccounts;

export function formatBackfill(report: BackfillReport): string {
  return [
    `Cifradas: ${report.persons} personas y ${report.bankAccounts} cuentas. Auditoría sellada: ${report.auditLogs} registros.`,
    `Con error: ${report.failed}.`,
    ...report.failures.slice(0, 50).map((f) => `  ${f.table} ${f.id} ${f.field}`),
    ...(report.failures.length > 50 ? [`  ... y ${report.failures.length - 50} más`] : []),
    `Pendientes: ${report.pending.persons} personas y ${report.pending.bankAccounts} cuentas; ${report.pendingAudit} registros de auditoría.`,
    '',
  ].join('\n');
}

export function formatVerify(report: VerifyReport): string {
  const lines = [
    `Filas con datos cifrados revisadas: ${report.checked}.`,
    `Pendientes: ${report.pending.persons} personas y ${report.pending.bankAccounts} cuentas.`,
    `Discrepancias: ${report.mismatches.length}.`,
    ...report.mismatches.slice(0, 50).map((m) => `  ${m.table} ${m.id} ${m.field}`),
  ];
  if (report.mismatches.length > 50) lines.push(`  ... y ${report.mismatches.length - 50} más`);
  return `${lines.join('\n')}\n`;
}

/** Lo mínimo para correr el comando fuera del servidor HTTP: configuración, base y claves, sin procesos programados. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    TenantContextModule,
    PrismaModule,
    FileCryptoModule,
    KeyVersionsModule,
    PiiModule,
  ],
})
class PiiBackfillCliModule {}

/** El comando sobre un contexto ya creado: imprime con `write` y devuelve el código de salida. */
export async function runPiiBackfillCommand(app: INestApplicationContext, argv: string[], write: (text: string) => void): Promise<number> {
  let options: PiiBackfillOptions;
  try {
    options = parsePiiBackfillArgs(argv);
  } catch (err) {
    write(`${(err as Error).message}\n\n${PII_BACKFILL_USAGE}\n`);
    return 2;
  }
  if (options.help) {
    write(`${PII_BACKFILL_USAGE}\n`);
    return 0;
  }
  const state = await app.get(KeyringService).verify();
  if (state !== 'ready') {
    write(`La clave maestra de datos no está lista (${state}): no se puede ${options.verify ? 'verificar' : 'cifrar'}.\n`);
    return 2;
  }
  const backfill = app.get(PiiBackfillService);
  if (options.verify) {
    const report = await backfill.verify();
    write(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatVerify(report));
    return total(report.pending) === 0 && report.mismatches.length === 0 ? 0 : 1;
  }
  const report = await backfill.run({ batchSize: options.batch ?? undefined });
  write(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatBackfill(report));
  return total(report.pending) === 0 && report.pendingAudit === 0 ? 0 : 1;
}

/** Punto de entrada de `node dist/main cifrar-datos-personales …`: sin `DATABASE_URL` falla; abre el contexto, corre y lo cierra. */
export async function piiBackfillCli(argv: string[], write: (text: string) => void = (text) => process.stdout.write(text)): Promise<number> {
  if (!process.env.DATABASE_URL) {
    write('Falta DATABASE_URL: el comando usa solo la base de esa variable (no lee ningún .env).\n');
    return 2;
  }
  // El comando hace el relleno por su cuenta: el automático del arranque no corre dentro de este contexto.
  process.env.PII_BACKFILL = 'off';
  const app = await NestFactory.createApplicationContext(PiiBackfillCliModule, { logger: ['error', 'warn'], abortOnError: false });
  try {
    return await runPiiBackfillCommand(app, argv, write);
  } finally {
    await app.close();
  }
}
