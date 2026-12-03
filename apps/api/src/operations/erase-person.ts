import { createHash } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MessageChannel, normalizeEmail, normalizePhone } from '@realfy/shared';
import { byCode } from '../common/compare';
import { assertPersonRemovable } from '../common/errors/assert-person-removable';
import { optOutAddressHash, optOutKeyReady, tenantIndexVersion } from '../common/messaging/opt-out-key';
import { ERASED_DEPRECATED_BANK_COLUMNS } from '../common/pii/erasure-columns';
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
 * Antes de borrar nada se aplican las mismas protecciones que la baja normal de una ficha (contrato vigente, venta abierta,
 * saldo, depósito, llaves, emisor fiscal activo, poder vigente): si alguna salta, el informe la muestra y no se aplica. Con
 * `--force-retain` se aplica igual, pero la ficha afectada queda en el modo con obligaciones (se conserva lo que el tercero
 * necesita). Una ficha suprimida lleva `erasedAt`: no se restaura ni se ofrece restaurarla.
 *
 * La baja de comunicaciones nunca se pierde: se conserva como el HMAC de la dirección normalizada (clave de índice ciego de
 * la inmobiliaria), y la política de consentimiento consulta tanto la dirección en claro como el HMAC.
 *
 * Los archivos cifrados se destruyen borrando su fila (la clave de datos envuelta vive solo ahí: sin ella el objeto no se
 * puede abrir) y luego el objeto. Cada archivo deja una fila `Purge` en el registro de accesos, que no guarda datos, y sus objetos se anotan
 * en `erasure_purge_intents` dentro de la misma transacción: si el proceso cae antes de borrarlos, volver a correr el comando
 * los reintenta.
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
export type ErasureAction = 'delete' | 'anonymize' | 'cancel';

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
  /** Filas sin vínculo con la persona que coinciden con su dirección (mensajes, consultas, avisos, bajas): se redactan al aplicar. */
  unlinked: ErasureRow[];
  /** Bajas de comunicaciones que se conservan como HMAC de la dirección. */
  optOuts: number;
  /** Hasta cuándo se conserva lo que sostiene una obligación (10 años desde el último registro; el plazo definitivo lo confirma el contador). */
  retainUntil: string | null;
  objects: { private: number; public: number };
  /** Lo que impide aplicar: protecciones de la baja normal, objetos en claro heredados y clave de datos ausente. */
  blockers: string[];
  /** Protecciones de la baja normal saltadas con `--force-retain` (la ficha queda con obligaciones). */
  forced: string[];
  /** Hash del informe: es el código de confirmación. */
  hash: string;
  code: string;
}

export type EraseOutcome =
  | { kind: 'not-found' }
  | { kind: 'merged'; into: string }
  | { kind: 'already'; at: Date; retried: PurgeRetry }
  | { kind: 'dry-run'; report: ErasureReport }
  | { kind: 'blocked'; report: ErasureReport }
  | { kind: 'confirm-missing'; report: ErasureReport }
  | { kind: 'confirm-mismatch'; report: ErasureReport }
  | { kind: 'applied'; report: ErasureReport; orphans: string[] };

/** Objetos de una supresión anterior que el comando reintentó borrar. */
export interface PurgeRetry {
  done: number;
  /** `bucket:clave` de los que siguen sin borrarse. */
  pending: string[];
}

export interface EraseRequest {
  tenantSlug: string;
  personId: string;
  apply: boolean;
  confirm?: string | null;
  /** Número del pedido del titular, para el registro. */
  request?: string | null;
  /** Aplica aunque la baja normal de la ficha estaría bloqueada: la ficha queda en el modo con obligaciones. */
  forceRetain?: boolean;
}

type Tx = Pick<PrismaService['baseClient'], '$queryRaw' | '$executeRaw' | 'auditLog'>;

interface Ctx {
  tid: string;
  all: string[];
  full: string[];
  retain: string[];
}

interface Guard {
  code: string;
  message: string;
  /** Los datos del error original, para que la pantalla lo traduzca igual que la baja normal. */
  params?: Record<string, unknown>;
  detail?: unknown;
}

interface Contact {
  emails: string[];
  phones: string[];
  /** Textos que identifican a la persona (en claro y normalizados), en minúsculas, para buscarlos en la auditoría. */
  needles: string[];
}

