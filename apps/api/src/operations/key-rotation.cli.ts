import { Module, type INestApplicationContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FileCryptoModule } from '../common/file-crypto/file-crypto.module';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { FilesModule } from '../common/files/files.module';
import { KeyVersionsModule } from '../common/files/key-versions.module';
import { MediaModule } from '../common/media/media.module';
import { PiiModule } from '../common/pii/pii.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { ReadPolicyModule } from '../common/read-policy/read-policy.module';
import { TenantContextModule } from '../common/tenant/tenant-context.module';
import { rotationErrorCode } from './key-rotation.errors';
import { FilesOpsModule } from './files-ops.module';
import { UsageError, environment, environmentLines, integer, one, scan } from './files-ops.cli';
import { KeyRotationService, type RotationPending, type RotationReport } from './key-rotation.service';

export const ROTATE_KEY_COMMAND = 'rotar-clave-de-datos';

export const ROTATE_KEY_USAGE = `Uso: node dist/main ${ROTATE_KEY_COMMAND} --a <N> [opciones]

Rota la clave maestra de datos a la versión N (la misma que DATA_MASTER_KEY_ACTIVE, ya desplegada): vuelve a sellar los campos
de personas y cuentas y los valores sellados de la auditoría, recalcula los índices ciegos y las bajas de comunicaciones de
cada inmobiliaria con la clave nueva y vuelve a envolver las claves de los archivos. Reanudable: se puede cortar y volver a
correr. Corre dentro del contenedor de la API (usa DATABASE_URL, el almacenamiento y las claves del ambiente; no lee ningún
.env). Nunca imprime datos personales: solo cantidades, tablas e ids.

Por defecto solo informa lo que quedaría por rotar. Para escribir hacen falta --aplicar, --base, --huella-base, --huella-clave y --operator.

  --a <N>             versión de destino: tiene que ser la activa
  --aplicar           rota de verdad (sin esto, informe en seco)
  --base <nombre>     el nombre de la base conectada (confirma que se corre donde se cree)
  --huella-base <h>   la huella de la base (la muestra --env-check)
  --huella-clave <h>  la huella de la clave nueva, copiada de la CUSTODIA (no de --env-check); también la toma de DATA_KEY_CUSTODY_FINGERPRINT
  --operator <quién>  quién lo corre: queda en el registro de accesos de los archivos
  --env-check         muestra la base, los buckets y las versiones de clave y no toca nada
  --verificar         no escribe: lo que falta rotar, que todo lo cifrado abre y que los índices coinciden (correrlo dos veces)
  --lote <n>          filas por transacción (por defecto 200, máximo 1000)
  --json              el informe en JSON
  --ayuda             esta ayuda

Código de salida: 0 bien (nada queda en otra versión), 1 quedan pendientes o errores, 2 error de uso o ambiente no listo.
Cuando la versión vieja ya no aparece en "versiones en uso" se retira su variable DATA_MASTER_KEY_V<n>.`;

export interface RotateKeyArgs {
  to: number;
  apply: boolean;
  verify: boolean;
  envCheck: boolean;
  base: string | null;
  huellaBase: string | null;
  huellaClave: string | null;
  operator: string | null;
  batch: number | null;
  json: boolean;
  help: boolean;
}

export function parseRotateKeyArgs(argv: string[]): RotateKeyArgs {
  const raw = scan(argv, ['--aplicar', '--verificar', '--env-check', '--json', '--ayuda'], ['--a', '--base', '--huella-base', '--huella-clave', '--operator', '--lote']);
  const has = (flag: string) => raw.flags.has(flag);
  const help = has('--ayuda');
  const to = integer(raw, '--a', 1, 65535);
  if (!help && !has('--env-check') && to === undefined) throw new UsageError('Falta --a <versión de destino>');
  if (has('--aplicar') && has('--verificar')) throw new UsageError('--aplicar y --verificar no se combinan');
  return {
    to: to ?? 0, apply: has('--aplicar'), verify: has('--verificar'), envCheck: has('--env-check'),
    base: one(raw, '--base') ?? null, huellaBase: one(raw, '--huella-base') ?? null, huellaClave: one(raw, '--huella-clave') ?? null, operator: one(raw, '--operator') ?? null,
    batch: integer(raw, '--lote', 1, 1000) ?? null, json: has('--json'), help,
  };
}

