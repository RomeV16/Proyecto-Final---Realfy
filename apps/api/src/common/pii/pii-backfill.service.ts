import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import { KeyringService } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';
import { identityKeys } from './identity-keys';
import { type IdentityColumns, type PiiField, PiiService } from './pii.service';

/** Cada cuánto vuelve a correr el relleno mientras la API está levantada (además de al arrancar). */
export const PII_BACKFILL_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_BATCH = 200;
/** Clave del bloqueo de aviso que serializa el relleno entre procesos (dos réplicas, o la API y el comando). */
const LOCK_CLASS = 7311;
const LOCK_KEY = 1;
const HEALTH_CACHE_MS = 30_000;

/** Filas pendientes: el texto en claro está y su cifrado no (nunca se cifró, o un escritor anterior lo vació). */
const PENDING_PERSONS = Prisma.sql`((p.cuit IS NOT NULL AND p."cuitEnc" IS NULL) OR (p.dni IS NOT NULL AND p."dniEnc" IS NULL))`;
const PENDING_ACCOUNTS = Prisma.sql`((a.cbu IS NOT NULL AND a."cbuEnc" IS NULL) OR (a.alias IS NOT NULL AND a."aliasEnc" IS NULL) OR (a.holder IS NOT NULL AND a."holderEnc" IS NULL))`;

export interface PiiPending {
  persons: number;
  bankAccounts: number;
}

export interface BackfillReport {
  /** Filas que este pase dejó cifradas. */
  persons: number;
  bankAccounts: number;
  /** Filas que no se pudieron cifrar (por ejemplo, un valor más largo que el tope); quedan pendientes. */
  failed: number;
  /** Cuáles no se pudieron cifrar: tabla, id y campo, nunca el valor. */
  failures: Array<{ table: 'persons' | 'person_bank_accounts'; id: string; field: string }>;
  pending: PiiPending;
}

export interface VerifyReport {
  checked: number;
  pending: PiiPending;
  /** Filas cuyo cifrado no abre, no coincide con el texto en claro o tiene un índice distinto. Sin valores. */
  mismatches: Array<{ table: 'persons' | 'person_bank_accounts'; id: string; field: string }>;
}

type Done = Pick<BackfillReport, 'persons' | 'bankAccounts' | 'failed' | 'failures'>;

interface PersonRow {
  id: string;
  tenantId: string;
  createdAt: Date;
  cuit: string | null;
  dni: string | null;
  personType: string;
  v: number;
}

interface AccountRow {
  id: string;
  tenantId: string;
  cbu: string | null;
  alias: string | null;
  holder: string | null;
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
      if (report.persons || report.bankAccounts || report.failed) {
        this.logger.log(
          `Relleno de datos personales (${origin}): ${report.persons} personas y ${report.bankAccounts} cuentas cifradas, ${report.failed} con error, ${report.pending.persons + report.pending.bankAccounts} pendientes.`,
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
    const done: Done = { persons: 0, bankAccounts: 0, failed: 0, failures: [] };
    await this.fillPersons(batchSize, budget, done);
    await this.fillAccounts(batchSize, budget, done);
    return { ...done, pending: await this.countPending() };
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
            SELECT p.id, p."tenantId", p."createdAt", p.cuit, p.dni, p."personType"::text AS "personType", t."piiIndexKeyVersion"::int AS v
            FROM "persons" p JOIN "tenants" t ON t.id = p."tenantId"
            WHERE ${PENDING_PERSONS} AND p.id > ${cursor}
            ORDER BY p.id LIMIT ${limit}
            FOR NO KEY UPDATE OF p SKIP LOCKED`;
          for (const row of batch) {
            try {
              const c = await this.pii.identityData(tx, row.tenantId, row.id, row, { indexVersion: row.v });
              // Un documento que ya tiene otra ficha dentro de los únicos: se marca la más nueva de las dos.
              const marks = await this.resolveCollisions(tx, row, c);
              // `updatedAt` no se toca: cifrar no es una edición de la ficha. Las columnas en claro tampoco, así el disparador no actúa.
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
  private async resolveCollisions(tx: Prisma.TransactionClient, row: PersonRow, c: IdentityColumns): Promise<{ identityConflict: boolean; dniShared: boolean }> {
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
  private async writeIdentity(tx: Prisma.TransactionClient, id: string, c: IdentityColumns, marks: { identityConflict: boolean; dniShared: boolean }) {
    const write = (conflict: boolean) => tx.$executeRaw`
      -- incluye eliminados: se cifra la fila tal como está, eliminada o no.
      UPDATE "persons" SET "cuitEnc" = ${asBuffer(c.cuitEnc)}, "dniEnc" = ${asBuffer(c.dniEnc)}, "cuitBidx" = ${c.cuitBidx},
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
            SELECT a.id, a."tenantId", a.cbu, a.alias, a.holder
            FROM "person_bank_accounts" a
            WHERE ${PENDING_ACCOUNTS} AND a.id > ${cursor}
            ORDER BY a.id LIMIT ${limit}
            FOR NO KEY UPDATE OF a SKIP LOCKED`;
          for (const row of batch) {
            try {
              const c = await this.pii.bankAccountData(row.tenantId, row.id, { cbu: row.cbu, alias: row.alias, holder: row.holder });
              await tx.$executeRaw`
                -- incluye eliminados: ver la lectura de arriba; se escribe por id.
                UPDATE "person_bank_accounts" SET "cbuEnc" = ${asBuffer(c.cbuEnc)}, "aliasEnc" = ${asBuffer(c.aliasEnc)}, "holderEnc" = ${asBuffer(c.holderEnc)}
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
        for (const field of ['cuit', 'dni'] as const) {
          const sealed = row[`${field}Enc`];
          if (!sealed) continue;
          if (this.opens(field, row.tenantId, row.id, sealed) !== row[field]) bad(field);
        }
        const keys = identityKeys(row);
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
          if (sealed && this.opens(field, row.tenantId, row.id, sealed) !== row[field]) {
            report.mismatches.push({ table: 'person_bank_accounts', id: row.id, field });
          }
        }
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
