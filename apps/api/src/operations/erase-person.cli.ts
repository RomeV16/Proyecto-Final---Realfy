import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FileCryptoModule } from '../common/file-crypto/file-crypto.module';
import { KeyVersionsModule } from '../common/files/key-versions.module';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { PiiModule } from '../common/pii/pii.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { OBJECT_STORAGE } from '../common/storage/object-storage';
import { S3ObjectStorage } from '../common/storage/s3-object-storage';
import { TenantContextModule } from '../common/tenant/tenant-context.module';
import { ERASE_PERSON_COMMAND, ErasePersonService, type EraseOutcome, type ErasureReport, type ErasureRow } from './erase-person';

export const ERASE_PERSON_USAGE = `Uso: node dist/main ${ERASE_PERSON_COMMAND} --tenant <slug> --person <id> [--dry-run | --apply --confirm <código>] [--request <número>] [--json]

Suprime a una persona a pedido de su titular (Ley 25.326, art. 16). Usa solo DATABASE_URL y las variables del
almacenamiento del ambiente (no lee ningún archivo .env).

  --tenant <slug>      la inmobiliaria
  --person <id>        la persona; si fue unida a otra, se pide por la vigente
  --dry-run            simulación, no escribe (es lo que hace si no se indica otra cosa)
  --apply              ejecuta; exige --confirm con el código que imprimió la simulación
  --confirm <código>   código del informe: si algo cambió desde la simulación, no coincide y no se aplica nada
  --request <número>   número del pedido del titular, para el registro
  --force-retain       aplica aunque la baja normal de la ficha estaría bloqueada (contrato vigente, saldo, depósito, llaves,
                       emisor fiscal, poder): la ficha afectada queda en el modo con obligaciones y se informa lo saltado
  --json               el informe en JSON

Si una supresión anterior cayó antes de borrar los objetos del almacenamiento, volver a correr el comando los reintenta.

Código de salida: 0 bien, 1 no se aplicó (código distinto, bloqueo u objetos sin borrar), 2 error de uso o persona inexistente.`;

export interface EraseCliOptions {
  tenant: string;
  person: string;
  apply: boolean;
  confirm: string | null;
  request: string | null;
  forceRetain: boolean;
  json: boolean;
  help: boolean;
}