interface ConsentRow {
  id: string;
  channel: MessageChannel;
  address: string | null;
  status: 'OptIn' | 'OptOut';
  source: string;
  at: Date;
  personId: string | null;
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

/** Dirección normalizada con la regla del canal del mensaje (la misma con que se guardan y se consultan). */
function normalizeAddressOf(channel: string, address: string | null): string | null {
  return channel === MessageChannel.Email ? normalizeEmail(address) : normalizePhone(address);
}

/** Diez años desde el último registro conservado (aproximación al plazo fiscal; el contador confirma el definitivo). */
export function retentionEnd(latest: Date): string {
  const end = new Date(latest);
  end.setUTCFullYear(end.getUTCFullYear() + 10);
  return end.toISOString().slice(0, 10);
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
    // Si una supresión anterior cayó antes de borrar los objetos, volver a correr el comando los reintenta.
    if (done) return { kind: 'already', at: done, retried: await this.purgePending(tid, req.personId) };

    let report: ErasureReport;
    try {
      report = await db.$transaction(async (tx) => this.execute(tx, req, tid), { timeout: 300_000, maxWait: 30_000 });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
      return err.outcome;
    }
    const retried = await this.purgePending(tid, req.personId);
    return { kind: 'applied', report, orphans: retried.pending };
  }

  private async alreadyErased(tid: string, personId: string): Promise<Date | null> {
    const rows = await this.prisma.baseClient.$queryRaw<{ createdAt: Date }[]>(Prisma.sql`
      SELECT "createdAt" FROM audit_logs
      WHERE "tenantId" = ${tid} AND entity = 'Person' AND "entityId" = ${personId}
        AND action = 'DELETE' AND changes ->> 'operation' = 'person.erasure'
      ORDER BY "createdAt" DESC LIMIT 1`);
    return rows[0]?.createdAt ?? null;
  }