/** Lo mínimo para correr el comando fuera del servidor HTTP: sin procesos programados ni servidor. */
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
    PiiModule,
  ],
})
class KeyRotationCliModule {}

const pendingLine = (p: RotationPending) =>
  `personas ${p.personas}, cuentas ${p.cuentas}, auditoría ${p.auditoria}, inmobiliarias ${p.inmobiliarias}, bajas ${p.bajas}, archivos ${p.archivos}`;

/** Cuántas discrepancias son de un índice ciego (`cuitBidx`, `dniBidx`, `cuilDniBidx`): lo que deja un escritor con la versión vieja. */
export const staleIndexes = (mismatches: Array<{ field: string }>): number => mismatches.filter((m) => m.field.endsWith('Bidx')).length;

export const pendingTotal = (p: RotationPending) => p.personas + p.cuentas + p.auditoria + p.inmobiliarias + p.bajas + p.archivos;

export function formatRotation(report: RotationReport): string {
  return [
    `Rotación a la versión ${report.toVersion}${report.dryRun ? ' (en seco, no se escribió nada)' : ''}. Testigo de la versión ${report.toVersion}: ${report.testigo ? 'sellado' : 'FALTA'}.`,
    `  encontrado: ${pendingLine(report.encontrado)}`,
    `  rotado:     ${pendingLine(report.rotado)}`,
    `  restante:   ${pendingLine(report.restante)}`,
    ...(report.bajasSinDireccion > 0
      ? [`  bajas de comunicaciones sin dirección conocida (conservan su versión, se siguen respetando): ${report.bajasSinDireccion}`]
      : []),
    ...(report.bajasMalformadas > 0
      ? [`  filas de bajas con formato inválido (se ignoran, no cuentan como versión en uso; revisarlas): ${report.bajasMalformadas}`]
      : []),
    ...(report.indicesCorregidos > 0 ? [`  fichas con el índice de otra versión que se corrigieron: ${report.indicesCorregidos}`] : []),
    `  con error: ${report.errores.length}`,
    ...report.errores.slice(0, 50).map((e) => `    ${e.tabla} ${e.id} ${e.campo}`),
    ...(report.errores.length > 50 ? [`    ... y ${report.errores.length - 50} más`] : []),
    `  versiones en uso: ${report.versionesEnUso.map((v) => `V${v}`).join(', ') || 'ninguna'}`,
    '',
  ].join('\n');
}

