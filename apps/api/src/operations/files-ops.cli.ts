import { createHash } from 'node:crypto';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FileCryptoModule } from '../common/file-crypto/file-crypto.module';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { FilesModule } from '../common/files/files.module';
import { KeyVersionsModule } from '../common/files/key-versions.module';
import { MediaModule } from '../common/media/media.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { PrismaService } from '../common/prisma/prisma.service';
import { ReadPolicyModule } from '../common/read-policy/read-policy.module';
import { TenantContextModule } from '../common/tenant/tenant-context.module';
import { FileRecoveryService } from './file-recovery.service';
import { FilesMigrationService, MIGRATION_KINDS, type MigrationKind, errorCode } from './files-migration.service';
import { FilesOpsModule } from './files-ops.module';
import { FilesRewrapService } from './files-rewrap.service';

export const MIGRATE_FILES_COMMAND = 'ops:migrate-files';
export const REWRAP_COMMAND = 'ops:rewrap';
export const DECRYPT_FILE_COMMAND = 'ops:decrypt-file';
export const FILES_OPS_COMMANDS: readonly string[] = [MIGRATE_FILES_COMMAND, REWRAP_COMMAND, DECRYPT_FILE_COMMAND];

export const MIGRATE_USAGE = `Uso: node dist/main ${MIGRATE_FILES_COMMAND} <modo> [opciones]

Pasa los archivos anteriores al almacén cifrado (fotos de propiedades y de reclamos, documentos de personas, Libro IVA y
boletas). Corre dentro del contenedor de la API: usa DATABASE_URL, el almacenamiento y las claves maestras del ambiente
(no lee ningún .env). Nunca imprime contenidos ni datos personales: solo cantidades, ids y códigos.

Modos (uno solo):
  --env-check        muestra la base, los buckets y la versión de clave del ambiente y no toca nada
  --dry-run          cuenta y valida lo pendiente sin escribir
  --apply            cifra y enlaza cada fila (conserva el objeto anterior); pide --base y --huella-base
  --delete-legacy    borra los objetos en claro de las filas ya migradas, solo si el archivo cifrado se verifica y
                     tiene al menos --min-age días; pide --base, --huella-base, --operator y --confirm <cantidad>;
                     con --dry-run solo verifica y no escribe nada

Opciones:
  --env-check        junto con --dry-run, --apply o --delete-legacy: muestra el ambiente y sigue solo si está listo
  --base <nombre>    el nombre de la base conectada (confirma que se corre donde se cree)
  --huella-base <h>  la huella de la base (la muestra --env-check): en Railway todas las bases se llaman igual
  --confirm <n>      con --delete-legacy: la cantidad de filas verificadas que dio el --dry-run del borrado
  --min-age <días>   con --delete-legacy: no borra el original de un archivo cifrado hace menos de estos días (7)
  --operator <quién> quién corre el borrado: queda en el registro de accesos
  --tenant <slug>    una sola inmobiliaria
  --kind <clase>     ${MIGRATION_KINDS.join(' | ')} (se puede repetir o separar con comas)
  --batch <n>        filas por pasada (por defecto 50, máximo 500)
  --json             el informe en JSON
  --ayuda            esta ayuda

Código de salida: 0 bien, 1 alguna fila con error, 2 error de uso o ambiente no listo.`;

export const REWRAP_USAGE = `Uso: node dist/main ${REWRAP_COMMAND} --from-version <n> --to-version <m> [opciones]

Vuelve a envolver las claves de datos de los archivos con la versión activa de la clave maestra (DATA_MASTER_KEY_V<m>,
la misma que DATA_MASTER_KEY_ACTIVE). No toca los objetos del bucket. Reanudable: se puede cortar y volver a correr.

  --from-version <n>  versión que hoy envuelve las claves
  --to-version <m>    versión de destino: tiene que ser la activa
  --operator <quién>  quién lo corre (queda en el registro de accesos); obligatorio salvo con --dry-run
  --dry-run           solo cuenta cuántos archivos quedan en la versión de origen
  --batch <n>         archivos por pasada (por defecto 100, máximo 1000)
  --json              el informe en JSON
  --ayuda             esta ayuda

Código de salida: 0 bien (nada queda en la versión de origen), 1 con errores o restantes, 2 error de uso.`;

