import { Injectable, Logger } from '@nestjs/common';
import { MessageChannel, normalizeEmail, normalizePhone } from '@realfy/shared';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { keyVersionsInUse } from '../common/files/key-versions.module';
import { OPT_OUT_HASH_PATTERN } from '../common/messaging/opt-out-key';
import { identityKeys } from '../common/pii/identity-keys';
import { PiiBackfillService, type VerifyReport } from '../common/pii/pii-backfill.service';
import { type PiiField, PiiService } from '../common/pii/pii.service';
import { type BaseTransactionClient, PrismaService } from '../common/prisma/prisma.service';
import { RotationError, rotationErrorCode } from './key-rotation.errors';
import { FilesRewrapService } from './files-rewrap.service';

export const DEFAULT_ROTATION_BATCH = 200;
/** Una inmobiliaria se reindexa en una sola transacción: el tope cubre una cartera grande sin dejarla abierta para siempre. */
const TENANT_TX_TIMEOUT_MS = 10 * 60 * 1000;
const OPT_OUT_HASH = /^hmac:(\d{1,5}):[0-9a-f]{32}$/;

export interface RotationOptions {
  /** Versión de destino: tiene que ser la activa (`DATA_MASTER_KEY_ACTIVE`). */
  toVersion: number;
  batch?: number;
  dryRun?: boolean;
  /** Quién corre el comando: queda en el registro de accesos de cada archivo vuelto a envolver. */
  operator?: string | null;
}

export interface RotationPending {
  /** Personas y cuentas con algún campo sellado con otra versión. */
  personas: number;
  cuentas: number;
  /** Registros de auditoría sellados con otra versión. */
  auditoria: number;
  /** Inmobiliarias cuyos índices ciegos usan otra versión. */
  inmobiliarias: number;
  /** Bajas de comunicaciones guardadas como HMAC de otra versión. */
  bajas: number;
  /** Archivos con la clave de datos envuelta con otra versión. */
  archivos: number;
}

export interface RotationReport {
  dryRun: boolean;
  toVersion: number;
  /** El testigo de la versión de destino está sellado en la base (lo hace la verificación del anillo de claves). */
  testigo: boolean;
  /** Lo que quedaba por rotar al empezar. */
  encontrado: RotationPending;
  /** Lo que esta corrida rotó. */
  rotado: RotationPending;
  /** Bajas de comunicaciones cuya dirección ya no existe en ninguna ficha: no se pueden volver a calcular y conservan su versión. */
  bajasSinDireccion: number;
  /** Filas de bajas que empiezan con `hmac:` pero no tienen el formato de un HMAC: se ignoran (no cuentan como versión en uso). */
  bajasMalformadas: number;
  /** Fichas de inmobiliarias ya rotadas cuyo índice ciego tenía otra versión (un escritor que leyó la versión vieja) y se corrigieron. */
  indicesCorregidos: number;
  /** Filas o inmobiliarias que no se pudieron rotar: tabla, id y campo, nunca un valor. */
  errores: Array<{ tabla: string; id: string; campo: string }>;
  /** Lo que sigue pendiente al terminar. */
  restante: RotationPending;
  /** Versiones de la clave que siguen en uso al terminar (la vieja se puede retirar cuando ya no aparece). */
  versionesEnUso: number[];
}

const empty = (): RotationPending => ({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 });
const buffer = (bytes: Uint8Array | null): Buffer | null => (bytes ? Buffer.from(bytes) : null);

interface IndexRow {
  id: string;
  personType: string;
  cuitEnc: Buffer | null;
  dniEnc: Buffer | null;
  cuitBidx: string | null;
  dniBidx: string | null;
  cuilDniBidx: string | null;
}

const sameIndexes = (row: IndexRow, expected: Pick<IndexRow, 'cuitBidx' | 'dniBidx' | 'cuilDniBidx'>): boolean =>
  row.cuitBidx === expected.cuitBidx && row.dniBidx === expected.dniBidx && row.cuilDniBidx === expected.cuilDniBidx;

