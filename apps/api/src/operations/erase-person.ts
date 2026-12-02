import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../common/storage/object-storage';

/**
 * Supresión de una persona a pedido de su titular (Ley 25.326, art. 16). Es un procedimiento de operación, sin pantalla:
 * `node dist/main ops:erase-person --tenant <slug> --person <id> [--dry-run | --apply --confirm <código>]`.
 *
 * La extensión de eliminación lógica prohíbe el borrado físico desde Prisma, así que todo va con SQL de operación sobre una
 * lista cerrada de tablas, dentro de una sola transacción. La simulación corre exactamente las mismas sentencias y deshace la
 * transacción: sus cantidades son las de la ejecución por construcción. El código de confirmación es el hash del informe: si
 * entre la simulación y la ejecución cambió algo, el código ya no coincide y no se aplica nada.
 *
 * Qué se hace con cada ficha (decide `modeOf`):
 * - sin obligaciones de conservación (contratos, liquidaciones, cobros, comprobantes, rendiciones, honorarios, ventas):
 *   `full`, se borra todo lo de la persona;
 * - con ellas: `retain`, se conserva lo que sostiene la obligación fiscal y la prueba (la ficha con su nombre y su documento,
 *   y lo que cuelga de sus contratos) y se borra o vacía el resto.
 * Las fichas unidas a esta (duplicados) se tratan igual, cada una según sus obligaciones.
 *
 * Los archivos cifrados se destruyen borrando su fila (la clave de datos envuelta vive solo ahí: sin ella el objeto no se
 * puede abrir) y luego el objeto. Cada archivo deja una fila `Purge` en el registro de accesos, que no guarda datos.
 */

export const ERASE_PERSON_COMMAND = 'ops:erase-person';

/** Lo que cada fila conservada sostiene; sin datos personales. */
const RETENTION_REASON: Record<string, string> = {
  contract_persons: 'partes de contratos (prueba y obligación fiscal)',
  contract_lessors: 'locadores y cobro de contratos (prueba y obligación fiscal)',
  owner_ledger_entries: 'cuenta corriente del titular (obligación fiscal)',
  owner_statements: 'liquidaciones al titular (obligación fiscal)',
  owner_rendiciones: 'rendiciones al titular (obligación fiscal)',
  fees: 'honorarios (obligación fiscal)',
  staff_commissions: 'comisiones (obligación fiscal)',
  compensations: 'compensaciones entre locadores (obligación fiscal)',
  pending_charges: 'cargos pendientes (obligación fiscal)',
  cash_movements: 'movimientos de caja (obligación fiscal)',
  contract_deposits: 'depósitos en garantía (prueba)',
  sales_parties: 'partes de ventas (obligación fiscal)',
  sales_deposits: 'señas y depósitos de ventas (prueba)',
  lessor_invoice_jobs: 'facturación al locador (obligación fiscal)',
  financial_accounts: 'cuentas de custodia (obligación fiscal)',
  arca_issuers: 'emisor delegado de comprobantes (obligación fiscal)',
};

export type ErasureMode = 'full' | 'retain';
export type ErasureAction = 'delete' | 'anonymize';

export interface ErasureRow {
  table: string;
  action: ErasureAction;
  count: number;
}

export interface ErasureKept {
  table: string;
  count: number;
  reason: string;
}

export interface ErasureReport {
  tenant: string;
  persons: { id: string; mode: ErasureMode }[];
  rows: ErasureRow[];
  kept: ErasureKept[];
  objects: { private: number; public: number };
  /** Lo que impide aplicar (objetos en claro heredados que este comando no purga). */
  blockers: string[];
  /** Hash del informe: es el código de confirmación. */
  hash: string;
  code: string;
}

export type EraseOutcome =
  | { kind: 'not-found' }
  | { kind: 'merged'; into: string }
  | { kind: 'already'; at: Date }
  | { kind: 'dry-run'; report: ErasureReport }
  | { kind: 'blocked'; report: ErasureReport }
  | { kind: 'confirm-missing'; report: ErasureReport }
  | { kind: 'confirm-mismatch'; report: ErasureReport }
  | { kind: 'applied'; report: ErasureReport; orphans: string[] };

export interface EraseRequest {
  tenantSlug: string;
  personId: string;
  apply: boolean;
  confirm?: string | null;
  /** Número del pedido del titular, para el registro. */
  request?: string | null;
}