export const DECRYPT_USAGE = `Uso: node dist/main ${DECRYPT_FILE_COMMAND} --file <id> --out <ruta> --confirm <id> --operator <quién>

Herramienta de recuperación: descifra un archivo del almacén a un archivo local cuando la aplicación no puede abrirlo.
Solo dentro del contenedor, con dos personas presentes. Queda una fila Operator en el registro de accesos.

  --file <id>        el archivo (su id)
  --out <ruta>       destino: ruta absoluta dentro del directorio de recuperación (FILES_RECOVERY_DIR, por defecto
                     /tmp/realfy-recuperacion, 0700); no puede existir; se crea con permiso 0600
  --confirm <id>     repetir el id del archivo, a propósito
  --operator <quién> quién lo pide (queda en el registro)
  --ayuda            esta ayuda

Código de salida: 0 bien, 1 no se pudo descifrar, 2 error de uso o falta la confirmación.`;

/** Error de uso: se imprime con la ayuda y sale con 2. */
class UsageError extends Error {}

interface Raw {
  flags: Set<string>;
  values: Map<string, string[]>;
}

function scan(argv: string[], flags: readonly string[], valued: readonly string[]): Raw {
  const raw: Raw = { flags: new Set(), values: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') raw.flags.add('--ayuda');
    else if (flags.includes(arg)) raw.flags.add(arg);
    else if (valued.includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} necesita un valor`);
      raw.values.set(arg, [...(raw.values.get(arg) ?? []), value]);
    } else throw new UsageError(`Opción desconocida: ${arg}`);
  }
  return raw;
}

const one = (raw: Raw, name: string): string | undefined => {
  const values = raw.values.get(name);
  if (values && values.length > 1) throw new UsageError(`${name} se indicó más de una vez`);
  return values?.[0];
};

function integer(raw: Raw, name: string, min: number, max: number): number | undefined {
  const value = one(raw, name);
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${name} necesita un entero entre ${min} y ${max}`);
  return n;
}

export interface MigrateArgs {
  mode: 'env-check' | 'dry-run' | 'apply' | 'delete-legacy';
  envCheck: boolean;
  dryRun: boolean;
  base: string | null;
  huellaBase: string | null;
  confirm: number | null;
  minAge: number | null;
  operator: string | null;
  tenant: string | null;
  kinds: MigrationKind[];
  batch: number | null;
  json: boolean;
  help: boolean;
}

export function parseMigrateArgs(argv: string[]): MigrateArgs {
  const raw = scan(argv, ['--env-check', '--dry-run', '--apply', '--delete-legacy', '--json', '--ayuda'], ['--base', '--huella-base', '--confirm', '--min-age', '--operator', '--tenant', '--kind', '--batch']);
  const kinds = (raw.values.get('--kind') ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
  for (const kind of kinds) if (!(MIGRATION_KINDS as readonly string[]).includes(kind)) throw new UsageError(`--kind no admite "${kind}"`);
  const has = (f: string) => raw.flags.has(f);
  const help = has('--ayuda');
  const modes = ['--apply', '--delete-legacy'].filter(has);
  if (modes.length > 1) throw new UsageError('--apply y --delete-legacy no se combinan');
  if (!help && has('--apply') && has('--dry-run')) throw new UsageError('--apply y --dry-run no se combinan');
  if (!help && !has('--env-check') && !has('--dry-run') && modes.length === 0) throw new UsageError('Falta el modo: --env-check, --dry-run, --apply o --delete-legacy');
  const mode: MigrateArgs['mode'] = has('--delete-legacy') ? 'delete-legacy' : has('--apply') ? 'apply' : has('--dry-run') ? 'dry-run' : 'env-check';
  return {
    mode,
    envCheck: has('--env-check'),
    dryRun: has('--dry-run') || (mode === 'env-check'),
    base: one(raw, '--base') ?? null,
    huellaBase: one(raw, '--huella-base') ?? null,
    confirm: integer(raw, '--confirm', 0, 100_000_000) ?? null,
    minAge: integer(raw, '--min-age', 0, 3650) ?? null,
    operator: one(raw, '--operator') ?? null,
    tenant: one(raw, '--tenant') ?? null,
    kinds: kinds as MigrationKind[],
    batch: integer(raw, '--batch', 1, 500) ?? null,
    json: has('--json'),
    help,
  };
}

export interface RewrapArgs {
  from: number;
  to: number;
  operator: string | null;
  dryRun: boolean;
  batch: number | null;
  json: boolean;
  help: boolean;
}

export function parseRewrapArgs(argv: string[]): RewrapArgs {
  const raw = scan(argv, ['--dry-run', '--json', '--ayuda'], ['--from-version', '--to-version', '--operator', '--batch']);
  const help = raw.flags.has('--ayuda');
  const from = integer(raw, '--from-version', 1, 65535);
  const to = integer(raw, '--to-version', 1, 65535);
  if (!help && (from === undefined || to === undefined)) throw new UsageError('Faltan --from-version y --to-version');
  return {
    from: from ?? 0, to: to ?? 0, operator: one(raw, '--operator') ?? null, dryRun: raw.flags.has('--dry-run'),
    batch: integer(raw, '--batch', 1, 1000) ?? null, json: raw.flags.has('--json'), help,
  };
}

export interface DecryptArgs {
  file: string;
  out: string;
  confirm: string | null;
  operator: string | null;
  help: boolean;
}

export function parseDecryptArgs(argv: string[]): DecryptArgs {
  const raw = scan(argv, ['--ayuda'], ['--file', '--out', '--confirm', '--operator']);
  const help = raw.flags.has('--ayuda');
  const file = one(raw, '--file');
  const out = one(raw, '--out');
  if (!help && (!file || !out)) throw new UsageError('Faltan --file y --out');
  return { file: file ?? '', out: out ?? '', confirm: one(raw, '--confirm') ?? null, operator: one(raw, '--operator') ?? null, help };
}

/** Lo mínimo para correr los comandos fuera del servidor HTTP: sin procesos programados ni servidor. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    TenantContextModule,
    PrismaModule,
    FileCryptoModule,
    KeyVersionsModule,
    MediaModule,
    ReadPolicyModule,
    FilesModule,
    FilesOpsModule,
  ],
})
class FilesOpsCliModule {}

interface Environment {
  base: string;
  /** Resumen de las inmobiliarias de la base: distingue dos bases que se llaman igual (en Railway, `railway`). */
  huellaBase: string;
  ambiente: string | null;
  host: string;
  bucketAnterior: string;
  bucketPrivado: string;
  bucketPublico: string;
  claveActiva: number;
  versionesDeClave: number[];
  huellaActiva: string | null;
  listo: boolean;
  motivo: string | null;
}