/** Falló una ficha al reindexar su inmobiliaria: se informa su id, nunca su contenido. */
class PersonIndexError extends Error {
  constructor(readonly personId: string, readonly inner: unknown) {
    super('PERSON_INDEX_FAILED');
    this.name = 'PersonIndexError';
  }
}

interface PersonRotationRow {
  id: string;
  tenantId: string;
  cuitEnc: Buffer | null;
  dniEnc: Buffer | null;
}

interface AccountRotationRow {
  id: string;
  tenantId: string;
  cbuEnc: Buffer | null;
  aliasEnc: Buffer | null;
  holderEnc: Buffer | null;
}

/**
 * Rotación de la clave maestra de datos (ADR-0027, plan de cifrado PR8). Con `DATA_MASTER_KEY_ACTIVE=N` ya desplegado vuelve a
 * sellar con la versión N todo lo que está sellado con otra:
 *
 * 1. Los campos de personas y cuentas y los valores sellados de la auditoría, por lotes y en transacciones cortas.
 * 2. Por cada inmobiliaria, en una transacción con su fila tomada `FOR UPDATE` (los escritores la toman `FOR KEY SHARE` y esperan):
 *    todos sus índices ciegos con la clave de la versión N, las bajas de comunicaciones (HMAC) que se pueden volver a calcular,
 *    y `piiIndexKeyVersion = N`.
 * 3. Las claves de datos de los archivos (la misma nueva envoltura de `ops:rewrap`).
 *
 * Reanudable: solo toca lo que no está en la versión N, así que una corrida cortada deja lo hecho y la siguiente sigue. Nunca
 * escribe un valor en una versión que no sea la de destino ni deja un campo sin poder abrirse: cada valor se abre antes de
 * volver a sellarse. La salida nunca trae un dato personal.
 */
@Injectable()
export class KeyRotationService {
  private readonly logger = new Logger(KeyRotationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly keyring: KeyringService,
    private readonly files: FilesRewrapService,
    private readonly backfill: PiiBackfillService,
  ) {}

  /** Lo que todavía no está en la versión `to`. */
  async pending(to: number): Promise<RotationPending> {
    const db = this.prisma.baseClient;
    const [[personas], [cuentas], [auditoria], [inmobiliarias], bajas] = await Promise.all([
      db.$queryRaw<Array<{ n: number }>>`
        -- incluye eliminados: una persona eliminada se puede restaurar y su cifrado también cuenta.
        SELECT count(*)::int AS n FROM "persons" WHERE
          ("cuitEnc" IS NOT NULL AND (get_byte("cuitEnc", 5) * 256 + get_byte("cuitEnc", 6)) <> ${to}) OR ("dniEnc" IS NOT NULL AND (get_byte("dniEnc", 5) * 256 + get_byte("dniEnc", 6)) <> ${to})`,
      db.$queryRaw<Array<{ n: number }>>`
        -- incluye eliminados: una cuenta quitada conserva su cifrado.
        SELECT count(*)::int AS n FROM "person_bank_accounts" WHERE
          ("cbuEnc" IS NOT NULL AND (get_byte("cbuEnc", 5) * 256 + get_byte("cbuEnc", 6)) <> ${to}) OR ("aliasEnc" IS NOT NULL AND (get_byte("aliasEnc", 5) * 256 + get_byte("aliasEnc", 6)) <> ${to})
          OR ("holderEnc" IS NOT NULL AND (get_byte("holderEnc", 5) * 256 + get_byte("holderEnc", 6)) <> ${to})`,
      db.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM "audit_logs" WHERE "piiKeyVersion" > 0 AND "piiKeyVersion" <> ${to}`,
      db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "tenants" WHERE "piiIndexKeyVersion" <> ${to}`,
      this.countOldOptOuts(to),
    ]);
    const archivos = (await this.files.versionCounts()).filter((v) => v.version !== to).reduce((n, v) => n + v.archivos, 0);
    return { personas: personas.n, cuentas: cuentas.n, auditoria: auditoria.n, inmobiliarias: inmobiliarias.n, bajas, archivos };
  }