  private async execute(tx: Tx, req: EraseRequest, tid: string): Promise<ErasureReport> {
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

    const { byPerson: obligations, latest } = await this.obligations(tx, tid, all);
    // Las mismas protecciones que la baja normal de una ficha: un tercero que depende de ella no queda sin su contraparte.
    const guards = await this.guards(tx, all);
    const guardLines = [...guards].map(([id, g]) => `${id}: ${g.code} — ${g.message}`);
    const forceRetain = req.forceRetain === true;
    const modeOf = (id: string): ErasureMode => (obligations.get(id)?.size || (forceRetain && guards.has(id)) ? 'retain' : 'full');
    const full = all.filter((id) => modeOf(id) === 'full');
    const retain = all.filter((id) => modeOf(id) === 'retain');
    const ctx: Ctx = { tid, all, full, retain };

    const keyBlockers: string[] = [];
    const rows: ErasureRow[] = [];
    const unlinked: ErasureRow[] = [];
    const add = (table: string, action: ErasureAction, count: number) => {
      if (count > 0) rows.push({ table, action, count });
    };
    const addUnlinked = (table: string, action: ErasureAction, count: number) => {
      if (count > 0) unlinked.push({ table, action, count });
    };

    // 0. Lo que identifica a la persona, antes de vaciar nada: direcciones, interesados y las filas con su dirección.
    const contact = await this.contactOf(tx, ctx);
    const addresses = [...contact.emails, ...contact.phones];
    const leadIds = await this.ids(tx, Prisma.sql`-- incluye eliminados: los interesados dados de baja también son datos de la persona
      SELECT id FROM leads WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])`);
    const linkedConversations = await this.ids(tx, Prisma.sql`
      SELECT id FROM conversations WHERE "tenantId" = ${tid} AND ("personId" = ANY(${all}::text[]) OR "leadId" = ANY(${leadIds}::text[]))`);
    const looseConversations = await this.ids(tx, Prisma.sql`
      SELECT id FROM conversations WHERE "tenantId" = ${tid} AND "personId" IS NULL AND "leadId" IS NULL
        AND address = ANY(${addresses}::text[]) AND id <> ALL(${linkedConversations}::text[])`);
    const looseInbound = await this.ids(tx, Prisma.sql`
      SELECT id FROM inbound_messages WHERE "tenantId" = ${tid} AND "personId" IS NULL AND "from" = ANY(${addresses}::text[])`);
    const consents = await this.consentsOf(tx, ctx, contact);
    const auditIds = await this.auditIds(tx, ctx, leadIds, [...linkedConversations, ...looseConversations], looseInbound, consents);

    // 1. Auditoría: lo que dijo del titular (incluidos los valores sellados) y la dirección IP y el navegador se reemplazan;
    // las filas quedan como prueba. Alcanza a toda fila de una entidad ligada a la persona, no solo a la ficha.
    add('audit_logs', 'anonymize', await this.redactAudit(tx, ctx, auditIds, contact.needles));

    // 2. Archivos cifrados y sus filas.
    const files = await this.collectFiles(tx, ctx);
    const fileIds = files.map((f) => f.id);
    const legacy = await this.legacyObjects(tx, ctx, files);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO sensitive_access_logs (id, "tenantId", resource, "subjectId", "actorType", action, outcome)
      SELECT gen_random_uuid()::text, ${tid}, 'file', x, 'Operator', 'Purge', 'Granted' FROM unnest(${fileIds}::text[]) AS x`);
    // La intención de borrar cada objeto queda registrada en esta misma transacción, antes de tocar el almacenamiento.
    for (const f of files) {
      for (const [bucket, key] of [['private', f.objectKey], ['public', f.publicKey]] as const) {
        if (!key) continue;
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO erasure_purge_intents (id, "tenantId", "personId", "fileId", bucket, "objectKey")
          VALUES (gen_random_uuid()::text, ${tid}, ${req.personId}, ${f.id}, ${bucket}, ${key})`);
      }
    }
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

    // 3. Mensajes y consultas: las de la persona, las que llegaron por sus interesados y, sin vínculo, las de su dirección.
    const convMessages = (ids: string[]) => this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM conversation_messages WHERE "tenantId" = ${tid} AND "conversationId" = ANY(${ids}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`);
    const convs = (ids: string[]) => this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM conversations WHERE "tenantId" = ${tid} AND id = ANY(${ids}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`);
    add('conversation_messages', 'delete', await convMessages(linkedConversations));
    add('conversations', 'delete', await convs(linkedConversations));
    addUnlinked('conversation_messages', 'delete', await convMessages(looseConversations));
    addUnlinked('conversations', 'delete', await convs(looseConversations));
    add('inbound_messages', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM inbound_messages WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    addUnlinked('inbound_messages', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM inbound_messages WHERE "tenantId" = ${tid} AND id = ANY(${looseInbound}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('message_outbox', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM message_outbox WHERE "tenantId" = ${tid} AND "personId" = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    // Los avisos que todavía no salieron se cancelan (ya no hay a quién escribirle); los que salieron quedan como prueba de
    // que se enviaron, sin destinatario ni variables.
    const cancelOutbox = (scope: Prisma.Sql) => this.count(tx, Prisma.sql`
      WITH u AS (UPDATE message_outbox SET status = 'Cancelled', "statusReason" = 'PERSON_ERASED', "nextAttemptAt" = NULL
        WHERE "tenantId" = ${tid} AND status IN ('Pending', 'Blocked') AND ${scope} RETURNING 1)
      SELECT count(*)::int AS n FROM u`);
    const blankOutbox = (scope: Prisma.Sql) => this.count(tx, Prisma.sql`
      WITH u AS (UPDATE message_outbox SET "to" = '[suprimido]', vars = '{}'::jsonb, error = NULL
        WHERE "tenantId" = ${tid} AND "to" <> '[suprimido]' AND ${scope} RETURNING 1)
      SELECT count(*)::int AS n FROM u`);
    const ofRetained = Prisma.sql`"personId" = ANY(${retain}::text[])`;
    const loose = Prisma.sql`("personId" IS NULL AND "to" = ANY(${addresses}::text[]))`;
    add('message_outbox', 'cancel', await cancelOutbox(ofRetained));
    add('message_outbox', 'anonymize', await blankOutbox(ofRetained));
    addUnlinked('message_outbox', 'cancel', await cancelOutbox(loose));
    addUnlinked('message_outbox', 'anonymize', await blankOutbox(loose));

    // La baja de comunicaciones se conserva solo como HMAC de la dirección: hace falta recordar ese mínimo para respetarla.
    const optOuts = await this.keepOptOuts(tx, ctx, consents, keyBlockers);
    const linkedConsentIds = consents.filter((c) => c.personId && all.includes(c.personId)).map((c) => c.id);
    const looseConsentIds = consents.filter((c) => !linkedConsentIds.includes(c.id)).map((c) => c.id);
    const delConsents = (ids: string[]) => this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM contact_consents WHERE "tenantId" = ${tid} AND id = ANY(${ids}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`);
    add('contact_consents', 'delete', await delConsents(linkedConsentIds));
    addUnlinked('contact_consents', 'delete', await delConsents(looseConsentIds));

    // 4. Interesados, con sus interacciones y visitas.
    add('lead_interactions', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM lead_interactions WHERE "tenantId" = ${tid} AND "leadId" = ANY(${leadIds}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('lead_visits', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM lead_visits WHERE "tenantId" = ${tid} AND "leadId" = ANY(${leadIds}::text[]) RETURNING 1)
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
    add('portal_access_reviews', 'delete', await this.count(tx, Prisma.sql`
      WITH d AS (DELETE FROM portal_access_reviews WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[]) RETURNING 1)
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
    // Con obligaciones las notas del perfil y de las cotizaciones se vacían: son texto libre sobre la persona.
    add('provider_profiles', 'anonymize', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la baja del perfil de proveedor no borra sus notas
      WITH u AS (UPDATE provider_profiles SET notes = NULL WHERE "tenantId" = ${tid} AND "personId" = ANY(${retain}::text[]) AND notes IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
    add('ticket_quotes', 'anonymize', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la baja de la cotización no borra sus notas
      WITH u AS (UPDATE ticket_quotes SET notes = NULL WHERE "tenantId" = ${tid} AND "providerId" = ANY(${retain}::text[]) AND notes IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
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
    // Las llaves se sueltan por la clave foránea, pero el nombre de quien las tuvo quedaba escrito.
    add('key_sets', 'anonymize', await this.count(tx, Prisma.sql`
      WITH u AS (UPDATE key_sets SET "holderName" = NULL WHERE "tenantId" = ${tid} AND "holderPersonId" = ANY(${full}::text[]) AND "holderName" IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM u`));
    add('key_movements', 'anonymize', await this.count(tx, Prisma.sql`
      WITH u AS (UPDATE key_movements SET "holderName" = NULL WHERE "tenantId" = ${tid} AND "holderPersonId" = ANY(${full}::text[]) AND "holderName" IS NOT NULL RETURNING 1)
      SELECT count(*)::int AS n FROM u`));

    // 8. La ficha. Con obligaciones queda el nombre y el documento que figuran en lo conservado y se vacía el resto,
    // salvo los índices ciegos del documento, que se conservan: con ellos un alta o una unión con ese CUIT o DNI sigue
    // rechazándose como identidad suprimida. Queda eliminada, marcada como suprimida y fuera de toda lista.
    add('persons', 'delete', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      WITH d AS (DELETE FROM persons WHERE "tenantId" = ${tid} AND id = ANY(${full}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM d`));
    add('persons', 'anonymize', await this.count(tx, Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      WITH u AS (UPDATE persons SET email = NULL, phone = NULL, phone2 = NULL, address = NULL, "maritalStatus" = NULL,
          nationality = NULL, notes = NULL, "externalRef" = NULL, ${ERASED_DEPRECATED_BANK_COLUMNS},
          "isActive" = false, "deletedAt" = COALESCE("deletedAt", now()), "erasedAt" = now()
        WHERE "tenantId" = ${tid} AND id = ANY(${retain}::text[]) RETURNING 1)
      SELECT count(*)::int AS n FROM u`));

    const kept: ErasureKept[] = [];
    const keptByTable = new Map<string, number>();
    for (const tables of obligations.values()) for (const [table, n] of tables) keptByTable.set(table, (keptByTable.get(table) ?? 0) + n);
    for (const [table, count] of [...keptByTable].sort(([a], [b]) => a.localeCompare(b))) {
      kept.push({ table, count, reason: RETENTION_REASON[table] ?? 'obligación de conservación' });
    }

    const byTable = (a: ErasureRow, b: ErasureRow) => a.table.localeCompare(b.table) || a.action.localeCompare(b.action);
    rows.sort(byTable);
    unlinked.sort(byTable);
    const blockers = [...(forceRetain ? [] : guardLines), ...legacy, ...keyBlockers];
    const retainUntil = retain.length > 0 && latest ? retentionEnd(latest) : null;
    const body = {
      tenant: req.tenantSlug,
      persons: all.map((id) => ({ id, mode: modeOf(id) })),
      rows,
      kept,
      unlinked,
      optOuts,
      retainUntil,
      objects: { private: files.length, public: files.filter((f) => f.publicKey).length },
      blockers,
      forced: forceRetain ? guardLines : [],
    };
    const hash = reportHash(body);
    const report: ErasureReport = { ...body, hash, code: hash.slice(0, 16) };

    if (!req.apply) throw new Rollback({ kind: 'dry-run', report });
    if (!req.confirm) throw new Rollback({ kind: 'confirm-missing', report });
    if (req.confirm !== report.code) throw new Rollback({ kind: 'confirm-mismatch', report });
    if (report.blockers.length > 0) throw new Rollback({ kind: 'blocked', report });

    // Sin nombre ni documento: el número de pedido, las cantidades y hasta cuándo se conserva lo retenido.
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
          unlinked: report.unlinked,
          optOuts: report.optOuts,
          retainUntil: report.retainUntil,
          forced: report.forced.length,
          objects: report.objects,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return report;
  }


  /**
   * Cuántas filas conservadas sostienen una obligación, por persona y tabla (vacío: la persona se borra entera), y la fecha
   * del último registro conservado, de donde sale hasta cuándo se conserva.
   */
  private async obligations(tx: Tx, tid: string, ids: string[]): Promise<{ byPerson: Map<string, Map<string, number>>; latest: Date | null }> {
    const rows = await tx.$queryRaw<{ pid: string; t: string; n: number; last: Date | null }[]>(Prisma.sql`
      -- incluye eliminados: una obligación de conservación no desaparece por una baja lógica
      SELECT pid, t, count(*)::int AS n, max(d) AS last FROM (
        SELECT cp."personId" AS pid, 'contract_persons' AS t, c."endDate"::timestamp AS d FROM contract_persons cp JOIN contracts c ON c.id = cp."contractId" WHERE cp."tenantId" = ${tid}
        UNION ALL SELECT "personId", 'contract_lessors', "createdAt"::timestamp FROM contract_lessors WHERE "tenantId" = ${tid}
        UNION ALL SELECT "payeePersonId", 'contract_lessors', "createdAt"::timestamp FROM contract_lessors WHERE "tenantId" = ${tid} AND "payeePersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'owner_ledger_entries', date::timestamp FROM owner_ledger_entries WHERE "tenantId" = ${tid}
        UNION ALL SELECT "personId", 'owner_statements', "createdAt"::timestamp FROM owner_statements WHERE "tenantId" = ${tid}
        UNION ALL SELECT "ownerId", 'owner_rendiciones', "createdAt"::timestamp FROM owner_rendiciones WHERE "tenantId" = ${tid}
        UNION ALL SELECT "payerPersonId", 'fees', "createdAt"::timestamp FROM fees WHERE "tenantId" = ${tid}
        UNION ALL SELECT "personId", 'staff_commissions', "createdAt"::timestamp FROM staff_commissions WHERE "tenantId" = ${tid} AND "personId" IS NOT NULL
        UNION ALL SELECT "fromLessorId", 'compensations', "createdAt"::timestamp FROM compensations WHERE "tenantId" = ${tid}
        UNION ALL SELECT "toLessorId", 'compensations', "createdAt"::timestamp FROM compensations WHERE "tenantId" = ${tid}
        UNION ALL SELECT "lessorPersonId", 'pending_charges', "createdAt"::timestamp FROM pending_charges WHERE "tenantId" = ${tid} AND "lessorPersonId" IS NOT NULL
        UNION ALL SELECT "counterpartyId", 'cash_movements', date::timestamp FROM cash_movements WHERE "tenantId" = ${tid} AND "counterpartyId" IS NOT NULL
        UNION ALL SELECT "heldByPersonId", 'contract_deposits', "createdAt"::timestamp FROM contract_deposits WHERE "tenantId" = ${tid} AND "heldByPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'sales_parties', "createdAt"::timestamp FROM sales_parties WHERE "tenantId" = ${tid}
        UNION ALL SELECT "holderPersonId", 'sales_deposits', "createdAt"::timestamp FROM sales_deposits WHERE "tenantId" = ${tid} AND "holderPersonId" IS NOT NULL
        UNION ALL SELECT "payerPersonId", 'sales_deposits', "createdAt"::timestamp FROM sales_deposits WHERE "tenantId" = ${tid} AND "payerPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'lessor_invoice_jobs', "createdAt"::timestamp FROM lessor_invoice_jobs WHERE "tenantId" = ${tid}
        UNION ALL SELECT "ownerPersonId", 'financial_accounts', "createdAt"::timestamp FROM financial_accounts WHERE "tenantId" = ${tid} AND "ownerPersonId" IS NOT NULL
        UNION ALL SELECT "personId", 'arca_issuers', "createdAt"::timestamp FROM arca_issuers WHERE "tenantId" = ${tid} AND "personId" IS NOT NULL
      ) o WHERE pid = ANY(${ids}::text[]) GROUP BY pid, t`);
    const byPerson = new Map<string, Map<string, number>>();
    let latest: Date | null = null;
    for (const r of rows) {
      const m = byPerson.get(r.pid) ?? new Map<string, number>();
      m.set(r.t, (m.get(r.t) ?? 0) + r.n);
      byPerson.set(r.pid, m);
      if (r.last && (!latest || r.last > latest)) latest = r.last;
    }
    return { byPerson, latest };
  }

  /** Las protecciones de la baja normal de una ficha, por persona (la primera que salta). */
  private async guards(tx: Tx, ids: string[]): Promise<Map<string, Guard>> {
    const out = new Map<string, Guard>();
    for (const id of ids) {
      try {
        await assertPersonRemovable(tx, id);
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        const body = err.getResponse() as { error?: string; message?: string; params?: Record<string, unknown>; detail?: unknown };
        out.set(id, { code: body.error ?? 'PERSON_NOT_REMOVABLE', message: body.message ?? err.message, params: body.params, detail: body.detail });
      }
    }
    return out;
  }

  /** Las direcciones de la persona (ficha, acceso al portal y enlaces), ya normalizadas, y lo que la nombra en la auditoría. */
  private async contactOf(tx: Tx, ctx: Ctx): Promise<Contact> {
    const { tid, all } = ctx;
    const people = await tx.$queryRaw<{ email: string | null; phone: string | null; phone2: string | null }[]>(Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      SELECT email, phone, phone2 FROM persons WHERE "tenantId" = ${tid} AND id = ANY(${all}::text[])`);
    const logins = await tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`
      SELECT "loginEmail" AS v FROM inquilino_credentials WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
      UNION ALL SELECT email FROM access_links WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])`);
    const raw = [...people.flatMap((p) => [p.email, p.phone, p.phone2]), ...logins.map((l) => l.v)].filter((v): v is string => !!v?.trim());
    const emails = new Set<string>();
    const phones = new Set<string>();
    for (const value of raw) {
      const email = normalizeEmail(value);
      const phone = normalizePhone(value);
      if (email) emails.add(email);
      else if (phone) phones.add(phone);
    }
    const needles = new Set<string>([...emails, ...phones]);
    for (const value of raw) if (value.trim().length >= 5) needles.add(value.trim().toLowerCase());
    return { emails: [...emails].sort(byCode), phones: [...phones].sort(byCode), needles: [...needles].sort(byCode) };
  }

  private async ids(tx: Tx, query: Prisma.Sql): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>(query);
    return rows.map((r) => r.id);
  }

  /** Las altas y bajas de la persona y las de sus direcciones sin vínculo, de la más nueva a la más vieja. */
  private async consentsOf(tx: Tx, ctx: Ctx, contact: Contact): Promise<ConsentRow[]> {
    const { tid, all } = ctx;
    const addresses = [...contact.emails, ...contact.phones];
    const linked = await tx.$queryRaw<ConsentRow[]>(Prisma.sql`
      SELECT id, channel::text AS channel, address, status::text AS status, source::text AS source, "at", "personId"
      FROM contact_consents WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])`);
    const own = new Set(addresses);
    for (const row of linked) {
      const normalized = normalizeAddressOf(row.channel, row.address);
      if (normalized) own.add(normalized);
    }
    const loose = await tx.$queryRaw<ConsentRow[]>(Prisma.sql`
      SELECT id, channel::text AS channel, address, status::text AS status, source::text AS source, "at", "personId"
      FROM contact_consents WHERE "tenantId" = ${tid} AND "personId" IS NULL
        AND address = ANY(${[...own]}::text[])`);
    return [...linked, ...loose].sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id));
  }

  /**
   * Conserva la baja de comunicaciones: por cada dirección cuyo último registro es una baja se guarda una fila con el HMAC de la
   * dirección normalizada y sin persona ni nota. Las altas y los registros reemplazados se borran después. Devuelve cuántas
   * bajas quedan guardadas; sin clave de datos no se puede hacer y lo informa como bloqueo.
   */
  private async keepOptOuts(tx: Tx, ctx: Ctx, consents: ConsentRow[], blockers: string[]): Promise<number> {
    const { tid, all } = ctx;
    // El último registro por canal y dirección: la persona pudo volver a dar el alta después de una baja.
    const latestOf = new Map<string, { channel: MessageChannel; address: string; row: ConsentRow }>();
    const addresses = new Map<MessageChannel, Set<string>>();
    for (const row of consents) {
      const address = normalizeAddressOf(row.channel, row.address);
      if (address) {
        const set = addresses.get(row.channel) ?? new Set<string>();
        set.add(address);
        addresses.set(row.channel, set);
      }
    }
    // Una fila de la ficha sin dirección propia (baja registrada en la ficha) vale para todas las direcciones del canal.
    const contacts = await tx.$queryRaw<{ email: string | null; phone: string | null; phone2: string | null }[]>(Prisma.sql`
      -- incluye eliminados: la ficha puede estar dada de baja
      SELECT email, phone, phone2 FROM persons WHERE "tenantId" = ${tid} AND id = ANY(${all}::text[])`);
    for (const p of contacts) {
      const email = normalizeEmail(p.email);
      if (email) addresses.set(MessageChannel.Email, (addresses.get(MessageChannel.Email) ?? new Set<string>()).add(email));
      for (const v of [p.phone, p.phone2]) {
        const phone = normalizePhone(v);
        if (phone) addresses.set(MessageChannel.WhatsApp, (addresses.get(MessageChannel.WhatsApp) ?? new Set<string>()).add(phone));
      }
    }
    for (const [channel, set] of addresses) {
      for (const address of set) {
        const applies = consents.filter((c) => c.channel === channel && (normalizeAddressOf(c.channel, c.address) === address || (c.address === null && c.personId && all.includes(c.personId))));
        const row = applies[0];
        if (row?.status === 'OptOut') latestOf.set(`${channel}:${address}`, { channel, address, row });
      }
    }
    if (latestOf.size === 0) return 0;
    if (!optOutKeyReady()) {
      blockers.push('La clave maestra de datos no está lista: no se puede guardar la baja de comunicaciones como HMAC de la dirección.');
      return latestOf.size;
    }
    const version = await tenantIndexVersion(tx, tid);
    for (const { channel, address, row } of latestOf.values()) {
      const hashed = optOutAddressHash(tid, version, channel, address);
      if (!hashed) {
        blockers.push('No se pudo calcular el HMAC de una baja de comunicaciones: se interrumpe para no perderla.');
        return latestOf.size;
      }
      await tx.$executeRaw(Prisma.sql`
        WITH i AS (
          INSERT INTO contact_consents (id, "tenantId", "personId", channel, address, status, source, note, "at")
          SELECT gen_random_uuid()::text, ${tid}, NULL, ${channel}::"MessageChannel", ${hashed}, 'OptOut'::"ConsentStatus",
                 ${row.source}::"ConsentSource", NULL, ${row.at}
          WHERE NOT EXISTS (SELECT 1 FROM contact_consents WHERE "tenantId" = ${tid} AND channel = ${channel}::"MessageChannel" AND address = ${hashed} AND status = 'OptOut')
          RETURNING 1)
        SELECT count(*) FROM i`);
    }
    return latestOf.size;
  }

  /** Los ids de toda fila ligada a la persona: la auditoría de cualquiera de ellas nombra al titular. */
  private async auditIds(tx: Tx, ctx: Ctx, leadIds: string[], conversationIds: string[], inboundIds: string[], consents: ConsentRow[]): Promise<string[]> {
    const { tid, all } = ctx;
    const consentIds = consents.map((c) => c.id);
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      -- incluye eliminados: la auditoría de lo dado de baja también nombra a la persona
      SELECT DISTINCT id FROM (
        SELECT x AS id FROM unnest(${all}::text[]) AS x
        UNION ALL SELECT x FROM unnest(${leadIds}::text[]) AS x
        UNION ALL SELECT x FROM unnest(${conversationIds}::text[]) AS x
        UNION ALL SELECT x FROM unnest(${inboundIds}::text[]) AS x
        UNION ALL SELECT x FROM unnest(${consentIds}::text[]) AS x
        UNION ALL SELECT id FROM lead_interactions WHERE "tenantId" = ${tid} AND "leadId" = ANY(${leadIds}::text[])
        UNION ALL SELECT id FROM lead_visits WHERE "tenantId" = ${tid} AND "leadId" = ANY(${leadIds}::text[])
        UNION ALL SELECT id FROM provider_profiles WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM inquilino_credentials WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM portal_invitations WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM access_links WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM key_sets WHERE "tenantId" = ${tid} AND "holderPersonId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM key_movements WHERE "tenantId" = ${tid} AND "holderPersonId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM person_bank_accounts WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM person_documents WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM person_role_assignments WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM powers_of_attorney WHERE "tenantId" = ${tid} AND ("principalId" = ANY(${all}::text[]) OR "agentId" = ANY(${all}::text[]))
        UNION ALL SELECT id FROM property_ownerships WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM tenant_scores WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM ticket_comments WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM ticket_quotes WHERE "tenantId" = ${tid} AND "providerId" = ANY(${all}::text[])
        UNION ALL SELECT id FROM message_outbox WHERE "tenantId" = ${tid} AND "personId" = ANY(${all}::text[])
      ) s`);
    return rows.map((r) => r.id);
  }

  /**
   * Reemplaza `changes` de toda fila de auditoría que nombra a la persona (los valores sellados incluidos) y vacía la dirección
   * IP y el navegador de esas filas: las de una entidad ligada a ella (interesados, credencial, perfil de proveedor, llaves,
   * cuentas, documentos, roles, poderes, titularidades, mensajes), las de rutas anidadas bajo la persona, las acciones que hizo
   * ella misma en el portal y las que tienen su correo o teléfono escrito en el contenido.
   */
  private async redactAudit(tx: Tx, ctx: Ctx, ids: string[], needles: string[]): Promise<number> {
    const redacted = '{"redacted": true}';
    return this.count(
      tx,
      Prisma.sql`
      WITH u AS (UPDATE audit_logs SET changes = ${redacted}::jsonb, "ipAddress" = NULL, "userAgent" = NULL
        WHERE "tenantId" = ${ctx.tid}
          AND (changes IS DISTINCT FROM ${redacted}::jsonb OR "ipAddress" IS NOT NULL OR "userAgent" IS NOT NULL)
          AND (
            "entityId" = ANY(${ids}::text[])
            OR changes ->> 'personId' = ANY(${ctx.all}::text[])
            OR changes ->> 'actorPersonId' = ANY(${ctx.all}::text[])
            OR changes -> 'parent' ->> 'id' = ANY(${ids}::text[])
            OR changes -> 'metadata' ->> 'personId' = ANY(${ctx.all}::text[])
            OR EXISTS (SELECT 1 FROM unnest(${needles}::text[]) AS n WHERE position(n IN lower(changes::text)) > 0))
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
      -- incluye eliminados: un documento eliminado conserva su objeto en claro y también impide aplicar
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


  /**
   * Borra del almacenamiento los objetos que quedaron anotados y todavía no se borraron (de esta supresión o de una anterior
   * que cayó antes de terminar). Los que no se pudieron borrar se informan por `bucket:clave` (sin datos personales).
   */
  private async purgePending(tid: string, personId: string): Promise<PurgeRetry> {
    const db = this.prisma.baseClient;
    const pending = await db.$queryRaw<{ id: string; bucket: string; objectKey: string }[]>(Prisma.sql`
      SELECT id, bucket, "objectKey" FROM erasure_purge_intents
      WHERE "tenantId" = ${tid} AND "personId" = ${personId} AND "doneAt" IS NULL ORDER BY "createdAt", id`);
    const left: string[] = [];
    let done = 0;
    for (const intent of pending) {
      try {
        await this.storage.delete(intent.bucket as 'private' | 'public', intent.objectKey);
        await db.$executeRaw(Prisma.sql`UPDATE erasure_purge_intents SET "doneAt" = now(), attempts = attempts + 1 WHERE id = ${intent.id}`);
        done++;
      } catch (err) {
        this.logger.error(`No se pudo borrar un objeto ${intent.bucket} de la supresión ${intent.id}: ${(err as Error).name}`);
        await db.$executeRaw(Prisma.sql`UPDATE erasure_purge_intents SET attempts = attempts + 1 WHERE id = ${intent.id}`);
        left.push(`${intent.bucket}:${intent.objectKey}`);
      }
    }
    return { done, pending: left };
  }
}
