import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import { KeyringService } from '../file-crypto/keyring.service';
import { type BaseTransactionClient, PrismaService } from '../prisma/prisma.service';
import { auditSealCutoff } from './audit-seal-cutoff';
import { identityKeys } from './identity-keys';
import { type IdentityColumns, type PiiField, PiiService } from './pii.service';

/** Cada cuánto vuelve a correr el relleno mientras la API está levantada (además de al arrancar). */
export const PII_BACKFILL_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_BATCH = 200;
/** La auditoría trae JSON más grande por fila: lotes más chicos. */
const AUDIT_BATCH = 100;
/** Clave del bloqueo de aviso que serializa el relleno entre procesos (dos réplicas, o la API y el comando). */
const LOCK_CLASS = 7311;
const LOCK_KEY = 1;
const HEALTH_CACHE_MS = 30_000;

/**
 * Filas pendientes: todavía guardan algún texto en claro (las columnas ya no existen para el cliente de Prisma, pero siguen
 * en la tabla hasta que se eliminen). Se cifra lo que no tenga copia cifrada y se vacía el texto; las columnas deprecadas de
 * la persona (`cbu`, `bankAlias`, `bankName`) solo se vacían, y solo si tiene una cuenta (su fuente única).
 */
const PENDING_PERSONS = Prisma.sql`(p.cuit IS NOT NULL OR p.dni IS NOT NULL OR (
  (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)
  -- incluye eliminados: una cuenta quitada también es la fuente única de los datos bancarios deprecados.
  AND EXISTS (SELECT 1 FROM "person_bank_accounts" ba WHERE ba."personId" = p.id)))`;
const PENDING_ACCOUNTS = Prisma.sql`(a.cbu IS NOT NULL OR a.alias IS NOT NULL OR a.holder IS NOT NULL)`;

export interface PiiPending {
  persons: number;
  bankAccounts: number;
}

export interface BackfillReport {
  /** Filas que este pase dejó cifradas. */
  persons: number;
  bankAccounts: number;
  /** Registros de auditoría que este pase selló (o marcó revisados, sin datos que sellar). */
  auditLogs: number;
  /** Registros de auditoría que siguen sin revisar (no frenan la salud: se sellan en segundo plano). */
  pendingAudit: number;
  /** Filas que no se pudieron cifrar (por ejemplo, un valor más largo que el tope); quedan pendientes. */
  failed: number;
  /** Cuáles no se pudieron cifrar: tabla, id y campo, nunca el valor. */
  failures: Array<{ table: 'persons' | 'person_bank_accounts' | 'audit_logs'; id: string; field: string }>;
  pending: PiiPending;
}

export interface VerifyReport {
  checked: number;
  pending: PiiPending;
  /** Filas cuyo cifrado no abre, no coincide con el texto en claro o tiene un índice distinto. Sin valores. */
  mismatches: Array<{ table: 'persons' | 'person_bank_accounts' | 'audit_logs'; id: string; field: string }>;
}

type Done = Pick<BackfillReport, 'persons' | 'bankAccounts' | 'auditLogs' | 'failed' | 'failures'>;

interface PersonRow {
  id: string;
  tenantId: string;
  createdAt: Date;
  cuit: string | null;
  dni: string | null;
  cuitEnc: Buffer | null;
  dniEnc: Buffer | null;
  personType: string;
  v: number;
}

interface AccountRow {
  id: string;
  tenantId: string;
  cbu: string | null;
  alias: string | null;
  holder: string | null;
  cbuEnc: Buffer | null;
  aliasEnc: Buffer | null;
  holderEnc: Buffer | null;
}

const asBuffer = (bytes: Uint8Array | null | undefined): Buffer | null => (bytes ? Buffer.from(bytes) : null);

/** `PII_BACKFILL=off` apaga el relleno automático; en pruebas está apagado salvo `PII_BACKFILL=on`. */
function autoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PII_BACKFILL === 'off') return false;
  if (env.PII_BACKFILL === 'on') return true;
  return env.NODE_ENV !== 'test';
}