  /** Comprobación sin escribir: lo que falta rotar y, además, que todo lo cifrado abre y que los índices coinciden. */
  async verify(to: number): Promise<{ restante: RotationPending; verificacion: VerifyReport }> {
    return { restante: await this.pending(to), verificacion: await this.backfill.verify() };
  }

  async rotate(options: RotationOptions): Promise<RotationReport> {
    const to = options.toVersion;
    if (to !== this.keyring.activeVersion()) throw new RotationError('TARGET_NOT_ACTIVE');
    if (!this.pii.ready) throw new RotationError('KEY_NOT_READY');
    const batch = Math.max(1, Math.min(options.batch ?? DEFAULT_ROTATION_BATCH, 1000));
    const report: RotationReport = {
      dryRun: !!options.dryRun, toVersion: to,
      // `KeyringService.verify()` selló el testigo de la versión activa al dejar el anillo listo.
      testigo: true,
      encontrado: await this.pending(to), rotado: empty(), bajasSinDireccion: 0, bajasMalformadas: 0, indicesCorregidos: 0, errores: [], restante: empty(), versionesEnUso: [],
    };
    if (!options.dryRun) {
      await this.rotatePersons(to, batch, report);
      await this.rotateAccounts(to, batch, report);
      await this.rotateAudit(to, Math.min(batch, 100), report);
      await this.rotateTenants(to, batch, report);
      await this.rotateFiles(to, batch, options.operator ?? null, report);
    }
    report.restante = await this.pending(to);
    report.bajasSinDireccion = await this.countOldOptOuts(to);
    report.bajasMalformadas = await this.countMalformedOptOuts();
    report.versionesEnUso = (await keyVersionsInUse(this.prisma)()).sort((a, b) => a - b);
    return report;
  }

  private fail(report: RotationReport, tabla: string, id: string, campo: string, err: unknown): void {
    report.errores.push({ tabla, id, campo });
    this.logger.warn(`Rotación: ${tabla} ${id} ${campo}: ${err instanceof Error ? err.name : typeof err}`);
  }

