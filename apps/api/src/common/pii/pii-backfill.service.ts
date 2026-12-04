import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import { KeyringService } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';
import { auditSealCutoff } from './audit-seal-cutoff';
import { identityKeys } from './identity-keys';
import { PiiService } from './pii.service';

/** Cada cuánto vuelve a correr el relleno mientras la API está levantada (además de al arrancar). */
export const PII_BACKFILL_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_BATCH = 200;
/** La auditoría trae JSON más grande por fila: lotes más chicos. */
const AUDIT_BATCH = 100;
/** Clave del bloqueo de aviso que serializa el relleno entre procesos (dos réplicas, o la API y el comando). */
const LOCK_CLASS = 7311;
const LOCK_KEY = 1;
const HEALTH_CACHE_MS = 30_000;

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
  cuitEnc: Buffer | null;
  dniEnc: Buffer | null;
  personType: string;
  v: number;
}

interface AccountRow {
  id: string;
  tenantId: string;
  cbuEnc: Buffer | null;
  aliasEnc: Buffer | null;
  holderEnc: Buffer | null;
}

/** `PII_BACKFILL=off` apaga el relleno automático; en pruebas está apagado salvo `PII_BACKFILL=on`. */
function autoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PII_BACKFILL === 'off') return false;
  if (env.PII_BACKFILL === 'on') return true;
  return env.NODE_ENV !== 'test';
}

/**
 * Relleno del cifrado de datos personales (ADR-0027). Desde que se eliminaron las columnas en claro de personas y cuentas
 * (ADR-0027, PR8) ya no hay nada que cifrar ahí: queda sellar los datos personales de la auditoría anterior al cifrado y
 * verificar que todo lo cifrado abre y que los índices coinciden. Corre al arrancar la API, cada 10 minutos y como comando
 * (`cifrar-datos-personales`).
 *
 * - Idempotente: solo toca las filas pendientes; una segunda corrida no cambia nada.
 * - Por lotes y reanudable: cada lote es una transacción corta con las filas tomadas `FOR NO KEY UPDATE SKIP LOCKED`; cortarlo
 *   a la mitad deja lo hecho y el próximo pase sigue.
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

  /**
   * Cuántas filas esperan el cifrado. Desde que se eliminaron las columnas en claro no hay forma de dejar un dato sin cifrar:
   * siempre es cero. Queda para el contador de la salud y el informe del comando.
   */
  async countPending(): Promise<PiiPending> {
    const value = { persons: 0, bankAccounts: 0 };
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
    await this.fillAudit(Math.min(batchSize, AUDIT_BATCH), budget, done);
    return { ...done, pending: await this.countPending(), pendingAudit: await this.countPendingAudit() };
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
   * Comprueba, sin escribir, que no queda nada pendiente y que todo lo cifrado abre con los datos de su fila, y tiene los índices que le corresponden. Nunca devuelve un valor: solo la tabla, el id y el campo.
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
        SELECT p.id, p."tenantId", p."personType"::text AS "personType", t."piiIndexKeyVersion"::int AS v,
               p."cuitEnc", p."dniEnc", p."cuitBidx", p."dniBidx", p."cuilDniBidx"
        FROM "persons" p JOIN "tenants" t ON t.id = p."tenantId"
        WHERE (p."cuitEnc" IS NOT NULL OR p."dniEnc" IS NOT NULL OR p."cuitBidx" IS NOT NULL OR p."dniBidx" IS NOT NULL OR p."cuilDniBidx" IS NOT NULL)
          AND p.id > ${cursor}
        ORDER BY p.id LIMIT ${batchSize}`;
      if (rows.length === 0) break;
      for (const row of rows) {
        report.checked++;
        const bad = (field: string) => report.mismatches.push({ table: 'persons', id: row.id, field });
        // El texto en claro ya no se guarda: el valor es lo que abre el cifrado.
        const values: { cuit: string | null; dni: string | null } = { cuit: null, dni: null };
        for (const field of ['cuit', 'dni'] as const) {
          const sealed = row[`${field}Enc`];
          if (!sealed) continue;
          const opened = this.opens(field, row.tenantId, row.id, sealed);
          if (opened === undefined) bad(field);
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
        SELECT a.id, a."tenantId", a."cbuEnc", a."aliasEnc", a."holderEnc"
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
          if (opened === undefined) report.mismatches.push({ table: 'person_bank_accounts', id: row.id, field });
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

  /** El valor descifrado, o `undefined` si no abre (queda como discrepancia, sin el motivo). */
  private opens(field: 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder', tenantId: string, id: string, sealed: Buffer): string | undefined {
    try {
      return this.pii.open(field, tenantId, id, sealed);
    } catch {
      return undefined;
    }
  }
}