/** El comando sobre un contexto ya creado: imprime con `write` y devuelve el código de salida. */
export async function runRotateKeyCommand(app: INestApplicationContext, argv: string[], write: (text: string) => void): Promise<number> {
  let args: RotateKeyArgs;
  try {
    args = parseRotateKeyArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    write(`${err.message}\n\n${ROTATE_KEY_USAGE}\n`);
    return 2;
  }
  if (args.help) {
    write(`${ROTATE_KEY_USAGE}\n`);
    return 0;
  }
  const env = await environment(app);
  if (args.envCheck || !env.listo) {
    write(args.json ? `${JSON.stringify(env, null, 2)}\n` : `${environmentLines(env).join('\n')}\n`);
    if (!env.listo) {
      write('Ambiente no listo. No se hizo nada.\n');
      return 2;
    }
    if (args.envCheck && args.to === 0) return 0;
  }
  if (args.apply) {
    // No se imprime lo esperado: se copia de `--env-check`, a propósito.
    if (args.base !== env.base || args.huellaBase !== env.huellaBase) {
      write('--base y --huella-base no coinciden con la base conectada (los muestra --env-check). No se hizo nada.\n');
      return 2;
    }
    // Después de aplicar, la clave nueva es la única copia de todo lo cifrado: si la que cargó el ambiente no es la de la custodia
    // (un error al pegarla, una clave generada dos veces), retirar la vieja deja la base ilegible sin que la salud lo note.
    const custody = (args.huellaClave ?? process.env.DATA_KEY_CUSTODY_FINGERPRINT ?? '').trim().toLowerCase();
    if (!custody) {
      write('Pide --huella-clave <huella de la custodia> (o DATA_KEY_CUSTODY_FINGERPRINT): se copia de los dos gestores de la custodia. No se hizo nada.\n');
      return 2;
    }
    if (custody !== (env.huellaActiva ?? '').toLowerCase()) {
      write('La huella de la clave nueva cargada en el ambiente no coincide con la de la custodia. No se hizo nada.\n');
      return 2;
    }
    if (!args.operator?.trim()) {
      write('Pide --operator <quién>: queda en el registro de accesos. No se hizo nada.\n');
      return 2;
    }
  }
  if ((await app.get(KeyringService).verify()) !== 'ready') {
    write('La clave maestra de datos no está lista: no se puede rotar.\n');
    return 2;
  }
  const service = app.get(KeyRotationService);
  try {
    if (args.verify) {
      const { restante, verificacion } = await service.verify(args.to);
      const clean = pendingTotal(restante) === 0 && verificacion.mismatches.length === 0;
      write(
        args.json
          ? `${JSON.stringify({ restante, verificacion }, null, 2)}\n`
          : [
              `Verificación de la versión ${args.to}: filas revisadas ${verificacion.checked}.`,
              `  falta rotar: ${pendingLine(restante)}`,
              `  discrepancias: ${verificacion.mismatches.length}`,
              ...verificacion.mismatches.slice(0, 50).map((m) => `    ${m.table} ${m.id} ${m.field}`),
              ...(staleIndexes(verificacion.mismatches) > 0
                ? [
                    `  fichas con el índice ciego de otra versión: ${staleIndexes(verificacion.mismatches)} (las escribió quien leyó la versión vieja mientras se rotaba).`,
                    `  Se corrigen volviendo a correr: rotar-clave-de-datos --a ${args.to} --aplicar --base <base> --huella-base <h> --huella-clave <h> --operator <quién>`,
                  ]
                : []),
              '',
            ].join('\n'),
      );
      return clean ? 0 : 1;
    }
    const report = await service.rotate({ toVersion: args.to, batch: args.batch ?? undefined, dryRun: !args.apply, operator: args.operator?.trim() ?? null });
    write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatRotation(report));
    if (report.dryRun) return 0;
    // Las bajas sin dirección no cuentan: no se pueden volver a calcular y se siguen respetando.
    const left = { ...report.restante, bajas: Math.max(0, report.restante.bajas - report.bajasSinDireccion) };
    return report.errores.length === 0 && pendingTotal(left) === 0 ? 0 : 1;
  } catch (err) {
    write(`${rotationErrorCode(err)}\n`);
    return 2;
  }
}

/** Punto de entrada de `node dist/main rotar-clave-de-datos …`: sin `DATABASE_URL` falla; abre el contexto, corre y lo cierra. */
export async function rotateKeyCli(argv: string[], write: (text: string) => void = (text) => process.stdout.write(text)): Promise<number> {
  if (!process.env.DATABASE_URL) {
    write('Falta DATABASE_URL: el comando usa solo la base de esa variable (no lee ningún .env).\n');
    return 2;
  }
  // El relleno automático de datos personales del arranque no corre dentro de este contexto.
  process.env.PII_BACKFILL = 'off';
  const app = await NestFactory.createApplicationContext(KeyRotationCliModule, { logger: ['error', 'warn'], abortOnError: false });
  try {
    return await runRotateKeyCommand(app, argv, write);
  } finally {
    await app.close();
  }
}