  /** Cada campo ya sellado con otra versión se vuelve a sellar con `to`; el que ya está en `to` queda como está. */
  private async rotatePersons(to: number, batch: number, report: RotationReport): Promise<void> {
    let cursor = '';
    for (;;) {
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          const found = await tx.$queryRaw<PersonRotationRow[]>`
            -- incluye eliminados: una persona eliminada se puede restaurar y su cifrado también rota.
            SELECT p.id, p."tenantId", p."cuitEnc", p."dniEnc" FROM "persons" p
            WHERE ((p."cuitEnc" IS NOT NULL AND (get_byte("cuitEnc", 5) * 256 + get_byte("cuitEnc", 6)) <> ${to}) OR (p."dniEnc" IS NOT NULL AND (get_byte("dniEnc", 5) * 256 + get_byte("dniEnc", 6)) <> ${to}))
              AND p.id > ${cursor}
            ORDER BY p.id LIMIT ${batch}
            FOR NO KEY UPDATE OF p`;
          for (const row of found) {
            try {
              const next = (field: 'cuit' | 'dni', sealed: Buffer | null) =>
                sealed ? this.resealed(field, row.tenantId, row.id, sealed, to) : null;
              const cuitEnc = next('cuit', row.cuitEnc);
              const dniEnc = next('dni', row.dniEnc);
              await tx.$executeRaw`
                -- incluye eliminados: se vuelve a sellar la fila tal como está. updatedAt no se toca: rotar no es una edición de la ficha.
                UPDATE "persons" SET "cuitEnc" = ${buffer(cuitEnc)}, "dniEnc" = ${buffer(dniEnc)} WHERE id = ${row.id}`;
              report.rotado.personas++;
            } catch (err) {
              this.fail(report, 'persons', row.id, 'cifrado', err);
            }
          }
          return found;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) return;
      cursor = rows[rows.length - 1].id;
    }
  }

  private async rotateAccounts(to: number, batch: number, report: RotationReport): Promise<void> {
    let cursor = '';
    for (;;) {
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          const found = await tx.$queryRaw<AccountRotationRow[]>`
            -- incluye eliminados: una cuenta quitada conserva su cifrado y rota igual.
            SELECT a.id, a."tenantId", a."cbuEnc", a."aliasEnc", a."holderEnc" FROM "person_bank_accounts" a
            WHERE ((a."cbuEnc" IS NOT NULL AND (get_byte("cbuEnc", 5) * 256 + get_byte("cbuEnc", 6)) <> ${to}) OR (a."aliasEnc" IS NOT NULL AND (get_byte("aliasEnc", 5) * 256 + get_byte("aliasEnc", 6)) <> ${to})
                OR (a."holderEnc" IS NOT NULL AND (get_byte("holderEnc", 5) * 256 + get_byte("holderEnc", 6)) <> ${to}))
              AND a.id > ${cursor}
            ORDER BY a.id LIMIT ${batch}
            FOR NO KEY UPDATE OF a`;
          for (const row of found) {
            try {
              const next = (field: 'cbu' | 'alias' | 'holder', sealed: Buffer | null) =>
                sealed ? this.resealed(field, row.tenantId, row.id, sealed, to) : null;
              const cbuEnc = next('cbu', row.cbuEnc);
              const aliasEnc = next('alias', row.aliasEnc);
              const holderEnc = next('holder', row.holderEnc);
              await tx.$executeRaw`
                -- incluye eliminados: se vuelve a sellar la fila tal como está.
                UPDATE "person_bank_accounts" SET "cbuEnc" = ${buffer(cbuEnc)}, "aliasEnc" = ${buffer(aliasEnc)}, "holderEnc" = ${buffer(holderEnc)}
                WHERE id = ${row.id}`;
              report.rotado.cuentas++;
            } catch (err) {
              this.fail(report, 'person_bank_accounts', row.id, 'cifrado', err);
            }
          }
          return found;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) return;
      cursor = rows[rows.length - 1].id;
    }
  }

  /** Un campo ya en la versión de destino se devuelve igual (no se vuelve a sellar: el nonce nuevo no aporta nada). */
  private resealed(field: PiiField, tenantId: string, rowId: string, sealed: Buffer, to: number): Uint8Array {
    return this.pii.versionOf(sealed) === to ? sealed : this.pii.reseal(field, tenantId, rowId, sealed, to);
  }

  private async rotateAudit(to: number, batch: number, report: RotationReport): Promise<void> {
    let cursor = '';
    for (;;) {
      const rows = await this.prisma.baseClient.$transaction(
        async (tx) => {
          const found = await tx.$queryRaw<Array<{ id: string; tenantId: string; entity: string; changes: unknown }>>`
            SELECT id, "tenantId", entity, changes FROM "audit_logs"
            WHERE "piiKeyVersion" > 0 AND "piiKeyVersion" <> ${to} AND id > ${cursor}
            ORDER BY id LIMIT ${batch}
            FOR NO KEY UPDATE`;
          for (const row of found) {
            try {
              const sealed = this.pii.resealAudit(row.tenantId, row.id, row.entity, row.changes, to);
              if (sealed === null) throw new RotationError('AUDIT_UNREADABLE');
              await tx.$executeRaw`
                UPDATE "audit_logs" SET changes = ${JSON.stringify(sealed)}::jsonb, "piiKeyVersion" = ${to} WHERE id = ${row.id}`;
              report.rotado.auditoria++;
            } catch (err) {
              this.fail(report, 'audit_logs', row.id, 'changes', err);
            }
          }
          return found;
        },
        { timeout: 60_000 },
      );
      if (rows.length === 0) return;
      cursor = rows[rows.length - 1].id;
    }
  }

  private async rotateTenants(to: number, batch: number, report: RotationReport): Promise<void> {
    const tenants = await this.prisma.baseClient.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "tenants" WHERE "piiIndexKeyVersion" <> ${to} ORDER BY id`;
    for (const { id } of tenants) {
      try {
        await this.prisma.baseClient.$transaction((tx) => this.rotateTenant(tx, id, to, batch, report), { timeout: TENANT_TX_TIMEOUT_MS });
      } catch (err) {
        this.failTenant(report, id, err);
      }
    }
    // Las inmobiliarias que ya figuran en la versión de destino pueden tener fichas con el índice de la versión vieja: un escritor
    // que leyó la versión antes de que la rotación la cambiara. Se corrigen acá, también en una corrida posterior.
    const done = await this.prisma.baseClient.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "tenants" WHERE "piiIndexKeyVersion" = ${to} ORDER BY id`;
    for (const { id } of done) {
      try {
        await this.reconcileTenant(id, to, batch, report);
      } catch (err) {
        this.failTenant(report, id, err);
      }
    }
  }

  /** Un error de una inmobiliaria: si lo causó una ficha concreta, se nombra su id (nunca un valor). */
  private failTenant(report: RotationReport, tenantId: string, err: unknown): void {
    if (err instanceof PersonIndexError) this.fail(report, 'persons', err.personId, 'indice', err.inner);
    this.fail(report, 'tenants', tenantId, 'piiIndexKeyVersion', err instanceof PersonIndexError ? err.inner : err);
  }

  /** Los índices ciegos que le corresponden a una ficha con la versión `to`. */
  private expectedIndexes(tenantId: string, to: number, row: IndexRow): { cuitBidx: string | null; dniBidx: string | null; cuilDniBidx: string | null } {
    try {
      const cuit = row.cuitEnc ? this.pii.open('cuit', tenantId, row.id, row.cuitEnc) : null;
      const dni = row.dniEnc ? this.pii.open('dni', tenantId, row.id, row.dniEnc) : null;
      const keys = identityKeys({ cuit, dni, personType: row.personType });
      const index = (key: string | null) => (key ? this.pii.index(tenantId, to, 'dni', key) : null);
      return {
        cuitBidx: keys.cuit ? this.pii.index(tenantId, to, 'cuit', keys.cuit) : null,
        dniBidx: index(keys.dni),
        cuilDniBidx: index(keys.cuilDni),
      };
    } catch (err) {
      throw new PersonIndexError(row.id, err);
    }
  }

  /**
   * Una inmobiliaria ya en la versión `to` cuyas fichas tienen algún índice distinto del que les corresponde. La búsqueda es de
   * lectura y sin bloqueos; solo si encuentra alguna toma la fila de la inmobiliaria `FOR UPDATE` y corrige esas fichas.
   */
  private async reconcileTenant(tenantId: string, to: number, batch: number, report: RotationReport): Promise<void> {
    const stale = await this.staleIndexIds(tenantId, to, batch);
    if (stale.length === 0) return;
    await this.prisma.baseClient.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<Array<{ v: number }>>`
          SELECT "piiIndexKeyVersion"::int AS v FROM "tenants" WHERE id = ${tenantId} FOR UPDATE`;
        if (!locked || locked.v !== to) return;
        for (const id of stale) {
          const [row] = await tx.$queryRaw<IndexRow[]>`
            -- incluye eliminados: se corrige la ficha tal como está.
            SELECT id, "personType"::text AS "personType", "cuitEnc", "dniEnc", "cuitBidx", "dniBidx", "cuilDniBidx" FROM "persons"
            WHERE id = ${id} AND "tenantId" = ${tenantId} FOR NO KEY UPDATE`;
          if (!row) continue;
          const expected = this.expectedIndexes(tenantId, to, row);
          if (sameIndexes(row, expected)) continue;
          await tx.$executeRaw`
            -- incluye eliminados: se corrige la ficha tal como está.
            UPDATE "persons" SET "cuitBidx" = ${expected.cuitBidx}, "dniBidx" = ${expected.dniBidx}, "cuilDniBidx" = ${expected.cuilDniBidx}
            WHERE id = ${id}`;
          report.indicesCorregidos++;
        }
      },
      { timeout: TENANT_TX_TIMEOUT_MS },
    );
  }

  /** Ids de las fichas de la inmobiliaria con un índice distinto del que les corresponde con la versión `to` (solo lee). */
  private async staleIndexIds(tenantId: string, to: number, batch: number): Promise<string[]> {
    const stale: string[] = [];
    let cursor = '';
    for (;;) {
      const rows = await this.prisma.baseClient.$queryRaw<IndexRow[]>`
        -- incluye eliminados: todos los índices de la inmobiliaria usan la misma versión.
        SELECT id, "personType"::text AS "personType", "cuitEnc", "dniEnc", "cuitBidx", "dniBidx", "cuilDniBidx" FROM "persons"
        WHERE "tenantId" = ${tenantId} AND id > ${cursor}
          AND ("cuitEnc" IS NOT NULL OR "dniEnc" IS NOT NULL OR "cuitBidx" IS NOT NULL OR "dniBidx" IS NOT NULL OR "cuilDniBidx" IS NOT NULL)
        ORDER BY id LIMIT ${batch}`;
      if (rows.length === 0) return stale;
      for (const row of rows) if (!sameIndexes(row, this.expectedIndexes(tenantId, to, row))) stale.push(row.id);
      cursor = rows[rows.length - 1].id;
    }
  }

  /** Una inmobiliaria entera o nada: si algo falla, la transacción se deshace y sigue en la versión vieja. */
  private async rotateTenant(tx: BaseTransactionClient, tenantId: string, to: number, batch: number, report: RotationReport): Promise<void> {
    const [locked] = await tx.$queryRaw<Array<{ v: number }>>`
      SELECT "piiIndexKeyVersion"::int AS v FROM "tenants" WHERE id = ${tenantId} FOR UPDATE`;
    if (!locked || locked.v === to) return;
    let cursor = '';
    for (;;) {
      const rows = await tx.$queryRaw<IndexRow[]>`
        -- incluye eliminados: todos los índices de la inmobiliaria cambian de clave a la vez. También las fichas con índice y sin
        -- cifrado (no deberían existir): quedan con el índice que les corresponde, que es ninguno.
        SELECT id, "personType"::text AS "personType", "cuitEnc", "dniEnc", "cuitBidx", "dniBidx", "cuilDniBidx" FROM "persons"
        WHERE "tenantId" = ${tenantId} AND id > ${cursor}
          AND ("cuitEnc" IS NOT NULL OR "dniEnc" IS NOT NULL OR "cuitBidx" IS NOT NULL OR "dniBidx" IS NOT NULL OR "cuilDniBidx" IS NOT NULL)
        ORDER BY id LIMIT ${batch}`;
      if (rows.length === 0) break;
      for (const row of rows) {
        const expected = this.expectedIndexes(tenantId, to, row);
        try {
          await tx.$executeRaw`
            -- incluye eliminados: se reindexa la fila tal como está.
            UPDATE "persons" SET "cuitBidx" = ${expected.cuitBidx}, "dniBidx" = ${expected.dniBidx}, "cuilDniBidx" = ${expected.cuilDniBidx}
            WHERE id = ${row.id}`;
        } catch (err) {
          throw new PersonIndexError(row.id, err);
        }
      }
      cursor = rows[rows.length - 1].id;
    }
    report.rotado.bajas += await this.rotateOptOuts(tx, tenantId, to);
    await tx.$executeRaw`UPDATE "tenants" SET "piiIndexKeyVersion" = ${to} WHERE id = ${tenantId}`;
    report.rotado.inmobiliarias++;
  }

  /**
   * Las bajas de comunicaciones de una persona suprimida solo guardan el HMAC de la dirección. Se vuelve a calcular con la clave
   * nueva cuando la dirección sigue en alguna ficha o en una baja que todavía la guarda en claro; si no, no hay de dónde
   * sacarla y la baja conserva su versión (se sigue respetando: la consulta prueba todas las versiones configuradas).
   */
  private async rotateOptOuts(tx: BaseTransactionClient, tenantId: string, to: number): Promise<number> {
    const stored = await tx.$queryRaw<Array<{ id: string; channel: string; address: string }>>`
      SELECT id, channel::text AS channel, address FROM "contact_consents"
      WHERE "tenantId" = ${tenantId} AND address ~ ${OPT_OUT_HASH_PATTERN}`;
    const old = stored.flatMap((row) => {
      const m = OPT_OUT_HASH.exec(row.address);
      return m && Number(m[1]) !== to ? [{ ...row, v: Number(m[1]) }] : [];
    });
    if (old.length === 0) return 0;
    const people = await tx.$queryRaw<Array<{ email: string | null; phone: string | null; phone2: string | null }>>`
      -- incluye eliminados: la ficha puede estar dada de baja.
      SELECT email, phone, phone2 FROM "persons" WHERE "tenantId" = ${tenantId}`;
    const plain = await tx.$queryRaw<Array<{ channel: string; address: string }>>`
      SELECT DISTINCT channel::text AS channel, address FROM "contact_consents"
      WHERE "tenantId" = ${tenantId} AND address IS NOT NULL AND address NOT LIKE 'hmac:%'`;
    const candidates = new Set<string>();
    for (const p of people) {
      const email = normalizeEmail(p.email);
      if (email) candidates.add(`${MessageChannel.Email}:${email}`);
      for (const raw of [p.phone, p.phone2]) {
        const phone = normalizePhone(raw);
        if (phone) candidates.add(`${MessageChannel.WhatsApp}:${phone}`);
      }
    }
    for (const row of plain) {
      const address = row.channel === MessageChannel.Email ? normalizeEmail(row.address) : normalizePhone(row.address);
      if (address) candidates.add(`${row.channel}:${address}`);
    }
    // Cada dirección conocida se calcula con cada versión vieja que tiene una baja: si coincide, se reescribe con la nueva.
    const known = new Map<string, string>();
    for (const v of new Set(old.map((row) => row.v))) {
      for (const candidate of candidates) known.set(`hmac:${v}:${this.pii.index(tenantId, v, 'optout', candidate)}`, candidate);
    }
    const byHash = new Map<string, string>();
    for (const row of old) {
      const candidate = known.get(row.address);
      if (candidate && candidate.startsWith(`${row.channel}:`)) byHash.set(row.id, `hmac:${to}:${this.pii.index(tenantId, to, 'optout', candidate)}`);
    }
    for (const [id, address] of byHash) {
      await tx.$executeRaw`UPDATE "contact_consents" SET address = ${address} WHERE id = ${id}`;
    }
    return byHash.size;
  }

  /**
   * Bajas con HMAC de otra versión. Al terminar, las que quedan son las que no se pueden volver a calcular (su dirección no
   * está en ninguna ficha). El CASE evita convertir a número una dirección que no tiene el formato completo.
   */
  private async countOldOptOuts(to: number): Promise<number> {
    const [row] = await this.prisma.baseClient.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM "contact_consents"
      WHERE CASE WHEN address ~ ${OPT_OUT_HASH_PATTERN} THEN split_part(address, ':', 2)::int <> ${to} ELSE false END`;
    return row?.n ?? 0;
  }

  /** Filas que empiezan con `hmac:` y no tienen el formato de una baja: no son bajas, no cuentan y se informan. */
  private async countMalformedOptOuts(): Promise<number> {
    const [row] = await this.prisma.baseClient.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM "contact_consents" WHERE address LIKE 'hmac:%' AND address !~ ${OPT_OUT_HASH_PATTERN}`;
    return row?.n ?? 0;
  }

  /** La misma nueva envoltura de `ops:rewrap`, para cada versión vieja que todavía envuelve alguna clave de archivo. */
  private async rotateFiles(to: number, batch: number, operator: string | null, report: RotationReport): Promise<void> {
    for (const { version: from, archivos } of await this.files.versionCounts()) {
      if (from === to || archivos === 0) continue;
      try {
        const done = await this.files.rewrap({ fromVersion: from, toVersion: to, batch: Math.min(batch, 1000), operator });
        report.rotado.archivos += done.reenvueltos;
        for (const d of done.detalle) report.errores.push({ tabla: 'stored_files', id: d.id, campo: d.codigo });
        if (done.conflictos > 0) this.logger.warn(`Rotación: ${done.conflictos} archivos cambiaron durante la nueva envoltura; quedan para la próxima corrida.`);
      } catch (err) {
        this.fail(report, 'stored_files', `V${from}`, rotationErrorCode(err), err);
      }
    }
  }
}