/**
 * Relleno del cifrado de datos personales (ADR-0027): cifra el CUIT, el DNI, el CBU, el alias y el titular que ya estaban
 * guardados en claro, y repone lo que un escritor anterior al código nuevo dejó sin cifrar (el disparador de la base lo
 * vació). Corre al arrancar la API, cada 10 minutos y como comando (`cifrar-datos-personales`).
 *
 * - Idempotente: solo toca las filas pendientes; una segunda corrida no cambia nada.
 * - Por lotes y reanudable: cada lote es una transacción corta con las filas tomadas `FOR NO KEY UPDATE SKIP LOCKED` (no choca con las FK de contratos, roles o cuentas), así no
 *   frena a quien edita una ficha ni a otro relleno; cortarlo a la mitad deja lo hecho y el próximo pase sigue.
 * - Dos procesos a la vez: el bloqueo de aviso de cada lote hace esperar a uno hasta que el otro termina el suyo.
 * - Sin clave no corre: la API sigue y la salud ya lo informa.
 */
@Injectable()
export class PiiBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PiiBackfillService.name);
  private running = false;
  private cached: { at: number; value: PiiPending | null } | null = null;
  private warnedKeyMissing = false;
  private startupDone = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly keyring: KeyringService,
  ) {}

  onApplicationBootstrap(): void {
    if (!autoEnabled()) {
      this.startupDone = true;
      return;
    }
    void this.runOnce('arranque').finally(() => {
      this.startupDone = true;
    });
  }

  /** Si el relleno del arranque ya terminó (con o sin filas pendientes, con o sin error): la salud deja de esperarlo. */
  get startupFinished(): boolean {
    return this.startupDone;
  }

  @Interval('pii-backfill', PII_BACKFILL_INTERVAL_MS)
  async onInterval(): Promise<void> {
    if (!autoEnabled()) return;
    await this.runOnce('periódico');
  }

  /** Un pase automático: nunca lanza (un error del relleno no puede tumbar la API) y no se pisa con otro del mismo proceso. */
  async runOnce(origin: string): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.keyring.verify();
      if (!this.pii.ready) {
        if (!this.warnedKeyMissing) {
          this.warnedKeyMissing = true;
          this.logger.warn('El relleno de datos personales cifrados no corre: la clave maestra de datos no está lista.');
        }
        return;
      }
      this.warnedKeyMissing = false;
      const report = await this.run();
      if (report.persons || report.bankAccounts || report.auditLogs || report.failed) {
        this.logger.log(
          `Relleno de datos personales (${origin}): ${report.persons} personas y ${report.bankAccounts} cuentas cifradas, ${report.auditLogs} registros de auditoría sellados, ${report.failed} con error, ${report.pending.persons + report.pending.bankAccounts} pendientes.`,
        );
      }
    } catch (err) {
      this.logger.error(`El relleno de datos personales (${origin}) falló: ${err instanceof Error ? err.name : typeof err}`);
    } finally {
      this.running = false;
    }
  }

  /** Cuántas filas esperan el cifrado. */
  async countPending(): Promise<PiiPending> {
    const db = this.prisma.baseClient;
    const [[persons], [accounts]] = await Promise.all([
      db.$queryRaw<Array<{ n: number }>>`
        -- incluye eliminados: una persona eliminada se puede restaurar y su cifrado también cuenta.
        SELECT count(*)::int AS n FROM "persons" p WHERE ${PENDING_PERSONS}`,
      db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "person_bank_accounts" a WHERE ${PENDING_ACCOUNTS}`,
    ]);
    const value = { persons: persons.n, bankAccounts: accounts.n };
    this.cached = { at: Date.now(), value };
    return value;
  }

  /** Cuántos registros de auditoría esperan el sellado (los que todavía no se revisaron). */
  async countPendingAudit(): Promise<number> {
    const [row] = await this.prisma.baseClient.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM "audit_logs" WHERE "piiKeyVersion" IS NULL`;
    return row.n;
  }

  /** El contador de `/api/health`: se vuelve a calcular a lo sumo cada 30 segundos. `null` si no se pudo contar. */
  async pendingForHealth(): Promise<PiiPending | null> {
    if (this.cached && Date.now() - this.cached.at < HEALTH_CACHE_MS) return this.cached.value;
    try {
      return await this.countPending();
    } catch {
      // Un error tampoco vuelve a la base en cada consulta: se recuerda 30 segundos.
      this.cached = { at: Date.now(), value: null };
      return null;
    }
  }

  /** Cifra todo lo pendiente (o hasta `maxRows`, para reanudar de a poco). Exige la clave. */
  async run(options: { batchSize?: number; maxRows?: number } = {}): Promise<BackfillReport> {
    const batchSize = Math.max(1, Math.min(options.batchSize ?? DEFAULT_BATCH, 1000));
    const budget = { left: options.maxRows ?? Number.POSITIVE_INFINITY };
    if (!this.pii.ready) throw new DataKeyUnavailableError('unverified');
    const done: Done = { persons: 0, bankAccounts: 0, auditLogs: 0, failed: 0, failures: [] };
    await this.fillPersons(batchSize, budget, done);
    await this.fillAccounts(batchSize, budget, done);
    await this.fillAudit(Math.min(batchSize, AUDIT_BATCH), budget, done);
    return { ...done, pending: await this.countPending(), pendingAudit: await this.countPendingAudit() };
  }

  private async fillPersons(batchSize: number, budget: { left: number }, done: Done) {
    let cursor = '';
    while (budget.left > 0) {
      const limit = Math.min(batchSize, budget.left);
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(${LOCK_CLASS}::int, ${LOCK_KEY}::int)::text`;
          const batch = await tx.$queryRaw<PersonRow[]>`
            -- incluye eliminados: una persona eliminada se puede restaurar y su cifrado también cuenta.
            SELECT p.id, p."tenantId", p."createdAt", p.cuit, p.dni, p."cuitEnc", p."dniEnc", p."personType"::text AS "personType",
                   t."piiIndexKeyVersion"::int AS v
            FROM "persons" p JOIN "tenants" t ON t.id = p."tenantId"
            WHERE ${PENDING_PERSONS} AND p.id > ${cursor}
            ORDER BY p.id LIMIT ${limit}
            FOR NO KEY UPDATE OF p SKIP LOCKED`;
          for (const row of batch) {
            try {
              // Las columnas bancarias deprecadas se vacían si la persona tiene cuenta (su fuente única); la identidad no se toca.
              await tx.$executeRaw`
                -- incluye eliminados: se vacía la fila tal como está, eliminada o no.
                UPDATE "persons" p SET cbu = NULL, "bankAlias" = NULL, "bankName" = NULL
                WHERE p.id = ${row.id} AND (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)
                  AND EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id)`;
              if (row.cuit === null && row.dni === null) {
                done.persons++;
                continue;
              }
              // Lo que falta cifrar sale del texto en claro; lo que ya estaba cifrado se abre, porque los tres índices dependen de ambos.
              const identity = {
                cuit: row.cuit ?? (row.cuitEnc ? this.pii.open('cuit', row.tenantId, row.id, row.cuitEnc) : null),
                dni: row.dni ?? (row.dniEnc ? this.pii.open('dni', row.tenantId, row.id, row.dniEnc) : null),
                personType: row.personType,
              };
              const c = await this.pii.identityData(tx, row.tenantId, row.id, identity, { indexVersion: row.v });
              // Un documento que ya tiene otra ficha dentro de los únicos: se marca la más nueva de las dos.
              const marks = await this.resolveCollisions(tx, row, c);
              // `updatedAt` no se toca: cifrar no es una edición de la ficha.
              await this.writeIdentity(tx, row.id, c, marks);
              done.persons++;
            } catch (err) {
              done.failed++;
              done.failures.push({ table: 'persons', id: row.id, field: this.failingField(row, ['cuit', 'dni']) });
              this.logger.warn(`No se pudo cifrar la persona ${row.id}: ${err instanceof Error ? err.name : typeof err}`);
            }
          }
          return batch;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) return;
      cursor = rows[rows.length - 1].id;
      budget.left -= rows.length;
    }
  }

  /**
   * Antes de indexar una ficha, mira si otra ya indexada y sin marcar tiene su CUIT o su DNI (`cuitBidx`, `dniBidx`): en cada
   * choque queda marcada la más nueva de las dos, como en la migración que creó los únicos. Un mismo DNI con CUIT distintos
   * es un par de libreta de enrolamiento y cívica (`dniShared`); cualquier otro choque es `identityConflict`. Devuelve las
   * marcas de esta ficha; las de la otra se escriben acá.
   */
  private async resolveCollisions(tx: BaseTransactionClient, row: PersonRow, c: IdentityColumns): Promise<{ identityConflict: boolean; dniShared: boolean }> {
    const marks = { identityConflict: false, dniShared: false };
    const older = (other: { id: string; createdAt: Date }) =>
      other.createdAt < row.createdAt || (other.createdAt.getTime() === row.createdAt.getTime() && other.id < row.id);
    const markOther = (id: string, column: 'identityConflict' | 'dniShared') =>
      column === 'identityConflict'
        ? tx.$executeRaw`-- incluye eliminados: se marca la ficha tal como está, eliminada o no.
            UPDATE "persons" SET "identityConflict" = true WHERE id = ${id}`
        : tx.$executeRaw`-- incluye eliminados: se marca la ficha tal como está, eliminada o no.
            UPDATE "persons" SET "dniShared" = true WHERE id = ${id}`;
    if (c.cuitBidx) {
      const others = await tx.$queryRaw<Array<{ id: string; createdAt: Date }>>`
        SELECT id, "createdAt" FROM "persons"
        WHERE "tenantId" = ${row.tenantId} AND "cuitBidx" = ${c.cuitBidx} AND id <> ${row.id} AND NOT "identityConflict"`;
      for (const other of others) {
        if (older(other)) marks.identityConflict = true;
        else await markOther(other.id, 'identityConflict');
      }
    }
    if (c.dniBidx && !marks.identityConflict) {
      const others = await tx.$queryRaw<Array<{ id: string; createdAt: Date; cuitBidx: string | null }>>`
        SELECT id, "createdAt", "cuitBidx" FROM "persons"
        WHERE "tenantId" = ${row.tenantId} AND "dniBidx" = ${c.dniBidx} AND id <> ${row.id} AND NOT "identityConflict" AND NOT "dniShared"`;
      for (const other of others) {
        const column = c.cuitBidx && other.cuitBidx && c.cuitBidx !== other.cuitBidx ? 'dniShared' : 'identityConflict';
        if (older(other)) marks[column] = true;
        else await markOther(other.id, column);
      }
    }
    return marks;
  }

  /** Escribe el cifrado, los índices y las marcas de una ficha; si otro escritor llegó antes a un único, la marca como conflicto. */
  private async writeIdentity(tx: BaseTransactionClient, id: string, c: IdentityColumns, marks: { identityConflict: boolean; dniShared: boolean }) {
    const write = (conflict: boolean) => tx.$executeRaw`
      -- incluye eliminados: se cifra la fila tal como está, eliminada o no.
      UPDATE "persons" SET cuit = NULL, dni = NULL,
        "cuitEnc" = ${asBuffer(c.cuitEnc)}, "dniEnc" = ${asBuffer(c.dniEnc)}, "cuitBidx" = ${c.cuitBidx},
        "dniBidx" = ${c.dniBidx}, "cuilDniBidx" = ${c.cuilDniBidx},
        "identityConflict" = ("identityConflict" OR ${conflict}), "dniShared" = ("dniShared" OR ${marks.dniShared})
      WHERE id = ${id}`;
    await tx.$executeRaw`SAVEPOINT pii_identity`;
    try {
      await write(marks.identityConflict);
      await tx.$executeRaw`RELEASE SAVEPOINT pii_identity`;
    } catch (err) {
      // Un alta o una edición que llegó entre la consulta y la escritura ocupó el único: esta ficha es la que se marca.
      if (!/23505|unique/i.test(`${(err as { code?: string }).code ?? ''} ${(err as { message?: string }).message ?? ''}`)) throw err;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT pii_identity`;
      await write(true);
      await tx.$executeRaw`RELEASE SAVEPOINT pii_identity`;
    }
  }

  private async fillAccounts(batchSize: number, budget: { left: number }, done: Done) {
    let cursor = '';
    while (budget.left > 0) {
      const limit = Math.min(batchSize, budget.left);
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(${LOCK_CLASS}::int, ${LOCK_KEY}::int)::text`;
          const batch = await tx.$queryRaw<AccountRow[]>`
            -- incluye eliminados: una cuenta quitada conserva el CBU y debe quedar cifrada igual.
            SELECT a.id, a."tenantId", a.cbu, a.alias, a.holder, a."cbuEnc", a."aliasEnc", a."holderEnc"
            FROM "person_bank_accounts" a
            WHERE ${PENDING_ACCOUNTS} AND a.id > ${cursor}
            ORDER BY a.id LIMIT ${limit}
            FOR NO KEY UPDATE OF a SKIP LOCKED`;
          for (const row of batch) {
            try {
              // Solo se sella el campo que todavía está en claro; el que ya tiene cifrado queda como está.
              const c = await this.pii.bankAccountData(row.tenantId, row.id, {
                ...(row.cbu !== null ? { cbu: row.cbu } : {}),
                ...(row.alias !== null ? { alias: row.alias } : {}),
                ...(row.holder !== null ? { holder: row.holder } : {}),
              });
              await tx.$executeRaw`
                -- incluye eliminados: ver la lectura de arriba; se escribe por id.
                UPDATE "person_bank_accounts" SET cbu = NULL, alias = NULL, holder = NULL,
                  "cbuEnc" = COALESCE(${asBuffer(c.cbuEnc)}, "cbuEnc"), "aliasEnc" = COALESCE(${asBuffer(c.aliasEnc)}, "aliasEnc"),
                  "holderEnc" = COALESCE(${asBuffer(c.holderEnc)}, "holderEnc")
                WHERE id = ${row.id}`;
              done.bankAccounts++;
            } catch (err) {
              done.failed++;
              done.failures.push({ table: 'person_bank_accounts', id: row.id, field: this.failingField(row, ['cbu', 'alias', 'holder']) });
              this.logger.warn(`No se pudo cifrar la cuenta ${row.id}: ${err instanceof Error ? err.name : typeof err}`);
            }
          }
          return batch;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) return;
      cursor = rows[rows.length - 1].id;
      budget.left -= rows.length;
    }
  }

  /**
   * Sella los datos personales de la auditoría anterior al cifrado (`piiKeyVersion IS NULL`) y la marca revisada: con la
   * versión de la clave si había algo que sellar, con 0 si no. Va por lotes, con las filas tomadas `SKIP LOCKED`.
   */
  private async fillAudit(batchSize: number, budget: { left: number }, done: Done) {
    // Solo se sella lo que ya existía cuando se aplicó el retiro: una fila `NULL` posterior al corte no es una fila vieja
    // sin revisar, es lo que dejaría quien bajó un sellado a texto (ver `audit-seal-cutoff.ts`). No se sella con la clave
    // real (eso la legitimaría): se informa y la pantalla de auditoría la trata como una fila sellada manipulada.
    const cutoff = await auditSealCutoff(this.prisma.baseClient);
    let cursor = '';
    while (budget.left > 0) {
      const limit = Math.min(batchSize, budget.left);
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(${LOCK_CLASS}::int, ${LOCK_KEY}::int)::text`;
          const batch = await tx.$queryRaw<Array<{ id: string; tenantId: string; entity: string; changes: unknown }>>`
            SELECT id, "tenantId", entity, changes FROM "audit_logs"
            WHERE "piiKeyVersion" IS NULL AND id > ${cursor}
              AND (${cutoff}::timestamp IS NULL OR "createdAt" <= ${cutoff}::timestamp)
            ORDER BY id LIMIT ${limit}
            FOR NO KEY UPDATE SKIP LOCKED`;
          for (const row of batch) {
            try {
              if (row.changes === null) {
                await tx.$executeRaw`UPDATE "audit_logs" SET "piiKeyVersion" = 0 WHERE id = ${row.id}`;
              } else {
                const sealed = await this.pii.sealAuditChanges(row.tenantId, row.id, row.entity, row.changes);
                await tx.$executeRaw`
                  UPDATE "audit_logs" SET changes = ${JSON.stringify(sealed.changes)}::jsonb, "piiKeyVersion" = ${sealed.piiKeyVersion}
                  WHERE id = ${row.id}`;
              }
              done.auditLogs++;
            } catch (err) {
              done.failed++;
              done.failures.push({ table: 'audit_logs', id: row.id, field: 'changes' });
              this.logger.warn(`No se pudo sellar el registro de auditoría ${row.id}: ${err instanceof Error ? err.name : typeof err}`);
            }
          }
          return batch;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) {
        await this.reportTamperedAudit(cutoff, done);
        return;
      }
      cursor = rows[rows.length - 1].id;
      budget.left -= rows.length;
    }
  }

  /** Las filas de auditoría sin revisar creadas después del corte: se informan por id, sin sellarlas y sin sus valores. */
  private async reportTamperedAudit(cutoff: Date | null, done: Done) {
    if (!cutoff) return;
    const rows = await this.prisma.baseClient.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "audit_logs" WHERE "piiKeyVersion" IS NULL AND "createdAt" > ${cutoff}::timestamp ORDER BY id LIMIT 100`;
    for (const row of rows) {
      done.failed++;
      done.failures.push({ table: 'audit_logs', id: row.id, field: 'changes' });
      this.logger.warn(`El registro de auditoría ${row.id} quedó sin sellar después del retiro del texto en claro: no se sella, se trata como manipulado.`);
    }
  }

  /**
   * Comprueba, sin escribir, que no queda nada pendiente y que todo lo cifrado abre con los datos de su fila, da el texto
   * en claro y tiene los índices que le corresponden. Nunca devuelve un valor: solo la tabla, el id y el campo.
   */
  async verify(batchSize = DEFAULT_BATCH): Promise<VerifyReport> {
    const db = this.prisma.baseClient;
    const report: VerifyReport = { checked: 0, pending: await this.countPending(), mismatches: [] };
    let cursor = '';
    for (;;) {
      const rows = await db.$queryRaw<
        Array<PersonRow & { cuitEnc: Buffer | null; dniEnc: Buffer | null; cuitBidx: string | null; dniBidx: string | null; cuilDniBidx: string | null }>
      >`
        -- incluye eliminados: se verifica toda fila que tenga cifrado, eliminada o no.
        SELECT p.id, p."tenantId", p.cuit, p.dni, p."personType"::text AS "personType", t."piiIndexKeyVersion"::int AS v,
               p."cuitEnc", p."dniEnc", p."cuitBidx", p."dniBidx", p."cuilDniBidx"
        FROM "persons" p JOIN "tenants" t ON t.id = p."tenantId"
        WHERE (p."cuitEnc" IS NOT NULL OR p."dniEnc" IS NOT NULL OR p."cuitBidx" IS NOT NULL OR p."dniBidx" IS NOT NULL OR p."cuilDniBidx" IS NOT NULL)
          AND p.id > ${cursor}
        ORDER BY p.id LIMIT ${batchSize}`;
      if (rows.length === 0) break;
      for (const row of rows) {
        report.checked++;
        const bad = (field: string) => report.mismatches.push({ table: 'persons', id: row.id, field });
        // El texto en claro ya no se guarda: el valor es lo que abre el cifrado (y, si quedó algún resto en claro, tiene que coincidir).
        const values: { cuit: string | null; dni: string | null } = { cuit: null, dni: null };
        for (const field of ['cuit', 'dni'] as const) {
          const sealed = row[`${field}Enc`];
          if (!sealed) continue;
          const opened = this.opens(field, row.tenantId, row.id, sealed);
          if (opened === undefined || (row[field] !== null && row[field] !== opened)) bad(field);
          values[field] = opened ?? null;
        }
        const keys = identityKeys({ ...values, personType: row.personType });
        const expected = {
          cuitBidx: keys.cuit ? this.pii.index(row.tenantId, row.v, 'cuit', keys.cuit) : null,
          dniBidx: keys.dni ? this.pii.index(row.tenantId, row.v, 'dni', keys.dni) : null,
          cuilDniBidx: keys.cuilDni ? this.pii.index(row.tenantId, row.v, 'dni', keys.cuilDni) : null,
        };
        for (const index of ['cuitBidx', 'dniBidx', 'cuilDniBidx'] as const) if (row[index] !== expected[index]) bad(index);
      }
      cursor = rows[rows.length - 1].id;
    }
    cursor = '';
    for (;;) {
      const rows = await db.$queryRaw<Array<AccountRow & { cbuEnc: Buffer | null; aliasEnc: Buffer | null; holderEnc: Buffer | null }>>`
        SELECT a.id, a."tenantId", a.cbu, a.alias, a.holder, a."cbuEnc", a."aliasEnc", a."holderEnc"
        FROM "person_bank_accounts" a
        WHERE (a."cbuEnc" IS NOT NULL OR a."aliasEnc" IS NOT NULL OR a."holderEnc" IS NOT NULL) AND a.id > ${cursor}
        ORDER BY a.id LIMIT ${batchSize}`;
      if (rows.length === 0) break;
      for (const row of rows) {
        report.checked++;
        for (const field of ['cbu', 'alias', 'holder'] as const) {
          const sealed = row[`${field}Enc`];
          if (!sealed) continue;
          const opened = this.opens(field, row.tenantId, row.id, sealed);
          if (opened === undefined || (row[field] !== null && row[field] !== opened)) {
            report.mismatches.push({ table: 'person_bank_accounts', id: row.id, field });
          }
        }
      }
      cursor = rows[rows.length - 1].id;
    }
    cursor = '';
    for (;;) {
      const rows = await db.$queryRaw<Array<{ id: string; tenantId: string; changes: unknown }>>`
        SELECT id, "tenantId", changes FROM "audit_logs" WHERE "piiKeyVersion" > 0 AND id > ${cursor} ORDER BY id LIMIT ${batchSize}`;
      if (rows.length === 0) break;
      for (const row of rows) {
        report.checked++;
        let unreadable = false;
        try {
          this.pii.openAuditChanges(row.tenantId, row.id, row.changes, () => (unreadable = true));
        } catch {
          unreadable = true;
        }
        if (unreadable) report.mismatches.push({ table: 'audit_logs', id: row.id, field: 'changes' });
      }
      cursor = rows[rows.length - 1].id;
    }
    return report;
  }

  /** El primer campo de la fila que no se puede sellar (por ejemplo, el que supera el tope); `fila` si ninguno falla por separado. */
  private failingField(row: { id: string; tenantId: string } & Partial<Record<PiiField, string | null>>, fields: readonly PiiField[]): string {
    for (const field of fields) {
      const value = row[field];
      if (typeof value === 'string' && !this.pii.canSealValue(field, row.tenantId, row.id, value)) return field;
    }
    return 'fila';
  }

  /** El valor descifrado, o `undefined` si no abre (queda como discrepancia, sin el motivo). */
  private opens(field: 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder', tenantId: string, id: string, sealed: Buffer): string | undefined {
    try {
      return this.pii.open(field, tenantId, id, sealed);
    } catch {
      return undefined;
    }
  }
}