async function environment(app: INestApplicationContext): Promise<Environment> {
  const config = app.get(ConfigService);
  const [row] = await app.get(PrismaService).baseClient.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
  const tenants = await app.get(PrismaService).baseClient.tenant.findMany({ select: { id: true, slug: true }, orderBy: { id: 'asc' }, take: 10000 });
  const huellaBase = createHash('sha256').update(`${tenants.length}|${tenants.map((t) => `${t.id}:${t.slug ?? ''}`).join(',')}`).digest('hex').slice(0, 12);
  const keyring = app.get(KeyringService);
  const state = await keyring.verify();
  let host = 'desconocido';
  try {
    host = new URL(process.env.DATABASE_URL ?? '').hostname || host;
  } catch {
    /* sin URL legible */
  }
  const endpoint = config.get<string>('S3_ENDPOINT')?.trim();
  const ready = state === 'ready' && !!endpoint;
  return {
    base: row?.db ?? 'desconocida',
    huellaBase,
    ambiente: process.env.RAILWAY_ENVIRONMENT_NAME?.trim() || null,
    host,
    bucketAnterior: config.get<string>('S3_BUCKET', 'realfy-media'),
    bucketPrivado: config.get<string>('S3_PRIVATE_BUCKET', 'realfy-files'),
    bucketPublico: config.get<string>('S3_PUBLIC_BUCKET', 'realfy-public'),
    claveActiva: state === 'ready' ? keyring.activeVersion() : 0,
    versionesDeClave: state === 'ready' ? keyring.configuredVersions() : [],
    huellaActiva: state === 'ready' ? (keyring.fingerprint(keyring.activeVersion()) ?? null) : null,
    listo: ready,
    motivo: ready ? null : state !== 'ready' ? `la clave maestra no está lista (${state})` : 'falta S3_ENDPOINT',
  };
}

const environmentLines = (e: Environment): string[] => [
  `Base: ${e.base} en ${e.host}${e.ambiente ? ` (ambiente ${e.ambiente})` : ''}, huella ${e.huellaBase}`,
  `Buckets: anterior ${e.bucketAnterior}, privado ${e.bucketPrivado}, público ${e.bucketPublico}`,
  `Clave maestra: activa V${e.claveActiva}, versiones ${e.versionesDeClave.map((v) => `V${v}`).join(', ') || 'ninguna'}, huella ${e.huellaActiva ?? '-'}`,
  e.listo ? 'Ambiente listo.' : `Ambiente NO listo: ${e.motivo}.`,
];