export function parseEraseArgs(argv: string[]): EraseCliOptions {
  const o: EraseCliOptions = { tenant: '', person: '', apply: false, confirm: null, request: null, forceRetain: false, json: false, help: false };
  let dryRun = false;
  const value = (i: number, flag: string): string => {
    const v = argv[i];
    if (!v || v.startsWith('--')) throw new Error(`${flag} necesita un valor`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tenant') o.tenant = value(++i, arg);
    else if (arg === '--person') o.person = value(++i, arg);
    else if (arg === '--confirm') o.confirm = value(++i, arg);
    else if (arg === '--request') o.request = value(++i, arg);
    else if (arg === '--apply') o.apply = true;
    else if (arg === '--force-retain') o.forceRetain = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--json') o.json = true;
    else if (arg === '--ayuda' || arg === '--help' || arg === '-h') o.help = true;
    else throw new Error(`Opción desconocida: ${arg}`);
  }
  if (o.help) return o;
  if (!o.tenant) throw new Error('Falta --tenant');
  if (!o.person) throw new Error('Falta --person');
  if (o.apply && dryRun) throw new Error('--apply y --dry-run no van juntos');
  if (o.confirm && !o.apply) throw new Error('--confirm solo va con --apply');
  return o;
}

const ACTION_TEXT: Record<ErasureRow['action'], string> = { delete: 'se borran', anonymize: 'se anonimizan', cancel: 'se cancelan' };

export function formatErasureReport(report: ErasureReport, title: string): string {
  const lines = [title, `Inmobiliaria: ${report.tenant}`, `Fichas: ${report.persons.length}`];
  for (const p of report.persons) lines.push(`  ${p.id}  ${p.mode === 'full' ? 'se borra entera' : 'con obligaciones: se conserva lo que las sostiene'}`);
  lines.push('Filas por tabla:');
  if (report.rows.length === 0) lines.push('  (ninguna)');
  for (const r of report.rows) lines.push(`  ${r.table}  ${ACTION_TEXT[r.action]}  ${r.count}`);
  if (report.unlinked.length > 0) {
    lines.push('Sin vínculo con la persona pero con su dirección (se redactan al aplicar):');
    for (const r of report.unlinked) lines.push(`  ${r.table}  ${ACTION_TEXT[r.action]}  ${r.count}`);
  }
  lines.push(`Bajas de comunicaciones que se conservan como HMAC de la dirección: ${report.optOuts}`);
  lines.push('Se conserva (sin datos personales en este informe):');
  if (report.kept.length === 0) lines.push('  (nada)');
  for (const k of report.kept) lines.push(`  ${k.table}  ${k.count}  ${k.reason}`);
  if (report.retainUntil) lines.push(`Lo conservado se guarda hasta el ${report.retainUntil} (10 años desde el último registro; el plazo definitivo lo confirma el contador).`);
  lines.push(`Objetos: ${report.objects.private} privados y ${report.objects.public} públicos`);
  if (report.forced.length > 0) {
    lines.push('Protecciones saltadas con --force-retain (la ficha queda con obligaciones):');
    for (const f of report.forced) lines.push(`  ${f}`);
  }
  if (report.blockers.length > 0) {
    lines.push('Impide aplicar:');
    for (const b of report.blockers) lines.push(`  ${b}`);
  }
  lines.push(`Hash del informe: ${report.hash}`, `Código de confirmación: ${report.code}`);
  lines.push('Las copias de seguridad conservan lo suprimido hasta que vencen: Railway 89 días, R2 12 meses, servidor 14 días.');
  return `${lines.join('\n')}\n`;
}

/** Imprime el resultado y devuelve el código de salida. */
export function formatOutcome(outcome: EraseOutcome, o: EraseCliOptions): { text: string; code: number } {
  const show = (report: ErasureReport, title: string) => (o.json ? `${JSON.stringify(report, null, 2)}\n` : formatErasureReport(report, title));
  switch (outcome.kind) {
    case 'not-found':
      return { text: 'No existe esa inmobiliaria o esa persona.\n', code: 2 };
    case 'merged':
      return { text: `La persona fue unida a otra (${outcome.into}): pedí la supresión de la persona vigente.\n`, code: 2 };
    case 'already':
      return outcome.retried.done + outcome.retried.pending.length === 0
        ? { text: `La persona ya fue suprimida el ${outcome.at.toISOString()}: no hay nada que hacer.\n`, code: 0 }
        : {
            text: `La persona ya fue suprimida el ${outcome.at.toISOString()}. Objetos pendientes de una corrida anterior: ${outcome.retried.done} borrados${
              outcome.retried.pending.length ? `; sin borrar (borrarlos a mano del almacenamiento): ${outcome.retried.pending.join(', ')}` : ''
            }.\n`,
            code: outcome.retried.pending.length ? 1 : 0,
          };
    case 'dry-run':
      return { text: show(outcome.report, 'Simulación de supresión (no se escribió nada)'), code: 0 };
    case 'confirm-missing':
      return { text: `${show(outcome.report, 'No se aplicó: falta --confirm')}Volvé a correr con --apply --confirm ${outcome.report.code}\n`, code: 2 };
    case 'confirm-mismatch':
      return { text: `${show(outcome.report, 'No se aplicó: el código no coincide con el informe actual')}Revisá el informe y usá el código nuevo.\n`, code: 1 };
    case 'blocked':
      return { text: show(outcome.report, 'No se aplicó: hay un bloqueo'), code: 1 };
    case 'applied': {
      const orphans = outcome.orphans.length ? `Objetos sin borrar (borrarlos a mano del almacenamiento): ${outcome.orphans.join(', ')}\n` : '';
      const ledger = `Registrar en el libro de supresiones fuera del proveedor: persona ${outcome.report.persons[0]?.id ?? ''}\n`;
      return { text: `${show(outcome.report, 'Supresión aplicada')}${orphans}${ledger}`, code: outcome.orphans.length ? 1 : 0 };
    }
  }
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), TenantContextModule, PrismaModule, FileCryptoModule, KeyVersionsModule, PiiModule],
  providers: [{ provide: OBJECT_STORAGE, useClass: S3ObjectStorage }, ErasePersonService],
})
class ErasePersonCliModule {}

/** El comando sobre el servicio ya creado: imprime con `write` y devuelve el código de salida. */
export async function runErasePersonCommand(service: Pick<ErasePersonService, 'run'>, argv: string[], write: (text: string) => void): Promise<number> {
  let options: EraseCliOptions;
  try {
    options = parseEraseArgs(argv);
  } catch (err) {
    write(`${(err as Error).message}\n\n${ERASE_PERSON_USAGE}\n`);
    return 2;
  }
  if (options.help) {
    write(`${ERASE_PERSON_USAGE}\n`);
    return 0;
  }
  const outcome = await service.run({
    tenantSlug: options.tenant,
    personId: options.person,
    apply: options.apply,
    confirm: options.confirm,
    request: options.request,
    forceRetain: options.forceRetain,
  });
  const { text, code } = formatOutcome(outcome, options);
  write(text);
  return code;
}

/** Punto de entrada de `node dist/main ops:erase-person …`. */
export async function erasePersonCli(argv: string[], write: (text: string) => void = (text) => process.stdout.write(text)): Promise<number> {
  if (!process.env.DATABASE_URL) {
    write('Falta DATABASE_URL: el comando usa solo la base de esa variable (no lee ningún .env).\n');
    return 2;
  }
  const app = await NestFactory.createApplicationContext(ErasePersonCliModule, { logger: ['error', 'warn'], abortOnError: false });
  try {
    // La clave maestra de datos se carga para guardar la baja de comunicaciones como HMAC; sin ella el informe lo marca como bloqueo.
    await app.get(KeyringService).verify();
    return await runErasePersonCommand(app.get(ErasePersonService), argv, write);
  } finally {
    await app.close();
  }
}