type Tx = Pick<PrismaService['baseClient'], '$queryRaw' | '$executeRaw' | 'auditLog'>;

interface Ctx {
  tid: string;
  all: string[];
  full: string[];
  retain: string[];
}

interface FileRef {
  id: string;
  objectKey: string;
  publicKey: string | null;
  legacyObjectKey: string | null;
}

/** Deshace la transacción llevando el informe: la simulación y los rechazos no escriben nada. */
class Rollback extends Error {
  constructor(
    readonly outcome: EraseOutcome,
    readonly files: FileRef[] = [],
  ) {
    super('rollback');
  }
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

export function reportHash(report: Omit<ErasureReport, 'hash' | 'code'>): string {
  return sha(JSON.stringify(report));
}

@Injectable()
export class ErasePersonService {
  private readonly logger = new Logger(ErasePersonService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async run(req: EraseRequest): Promise<EraseOutcome> {
    const db = this.prisma.baseClient;
    const tenant = await db.tenant.findUnique({ where: { slug: req.tenantSlug }, select: { id: true } });
    if (!tenant) return { kind: 'not-found' };
    const tid = tenant.id;

    const done = await this.alreadyErased(tid, req.personId);
    if (done) return { kind: 'already', at: done };

    let committed: { report: ErasureReport; files: FileRef[] };
    try {
      committed = await db.$transaction(async (tx) => this.execute(tx, req, tid), { timeout: 300_000, maxWait: 30_000 });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
      return err.outcome;
    }
    const orphans = await this.removeObjects(committed.files);
    return { kind: 'applied', report: committed.report, orphans };
  }

  private async alreadyErased(tid: string, personId: string): Promise<Date | null> {
    const rows = await this.prisma.baseClient.$queryRaw<{ createdAt: Date }[]>(Prisma.sql`
      SELECT "createdAt" FROM audit_logs
      WHERE "tenantId" = ${tid} AND entity = 'Person' AND "entityId" = ${personId}
        AND action = 'DELETE' AND changes ->> 'operation' = 'person.erasure'
      ORDER BY "createdAt" DESC LIMIT 1`);
    return rows[0]?.createdAt ?? null;
  }

  private async execute(tx: Tx, req: EraseRequest, tid: string): Promise<{ report: ErasureReport; files: FileRef[] }> {
    const found = await tx.$queryRaw<{ id: string; mergedIntoId: string | null }[]>(Prisma.sql`
      -- incluye eliminados: se suprime también una persona que ya estaba dada de baja lógicamente
      SELECT id, "mergedIntoId" FROM persons WHERE id = ${req.personId} AND "tenantId" = ${tid} FOR UPDATE`);
    if (found.length === 0) throw new Rollback({ kind: 'not-found' });
    if (found[0].mergedIntoId) throw new Rollback({ kind: 'merged', into: found[0].mergedIntoId });

    // Las fichas unidas a esta, a cualquier profundidad: son la misma persona y llevan sus datos.
    const members = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      -- incluye eliminados: una ficha unida a esta queda eliminada por la unión y sigue teniendo los datos de la persona
      WITH RECURSIVE m AS (
        SELECT id FROM persons WHERE id = ${req.personId} AND "tenantId" = ${tid}
        UNION
        SELECT p.id FROM persons p JOIN m ON p."mergedIntoId" = m.id WHERE p."tenantId" = ${tid}
      )
      SELECT id FROM m ORDER BY id`);
    const all = members.map((m) => m.id);
    await tx.$queryRaw(Prisma.sql`
      -- incluye eliminados: se bloquean también las fichas unidas
      SELECT id FROM persons WHERE id = ANY(${all}::text[]) AND "tenantId" = ${tid} FOR UPDATE`);

    const obligations = await this.obligations(tx, tid, all);
    const modeOf = (id: string): ErasureMode => (obligations.get(id)?.size ? 'retain' : 'full');
    const full = all.filter((id) => modeOf(id) === 'full');
    const retain = all.filter((id) => modeOf(id) === 'retain');
    const ctx: Ctx = { tid, all, full, retain };

    const rows: ErasureRow[] = [];
    const add = (table: string, action: ErasureAction, count: number) => {
      if (count > 0) rows.push({ table, action, count });
    };

    // 1. Auditoría: lo que dijo del titular (incluidos los valores sellados) se reemplaza; las filas quedan como prueba.
    add('audit_logs', 'anonymize', await this.redactAudit(tx, ctx));

    // 2. Archivos cifrados y sus filas.
    const files = await this.collectFiles(tx, ctx);
    const fileIds = files.map((f) => f.id);
    const legacy = await this.legacyObjects(tx, ctx, files);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO sensitive_access_logs (id, "tenantId", resource, "subjectId", "actorType", action, outcome)
      SELECT gen_random_uuid()::text, ${tid}, 'file', x, 'Operator', 'Purge', 'Granted' FROM unnest(${fileIds}::text[]) AS x`);
    add('person_documents', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM person_documents WHERE "tenantId" = ${tid} AND ("fileId" = ANY(${fileIds}::text[]) OR "personId" = ANY(${full}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('ticket_attachments', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM ticket_attachments WHERE "tenantId" = ${tid}
        AND "commentId" IN (SELECT id FROM ticket_comments WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('ticket_comments', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM ticket_comments WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    // La miniatura primero: su original no se puede borrar mientras exista (clave foránea restrictiva).
    const thumbs = await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM stored_files WHERE "tenantId" = ${tid} AND id = ANY(${fileIds}::text[]) AND "parentId" IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM d`);
    const originals = await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM stored_files WHERE "tenantId" = ${tid} AND id = ANY(${fileIds}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`);
    add('stored_files', 'delete', thumbs + originals);

    // 3. Mensajes y consultas.
    add('conversation_messages', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM conversation_messages WHERE "tenantId" = ${tid}
        AND "conversationId" IN (SELECT id FROM conversations WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('conversations', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM conversations WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('inbound_messages', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM inbound_messages WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('message_outbox', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM message_outbox WHERE "tenantId" = ${tid} AND "personId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    // Con obligaciones el aviso de cobranza queda como prueba de que se envió, sin destinatario ni variables.
    add('message_outbox', 'anonymize', await this.count(tx, Prisma.sql`
      WITH u AS (UPDATE message_outbox SET "to" = '[suprimido]', vars = '{}'::jsonb, error = NULL
        WHERE "tenantId" = ${tid} AND "personId" = ANY(${retain}::text[]) AND "to" <> '[suprimido]' RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
    // La baja de comunicaciones se conserva solo como hash de la dirección: hace falta recordar ese mínimo para respetarla.
    add('contact_consents', 'anonymize', await this.count(tx, Prisma.sql`
      WITH u AS (UPDATE contact_consents
        SET "personId" = NULL, note = NULL,
            address = 'sha256:' || encode(sha256(convert_to(lower(btrim(address)), 'UTF8')), 'hex')
        WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) AND status = 'OptOut' AND address IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
    add('contact_consents', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM contact_consents WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));

    // 4. Interesados, con sus interacciones y visitas.
    add('lead_interactions', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM lead_interactions WHERE "tenantId" = ${tid}
        AND "leadId" IN (-- incluye eliminados: los interesados dados de baja también son datos de la persona
          SELECT id FROM leads WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('lead_visits', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM lead_visits WHERE "tenantId" = ${tid}
        AND "leadId" IN (-- incluye eliminados: los interesados dados de baja también son datos de la persona
          SELECT id FROM leads WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('leads', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: los interesados dados de baja también son datos de la persona
      WITH d AS (DELETE FROM leads WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));

    // 5. Acceso al portal: credencial, sesiones, invitaciones y enlaces de acceso.
    add('portal_refresh_tokens', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM portal_refresh_tokens WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('portal_invitations', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM portal_invitations WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('inquilino_credentials', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM inquilino_credentials WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('access_links', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM access_links WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('tenant_scores', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM tenant_scores WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));

    // 6. Cuentas bancarias: con obligaciones se conservan las que un locador usa para cobrar.
    add('person_bank_accounts', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: una cuenta quitada de la ficha sigue teniendo el CBU
      WITH d AS (DELETE FROM person_bank_accounts WHERE "tenantId" = ${tid}
        AND ("personId" = ANY(${full}::text[])
          OR ("personId" = ANY(${retain}::text[])
              AND NOT EXISTS (SELECT 1 FROM contract_lessors l WHERE l."bankAccountId" = person_bank_accounts.id)))
        RETURNING 1)
      SELECT count(*)::int AS n FROM d`));

    // 7. Solo sin obligaciones: lo que cuelga de la ficha y se va con ella.
    add('ticket_quotes', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM ticket_quotes WHERE "tenantId" = ${tid} AND "providerId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('provider_profiles', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la baja del perfil de proveedor no borra sus datos
      WITH d AS (DELETE FROM provider_profiles WHERE "tenantId" = ${tid} AND "personId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('powers_of_attorney', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: un poder dado de baja sigue nombrando a la persona
      WITH d AS (DELETE FROM powers_of_attorney WHERE "tenantId" = ${tid}
        AND ("principalId" = ANY(${full}::text[]) OR "agentId" = ANY(${full}::text[])) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('property_ownerships', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: una titularidad dada de baja sigue nombrando a la persona
      WITH d AS (DELETE FROM property_ownerships WHERE "tenantId" = ${tid} AND "personId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('person_role_assignments', 'anonymize', await this.count(tx, Prisma.sql`
      -- incluye eliminados: el rol de garante de otra persona que apuntaba a esta se desvincula
      WITH u AS (UPDATE person_role_assignments SET "guarantorForPersonId" = NULL
        WHERE "tenantId" = ${tid} AND "guarantorForPersonId" = ANY(${full}::text[]) AND "personId" <> ALL(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
    add('person_role_assignments', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: un rol dado de baja sigue ligado a la persona
      WITH d AS (DELETE FROM person_role_assignments WHERE "tenantId" = ${tid} AND "personId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));

    // 8. La ficha. Con obligaciones queda el nombre y el documento que figuran en lo conservado y se vacía el resto,
    // incluidos los índices ciegos (nadie la encuentra por documento); queda eliminada y fuera de toda lista.
    add('persons', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      WITH d AS (DELETE FROM persons WHERE "tenantId" = ${tid} AND id = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('persons', 'anonymize', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      WITH u AS (UPDATE persons SET email = NULL, phone = NULL, phone2 = NULL, address = NULL, "maritalStatus" = NULL,
          nationality = NULL, notes = NULL, "externalRef" = NULL, "bankName" = NULL, cbu = NULL, "bankAlias" = NULL,
          "cuitBidx" = NULL, "dniBidx" = NULL, "cuilDniBidx" = NULL,
          "isActive" = false, "deletedAt" = COALESCE("deletedAt", now())
        WHERE "tenantId" = ${tid} AND id = ANY(${retain}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM u`));

    const kept: ErasureKept[] = [];
    const keptByTable = new Map<string, number>();
    for (const tables of obligations.values()) for (const [table, n] of tables) keptByTable.set(table, (keptByTable.get(table) ?? 0) + n);
    for (const [table, count] of [...keptByTable].sort(([a], [b]) => a.localeCompare(b))) {
      kept.push({ table, count, reason: RETENTION_REASON[table] ?? 'obligación de conservación' });
    }

    rows.sort((a, b) => a.table.localeCompare(b.table) || a.action.localeCompare(b.action));
    const body = {
      tenant: req.tenantSlug,
      persons: all.map((id) => ({ id, mode: modeOf(id) })),
      rows,
      kept,
      objects: { private: files.length, public: files.filter((f) => f.publicKey).length },
      blockers: legacy,
    };
    const hash = reportHash(body);
    const report: ErasureReport = { ...body, hash, code: hash.slice(0, 16) };

    if (!req.apply) throw new Rollback({ kind: 'dry-run', report });
    if (!req.confirm) throw new Rollback({ kind: 'confirm-missing', report });
    if (req.confirm !== report.code) throw new Rollback({ kind: 'confirm-mismatch', report });
    if (report.blockers.length > 0) throw new Rollback({ kind: 'blocked', report });

    // Sin nombre ni documento: el número de pedido y las cantidades.
    await tx.auditLog.create({
      data: {
        tenantId: tid,
        action: 'DELETE',
        entity: 'Person',
        entityId: req.personId,
        changes: {
          operation: 'person.erasure',
          request: req.request ?? null,
          persons: report.persons.length,
          modes: { full: full.length, retain: retain.length },
          rows: report.rows,
          objects: report.objects,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return { report, files };
  }

  /** Cuántas filas conservadas sostienen una obligación, por persona y tabla. Vacío: la persona se borra entera. */
  private async obligations(tx: Tx, tid: string, ids: string[]): Promise<Map<string, Map<string, number>>> {
    const rows = await tx.$queryRaw<{ pid: string; t: string; n: number }[]>(Prisma.sql`
      -- incluye eliminados: una obligación de conservación no desaparece por una baja lógica
      SELECT pid, t, count(*)::int AS n FROM (
        SELECT "personId" AS pid, 'contract_persons' AS t FROM contract_persons WHERE "tenantId" = ${tid}
        UNION ALL SELECT "personId", 'contract_lessors' FROM contract_lessors WHERE "tenantId" = ${tid}
        UNION ALL SELECT "payeePersonId", 'contract_lessors' FROM contract_lessors WHERE "tenantId" = ${tid} AND "payeePersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'owner_ledger_entries' FROM owner_ledger_entries WHERE "tenantId" = ${tid}
        UNION ALL SELECT "personId", 'owner_statements' FROM owner_statements WHERE "tenantId" = ${tid}
        UNION ALL SELECT "ownerId", 'owner_rendiciones' FROM owner_rendiciones WHERE "tenantId" = ${tid}
        UNION ALL SELECT "payerPersonId", 'fees' FROM fees WHERE "tenantId" = ${tid}
        UNION ALL SELECT "personId", 'staff_commissions' FROM staff_commissions WHERE "tenantId" = ${tid} AND "personId" IS NOT NULL
        UNION ALL SELECT "fromLessorId", 'compensations' FROM compensations WHERE "tenantId" = ${tid}
        UNION ALL SELECT "toLessorId", 'compensations' FROM compensations WHERE "tenantId" = ${tid}
        UNION ALL SELECT "lessorPersonId", 'pending_charges' FROM pending_charges WHERE "tenantId" = ${tid} AND "lessorPersonId" IS NOT NULL
        UNION ALL SELECT "counterpartyId", 'cash_movements' FROM cash_movements WHERE "tenantId" = ${tid} AND "counterpartyId" IS NOT NULL
        UNION ALL SELECT "heldByPersonId", 'contract_deposits' FROM contract_deposits WHERE "tenantId" = ${tid} AND "heldByPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'sales_parties' FROM sales_parties WHERE "tenantId" = ${tid}
        UNION ALL SELECT "holderPersonId", 'sales_deposits' FROM sales_deposits WHERE "tenantId" = ${tid} AND "holderPersonId" IS NOT NULL
        UNION ALL SELECT "payerPersonId", 'sales_deposits' FROM sales_deposits WHERE "tenantId" = ${tid} AND "payerPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'lessor_invoice_jobs' FROM lessor_invoice_jobs WHERE "tenantId" = ${tid}
        UNION ALL SELECT "ownerPersonId", 'financial_accounts' FROM financial_accounts WHERE "tenantId" = ${tid} AND "ownerPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'arca_issuers' FROM arca_issuers WHERE "tenantId" = ${tid} AND "personId" IS NOT NULL
      ) o WHERE pid = ANY(${ids}::text[]) GROUP BY pid, t`);
    const out = new Map<string, Map<string, number>>();
    for (const r of rows) {
      const m = out.get(r.pid) ?? new Map<string, number>();
      m.set(r.t, (m.get(r.t) ?? 0) + r.n);
      out.set(r.pid, m);
    }
    return out;
  }

  /** Reemplaza `changes` de lo auditado sobre la persona, sus cuentas y sus documentos (los valores sellados incluidos). */
  private async redactAudit(tx: Tx, ctx: Ctx): Promise<number> {
    return this.count(
      tx,
      Prisma.sql`
      WITH u AS (UPDATE audit_logs SET changes = '{"redacted": true}'::jsonb
        WHERE "tenantId" = ${ctx.tid} AND changes IS DISTINCT FROM '{"redacted": true}'::jsonb AND (
          (entity = 'Person' AND "entityId" = ANY(${ctx.all}::text[]))
          OR (entity = 'PersonBankAccount' AND "entityId" IN (
            -- incluye eliminados: la cuenta quitada de la ficha también tiene su auditoría
            SELECT id FROM person_bank_accounts WHERE "tenantId" = ${ctx.tid} AND "personId" = ANY(${ctx.all}::text[])))
          OR (entity = 'PersonDocument' AND "entityId" IN (
            SELECT id FROM person_documents WHERE "tenantId" = ${ctx.tid} AND "personId" = ANY(${ctx.all}::text[]))))
        RETURNING 1)
      SELECT count(*)::int AS n FROM u`,
    );
  }

  /**
   * Los archivos que se destruyen: los de la persona, las fotos que subió y los adjuntos de sus comentarios, con sus
   * miniaturas. Con obligaciones se conservan los del legajo del contrato (contrato firmado y garantía).
   */
  private async collectFiles(tx: Tx, ctx: Ctx): Promise<FileRef[]> {
    const { tid, all, full } = ctx;
    const originals = await tx.$queryRaw<FileRef[]>(Prisma.sql`
      -- incluye eliminados: un archivo dado de baja sigue cifrado en el almacenamiento y también hay que destruirlo
      SELECT f.id, f."objectKey", f."publicKey", f."legacyObjectKey" FROM stored_files f
      WHERE f."tenantId" = ${tid} AND (
        (f."ownerType" = 'Person' AND f."ownerId" = ANY(${all}::text[]) AND (
          f."ownerId" = ANY(${full}::text[])
          OR NOT EXISTS (SELECT 1 FROM person_documents d WHERE d."fileId" = f.id AND d.kind IN ('ContratoFirmado', 'Garantia'))))
        OR (f.purpose = 'TicketPhoto' AND f."uploadedByPersonId" = ANY(${all}::text[]))
        OR f.id IN (SELECT a."fileId" FROM ticket_attachments a JOIN ticket_comments c ON c.id = a."commentId"
                    WHERE c."tenantId" = ${tid} AND c."personId" = ANY(${all}::text[]) AND a."fileId" IS NOT NULL)
        OR f.id IN (SELECT a."thumbFileId" FROM ticket_attachments a JOIN ticket_comments c ON c.id = a."commentId"
                    WHERE c."tenantId" = ${tid} AND c."personId" = ANY(${all}::text[]) AND a."thumbFileId" IS NOT NULL))
      ORDER BY f.id`);
    const thumbs = await tx.$queryRaw<FileRef[]>(Prisma.sql`
      -- incluye eliminados: la miniatura de un archivo se destruye con su original
      SELECT id, "objectKey", "publicKey", "legacyObjectKey" FROM stored_files
      WHERE "tenantId" = ${tid} AND "parentId" = ANY(${originals.map((f) => f.id)}::text[]) ORDER BY id`);
    const seen = new Set<string>();
    return [...originals, ...thumbs].filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)));
  }

  /** Objetos en claro de antes del almacén cifrado: este comando no los purga, así que impiden aplicar. */
  private async legacyObjects(tx: Tx, ctx: Ctx, files: FileRef[]): Promise<string[]> {
    const { tid, all } = ctx;
    const out: string[] = [];
    const docs = await this.count(tx, Prisma.sql`
      SELECT count(*)::int AS n FROM person_documents WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) AND url IS NOT NULL AND "fileId" IS NULL`);
    if (docs > 0) out.push(`${docs} documentos de persona con el objeto en claro anterior al almacén cifrado`);
    const att = await this.count(tx, Prisma.sql`
      SELECT count(*)::int AS n FROM ticket_attachments a JOIN ticket_comments c ON c.id = a."commentId"
      WHERE c."tenantId" = ${tid} AND c."personId" = ANY(${all}::text[]) AND (a.url IS NOT NULL OR a."thumbnailUrl" IS NOT NULL) AND a."fileId" IS NULL`);
    if (att > 0) out.push(`${att} adjuntos de reclamos con el objeto en claro anterior al almacén cifrado`);
    const legacy = files.filter((f) => f.legacyObjectKey).length;
    if (legacy > 0) out.push(`${legacy} archivos con el original en claro todavía sin purgar`);
    return out;
  }

  private async count(tx: Pick<Tx, '$queryRaw'>, query: Prisma.Sql): Promise<number> {
    const rows = await tx.$queryRaw<{ n: number | bigint }[]>(query);
    return Number(rows[0]?.n ?? 0);
  }

  /** Borra los objetos privados y las copias públicas. Los que no se pudieron borrar se informan por id (sin datos). */
  private async removeObjects(files: FileRef[]): Promise<string[]> {
    const orphans: string[] = [];
    for (const f of files) {
      for (const [bucket, key] of [['private', f.objectKey], ['public', f.publicKey]] as const) {
        if (!key) continue;
        try {
          await this.storage.delete(bucket, key);
        } catch (err) {
          this.logger.error(`No se pudo borrar un objeto ${bucket} del archivo ${f.id}: ${(err as Error).name}`);
          orphans.push(`${bucket}:${f.id}`);
        }
      }
    }
    return orphans;
  }
}