function formatMigration(report: Awaited<ReturnType<FilesMigrationService['migrate']>>): string {
  const lines = [report.dryRun ? 'Migración en seco (no se escribió nada):' : 'Migración de archivos:'];
  for (const k of report.kinds) {
    lines.push(
      `  ${k.kind}: pendientes ${k.pendientes}, migradas ${k.migradas}, ya migradas ${k.yaMigradas}, sin dueño ${k.sinDueno}, con dueño eliminado ${k.conDuenoEliminado.length}, con error ${k.errores}`,
      ...k.conDuenoEliminado.slice(0, 50).map((id) => `    ${id} OWNER_DELETED (migrada)`),
      ...k.detalle.slice(0, 50).map((d) => `    ${d.id} ${d.codigo}`),
      ...(k.detalle.length > 50 ? [`    ... y ${k.detalle.length - 50} más`] : []),
    );
  }
  if (!report.dryRun) lines.push(`Propiedades con copia pública sincronizada: ${report.propiedadesSincronizadas}.`);
  return `${lines.join('\n')}\n`;
}

function formatDeleteLegacy(report: Awaited<ReturnType<FilesMigrationService['deleteLegacy']>>): string {
  const lines = [report.dryRun ? 'Borrado de objetos anteriores, en seco (no se borró nada):' : 'Borrado de objetos anteriores:'];
  for (const k of report.kinds) {
    lines.push(
      `  ${k.kind}: verificadas ${k.verificadas}, objetos ${report.dryRun ? 'a borrar' : 'borrados'} ${k.objetosBorrados}, ya borradas ${k.yaBorradas}, recientes ${k.recientes}, con error ${k.errores}`,
      ...k.detalle.slice(0, 50).map((d) => `    ${d.id} ${d.codigo}`),
    );
  }
  return `${lines.join('\n')}\n`;
}

type Write = (text: string) => void;

export async function runMigrateCommand(app: INestApplicationContext, argv: string[], write: Write): Promise<number> {
  let args: MigrateArgs;
  try {
    args = parseMigrateArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    write(`${err.message}\n\n${MIGRATE_USAGE}\n`);
    return 2;
  }
  if (args.help) {
    write(`${MIGRATE_USAGE}\n`);
    return 0;
  }
  const env = await environment(app);
  if (args.mode === 'env-check') {
    write(args.json ? `${JSON.stringify(env, null, 2)}\n` : `${environmentLines(env).join('\n')}\n`);
    return env.listo ? 0 : 2;
  }
  if (args.envCheck) write(`${environmentLines(env).join('\n')}\n\n`);
  if (!env.listo) {
    write(`Ambiente no listo: ${env.motivo}. No se hizo nada.\n`);
    return 2;
  }
  const writes = args.mode === 'apply' || (args.mode === 'delete-legacy' && !args.dryRun);
  if (writes) {
    // No se imprime lo esperado: se copia de `--env-check`, a propósito.
    if (args.base !== env.base || args.huellaBase !== env.huellaBase) {
      write('--base y --huella-base no coinciden con la base conectada (los muestra --env-check). No se hizo nada.\n');
      return 2;
    }
    if (args.mode === 'delete-legacy' && !args.operator?.trim()) {
      write('El borrado pide --operator <quién>: queda en el registro de accesos. No se hizo nada.\n');
      return 2;
    }
    if (args.mode === 'delete-legacy' && args.confirm === null) {
      write('El borrado pide --confirm <cantidad de filas verificadas del --delete-legacy --dry-run>. No se hizo nada.\n');
      return 2;
    }
  }
  const options = {
    dryRun: !writes, tenantSlug: args.tenant, kinds: args.kinds, batch: args.batch ?? undefined,
    operator: args.operator?.trim() ?? null, minAgeDays: args.minAge ?? undefined,
  };
  try {
    if (args.mode === 'delete-legacy') {
      const service = app.get(FilesMigrationService);
      if (writes) {
        // La cantidad a confirmar sale de una pasada en seco con los mismos filtros: quien borra vio lo que se borra.
        const seco = await service.deleteLegacy({ ...options, dryRun: true });
        if (seco.kinds.reduce((n, k) => n + k.verificadas, 0) !== args.confirm) {
          write('--confirm no coincide con las filas verificadas por el --delete-legacy --dry-run actual. No se hizo nada.\n');
          return 2;
        }
      }
      const report = await service.deleteLegacy(options);
      write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatDeleteLegacy(report));
      return report.kinds.some((k) => k.errores > 0) ? 1 : 0;
    }
    const report = await app.get(FilesMigrationService).migrate(options);
    write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatMigration(report));
    // Algo sin migrar (error o dueño inexistente) deja la salida en 1: no se puede dar por terminada.
    return report.kinds.some((k) => k.errores > 0 || k.sinDueno > 0) ? 1 : 0;
  } catch (err) {
    write(`${errorCode(err)}\n`);
    return 2;
  }
}

export async function runRewrapCommand(app: INestApplicationContext, argv: string[], write: Write): Promise<number> {
  let args: RewrapArgs;
  try {
    args = parseRewrapArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    write(`${err.message}\n\n${REWRAP_USAGE}\n`);
    return 2;
  }
  if (args.help) {
    write(`${REWRAP_USAGE}\n`);
    return 0;
  }
  const state = await app.get(KeyringService).verify();
  if (state !== 'ready') {
    write(`La clave maestra de datos no está lista (${state}): no se puede volver a envolver.\n`);
    return 2;
  }
  if (!args.dryRun && !args.operator?.trim()) {
    write('Pide --operator <quién>: queda en el registro de accesos. No se hizo nada.\n');
    return 2;
  }
  try {
    const report = await app.get(FilesRewrapService).rewrap({
      fromVersion: args.from, toVersion: args.to, batch: args.batch ?? undefined, dryRun: args.dryRun, operator: args.operator?.trim() ?? null,
    });
    write(
      args.json
        ? `${JSON.stringify(report, null, 2)}\n`
        : [
            `Nueva envoltura V${report.fromVersion} -> V${report.toVersion}${report.dryRun ? ' (en seco)' : ''}:`,
            `  encontrados ${report.encontrados}, reenvueltos ${report.reenvueltos}, conflictos ${report.conflictos}, con error ${report.errores}, restantes en V${report.fromVersion}: ${report.restantes}`,
            ...report.detalle.slice(0, 50).map((d) => `    ${d.id} ${d.codigo}`),
            '',
          ].join('\n'),
    );
    if (report.dryRun) return 0;
    return report.errores === 0 && report.restantes === 0 ? 0 : 1;
  } catch (err) {
    write(`${errorCode(err)}\n`);
    return 2;
  }
}

export async function runDecryptCommand(app: INestApplicationContext, argv: string[], write: Write): Promise<number> {
  let args: DecryptArgs;
  try {
    args = parseDecryptArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    write(`${err.message}\n\n${DECRYPT_USAGE}\n`);
    return 2;
  }
  if (args.help) {
    write(`${DECRYPT_USAGE}\n`);
    return 0;
  }
  const state = await app.get(KeyringService).verify();
  if (state !== 'ready') {
    write(`La clave maestra de datos no está lista (${state}): no se puede descifrar.\n`);
    return 2;
  }
  try {
    const result = await app.get(FileRecoveryService).decrypt({ fileId: args.file, out: args.out, confirm: args.confirm, operator: args.operator });
    write(`Archivo ${result.fileId} descifrado (${result.bytes} bytes, ${result.mimeType}). Quedó registrado en el registro de accesos.\n`);
    return 0;
  } catch (err) {
    const code = errorCode(err);
    write(`${code}\n`);
    return ['CONFIRMATION_REQUIRED', 'OPERATOR_REQUIRED', 'FILE_ID_INVALID', 'OUTPUT_NOT_WRITABLE', 'OUTPUT_OUTSIDE_RECOVERY_DIR'].includes(code) ? 2 : 1;
  }
}

/** Punto de entrada de `node dist/main ops:<comando> …`: sin `DATABASE_URL` falla; abre el contexto, corre y lo cierra. */
export async function filesOpsCli(command: string, argv: string[], write: Write = (text) => process.stdout.write(text)): Promise<number> {
  if (!process.env.DATABASE_URL) {
    write('Falta DATABASE_URL: el comando usa solo la base de esa variable (no lee ningún .env).\n');
    return 2;
  }
  // El relleno automático de datos personales del arranque no corre dentro de este contexto.
  process.env.PII_BACKFILL = 'off';
  const app = await NestFactory.createApplicationContext(FilesOpsCliModule, { logger: ['error', 'warn'], abortOnError: false });
  try {
    if (command === MIGRATE_FILES_COMMAND) return await runMigrateCommand(app, argv, write);
    if (command === REWRAP_COMMAND) return await runRewrapCommand(app, argv, write);
    return await runDecryptCommand(app, argv, write);
  } finally {
    await app.close();
  }
}
