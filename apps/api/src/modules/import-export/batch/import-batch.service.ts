import { byId } from '../../../common/compare';
import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ReadPolicyService } from '../../../common/read-policy/read-policy.service';
import {
  canReadResource,
  ImportBatchRequestSchema,
  IMPORT_ERROR_CODES,
  ImportBatchRowsQuerySchema,
  ImportBatchStatus,
  ImportEntity,
  ImportRowAction,
} from '@realfy/shared';
import type { ImportBatchCounts, ImportRowErrorDetail } from '@realfy/shared';
import type { ZodError } from 'zod';
import { PiiService } from '../../../common/pii/pii.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { TenantContextService } from '../../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../../common/validation/zod';
import { OperationalDefaultsService } from '../../tenants/operational-defaults.service';
import { ServiceBillsService } from '../../services/service-bills.service';
import { lockContract } from '../../contracts/contract-editable-fields';
import { lockPropertyRow } from '../../properties/property-lock';
import { contractImporter } from './contract.importer';
import { personImporter } from './person.importer';
import { propertyImporter } from './property.importer';
import { chargeRuleImporter, serviceImporter } from './service.importer';
import { buildCsv, type TabularColumn } from '../../../common/export/tabular';
import { AuditService } from '../../../common/audit/audit.service';
import { Db, EntityImporter, ImportContext, ImportRowError, ImportRowNotice, rawExternalRef } from './import-types';

/** Registro de importadores por entidad: esquema de la fila y upsert por referencia externa. */
export const ENTITY_IMPORTERS: readonly EntityImporter[] = [
  personImporter,
  propertyImporter,
  contractImporter,
  serviceImporter,
  chargeRuleImporter,
];

interface WorkItem {
  importer: EntityImporter;
  rowNumber: number;
  raw: unknown;
  externalRef: string | null;
}

export interface RowResult {
  entity: ImportEntity;
  externalRef: string | null;
  rowNumber: number;
  action: ImportRowAction;
  entityId: string | null;
  errors: ImportRowErrorDetail[] | null;
  /** Lo que la fila hizo y conviene saber sin ser un error (una entrega deducida); va solo en la respuesta del lote. */
  notices?: ImportRowNotice[];
}

const ROWS_CSV_COLUMNS: TabularColumn[] = [
  { header: 'Entidad', key: 'entity' },
  { header: 'Fila', key: 'rowNumber' },
  { header: 'Referencia externa', key: 'externalRef' },
  { header: 'Acción', key: 'action' },
  { header: 'Código', key: 'code' },
  { header: 'Campo', key: 'field' },
  { header: 'Mensaje', key: 'message' },
];

/** Evita que una planilla interprete como fórmula un texto que viene del sistema anterior. */
const safeCell = (v: string | null | undefined): string => (v && /^[=+\-@]/.test(v) ? `'${v}` : (v ?? ''));

/** Una línea por error (o una por fila sin errores): lo que se baja para corregir el origen. */
export function rowsToCsv(
  rows: Array<{ entity: string; rowNumber: number; externalRef: string | null; action: string; errors: unknown }>,
): string {
  const lines = rows.flatMap((r) => {
    const base = { entity: r.entity, rowNumber: r.rowNumber, externalRef: safeCell(r.externalRef), action: r.action };
    const errors = Array.isArray(r.errors) ? (r.errors as ImportRowErrorDetail[]) : [];
    if (errors.length === 0) return [{ ...base, code: '', field: '', message: '' }];
    return errors.map((e) => ({ ...base, code: e.code, field: e.field ?? '', message: safeCell(e.message) }));
  });
  return buildCsv(lines, ROWS_CSV_COLUMNS);
}

/** Corta la transacción única (ensayo o todo-o-nada) sin que sea un fallo del lote. */
class RollbackBatch extends Error {}

const TX_OPTIONS = { timeout: 10 * 60 * 1000, maxWait: 30 * 1000 };

/** Errores de esquema de una fila: `VALIDATION_ERROR`, salvo los que el esquema marca con su propio código estable. */
export function toValidationDetails(error: ZodError): ImportRowErrorDetail[] {
  return error.issues.map((i) => {
    const custom = (i as { params?: { code?: string } }).params?.code;
    const code = IMPORT_ERROR_CODES.find((c) => c === custom) ?? 'VALIDATION_ERROR';
    return { code, message: i.message, ...(i.path.length ? { field: i.path.join('.') } : {}) };
  });
}

/** Pasa un error cualquiera a los detalles que se guardan en el registro de la fila. */
export function toRowErrors(err: unknown): ImportRowErrorDetail[] {
  if (err instanceof ImportRowError) return err.details;
  const e = err as { code?: string; message?: string; meta?: { target?: unknown } };
  if (e?.code === 'P2002') {
    const target = Array.isArray(e.meta?.target) ? e.meta!.target.join(', ') : String(e.meta?.target ?? '');
    return [{ code: 'DUPLICATE_KEY', message: `Another record already uses a unique value (${target})` }];
  }
  return [{ code: 'INTERNAL_ERROR', message: e?.message ?? 'Unexpected error' }];
}

/**
 * Ordena el trabajo: personas, propiedades (los edificios antes que sus
 * unidades), contratos, servicios y reglas de traslado (que referencian a los
 * dos anteriores).
 */
export function buildWorkItems(body: {
  persons: unknown[];
  properties: unknown[];
  contracts: unknown[];
  services?: unknown[];
  chargeRules?: unknown[];
}): WorkItem[] {
  const items = (importer: EntityImporter, rows: unknown[]): WorkItem[] =>
    rows.map((raw, i) => ({
      importer,
      rowNumber: i + 1,
      raw,
      externalRef: (importer.refOf ?? rawExternalRef)(raw),
    }));

  const hasParent = (w: WorkItem) => !!(w.raw as { parentExternalRef?: unknown } | null)?.parentExternalRef;
  const properties = items(propertyImporter, body.properties);
  return [
    ...items(personImporter, body.persons),
    ...properties.filter((w) => !hasParent(w)),
    ...properties.filter(hasParent),
    ...items(contractImporter, body.contracts),
    ...items(serviceImporter, body.services ?? []),
    ...items(chargeRuleImporter, body.chargeRules ?? []),
  ];
}

export function countResults(results: RowResult[]): ImportBatchCounts {
  const byEntity: Record<string, Record<string, number>> = {};
  for (const r of results) {
    const e = (byEntity[r.entity] ??= { Creado: 0, Actualizado: 0, SinCambios: 0, Error: 0 });
    e[r.action]++;
  }
  return {
    total: results.length,
    errors: results.filter((r) => r.action === ImportRowAction.Error).length,
    byEntity,
  };
}

@Injectable()
export class ImportBatchService {
  private readonly logger = new Logger(ImportBatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly operationalDefaults: OperationalDefaultsService,
    private readonly bills: ServiceBillsService,
    private readonly audit: AuditService,
    private readonly pii: PiiService = new PiiService(),
    @Optional() private readonly readPolicy?: ReadPolicyService,
  ) {}

  private tenantId(): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) throw new ForbiddenException({ error: 'TENANT_REQUIRED', message: 'No tenant in context' });
    return tenantId;
  }

  /** Si quien importa puede leer los documentos (DNI y CUIT) según la política de lectura de la inmobiliaria. */
  private async canReadDocuments(tenantId: string): Promise<boolean> {
    if (!this.readPolicy) return true;
    const policy = await this.readPolicy.getPolicy(tenantId);
    return canReadResource(policy, 'persons.document', this.tenantContext.getUserRoles());
  }

  /** Valida y ejecuta (o ensaya) un lote; devuelve el lote con el registro de cada fila. */
  async run(body: unknown) {
    const request = parseOrThrow(ImportBatchRequestSchema, body, 'Invalid import batch');
    const tenantId = this.tenantId();
    const defaults = await this.operationalDefaults.get(tenantId);
    const batch = await this.prisma.client.importBatch.create({
      data: {
        tenantId,
        kind: request.kind,
        status: request.dryRun ? ImportBatchStatus.Validando : ImportBatchStatus.Ejecutando,
        dryRun: request.dryRun,
        atomic: request.atomic,
        createdById: this.tenantContext.getUserId() ?? null,
      },
    });

    const ctx: ImportContext = {
      tenantId,
      batchId: batch.id,
      dryRun: request.dryRun,
      audit: this.audit,
      pii: this.pii,
      canReadDocuments: await this.canReadDocuments(tenantId),
      linkByIdentity: request.linkByIdentity,
      defaults,
      reallocateService: (db, serviceId, from) => this.bills.reallocateService(db, serviceId, from),
    };

    const items = buildWorkItems(request);
    try {
      const results =
        request.dryRun || request.atomic
          ? await this.runInOneTransaction(ctx, items, request.dryRun)
          : await this.runPerRow(ctx, items);
      const counts = countResults(results);
      const status = request.dryRun
        ? ImportBatchStatus.Validado
        : request.atomic && counts.errors > 0
          ? ImportBatchStatus.Fallido
          : ImportBatchStatus.Completado;

      await this.persistRows(tenantId, batch.id, results);
      const finished = await this.prisma.client.importBatch.update({
        where: { id: batch.id },
        data: { status, counts: counts as any, finishedAt: new Date() },
      });
      this.logger.log(
        `Import batch ${batch.id}: dryRun=${request.dryRun} atomic=${request.atomic} status=${status} rows=${counts.total} errors=${counts.errors}`,
      );
      return { ...finished, rows: results };
    } catch (err) {
      await this.prisma.client.importBatch.update({
        where: { id: batch.id },
        data: { status: ImportBatchStatus.Fallido, finishedAt: new Date() },
      });
      throw err;
    }
  }

  /** Aplica una fila: valida con el esquema de su entidad y hace el upsert. Lanza ImportRowError. */
  private async applyRow(db: Db, ctx: ImportContext, item: WorkItem, seen: Set<string>): Promise<RowResult> {
    const base = { entity: item.importer.entity, externalRef: item.externalRef, rowNumber: item.rowNumber };
    const parsed = item.importer.schema.safeParse(item.raw);
    if (!parsed.success) {
      throw ImportRowError.fromDetails(toValidationDetails(parsed.error));
    }
    const rowKey = item.importer.keyOf ? item.importer.keyOf(parsed.data) : parsed.data.externalRef;
    const key = `${item.importer.entity}:${rowKey}`;
    if (seen.has(key)) {
      throw new ImportRowError(
        'DUPLICATE_IN_BATCH',
        `${item.importer.keyOf ? 'Row' : 'externalRef'} "${rowKey}" appears more than once in the batch`,
        item.importer.keyOf ? undefined : 'externalRef',
        { kind: item.importer.keyOf ? 'row' : 'externalRef', key: rowKey },
      );
    }
    const outcome = await item.importer.upsert(db, ctx, parsed.data);
    seen.add(key);
    return {
      ...base,
      action: outcome.action as ImportRowAction,
      entityId: outcome.entityId,
      errors: null,
      ...(outcome.notices?.length ? { notices: outcome.notices } : {}),
    };
  }

  private failed(item: WorkItem, err: unknown): RowResult {
    return {
      entity: item.importer.entity,
      externalRef: item.externalRef,
      rowNumber: item.rowNumber,
      action: ImportRowAction.Error,
      entityId: null,
      errors: toRowErrors(err),
    };
  }

  /** Una transacción por fila: un error sólo deshace esa fila. */
  private async runPerRow(ctx: ImportContext, items: WorkItem[]): Promise<RowResult[]> {
    const seen = new Set<string>();
    const results: RowResult[] = [];
    for (const item of items) {
      try {
        results.push(await this.prisma.client.$transaction((tx: Db) => this.applyRow(tx, ctx, item, seen), TX_OPTIONS));
      } catch (err) {
        results.push(this.failed(item, err));
      }
    }
    return results;
  }

  /**
   * En una sola transacción el lote retiene lo que toca hasta el final: para no cruzarse con otras operaciones (una
   * prórroga, una entrega, un PATCH) toma desde el principio, en el orden único del módulo, TODOS los contratos que ya
   * existen (ordenados por id) y después las propiedades que nombra (ordenadas por id). Así no retiene la propiedad
   * de una fila mientras espera el contrato de la siguiente.
   */
  private async lockBatchTargets(tx: Db, tenantId: string, items: WorkItem[]): Promise<void> {
    const contractRefs = new Set<string>();
    const propertyRefs = new Set<string>();
    for (const item of items) {
      const raw = (item.raw ?? {}) as { externalRef?: unknown; propertyExternalRef?: unknown };
      if (item.importer.entity === ImportEntity.Contrato) {
        if (typeof raw.externalRef === 'string') contractRefs.add(raw.externalRef);
        if (typeof raw.propertyExternalRef === 'string') propertyRefs.add(raw.propertyExternalRef);
      } else if (item.importer.entity === ImportEntity.Propiedad && typeof raw.externalRef === 'string') {
        propertyRefs.add(raw.externalRef);
      }
    }
    if (contractRefs.size > 0) {
      const contracts: { id: string }[] = await tx.contract.findMany({
        where: { tenantId, externalRef: { in: [...contractRefs] } },
        select: { id: true },
      });
      for (const c of contracts.sort(byId)) await lockContract(tx, tenantId, c.id);
    }
    if (propertyRefs.size > 0) {
      const properties: { id: string }[] = await tx.property.findMany({
        where: { tenantId, externalRef: { in: [...propertyRefs] } },
        select: { id: true },
      });
      for (const p of properties.sort(byId)) await lockPropertyRow(tx, p.id);
    }
  }

  /**
   * Todo en una transacción, con un punto de guarda por fila para seguir tras un
   * error. Se deshace entera en el ensayo y cuando, siendo todo-o-nada, alguna fila falla.
   */
  private async runInOneTransaction(ctx: ImportContext, items: WorkItem[], dryRun: boolean): Promise<RowResult[]> {
    const results: RowResult[] = [];
    try {
      await this.prisma.client.$transaction(async (tx: Db) => {
        // Un ensayo no retiene nada (se deshace al final) ni puede esperar un bloqueo: solo el lote real toma los contratos.
        if (!dryRun) await this.lockBatchTargets(tx, ctx.tenantId, items);
        const seen = new Set<string>();
        for (const item of items) {
          await tx.$executeRawUnsafe('SAVEPOINT import_row');
          try {
            results.push(await this.applyRow(tx, ctx, item, seen));
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT import_row');
          } catch (err) {
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT import_row');
            results.push(this.failed(item, err));
          }
        }
        if (dryRun || results.some((r) => r.action === ImportRowAction.Error)) throw new RollbackBatch();
      }, TX_OPTIONS);
    } catch (err) {
      if (!(err instanceof RollbackBatch)) throw err;
    }
    return results;
  }

  private async persistRows(tenantId: string, batchId: string, results: RowResult[]) {
    const CHUNK = 500;
    for (let i = 0; i < results.length; i += CHUNK) {
      await this.prisma.client.importRowLog.createMany({
        data: results.slice(i, i + CHUNK).map((r) => ({
          tenantId,
          batchId,
          entity: r.entity,
          externalRef: r.externalRef,
          rowNumber: r.rowNumber,
          action: r.action,
          entityId: r.entityId,
          errors: (r.errors ?? undefined) as any,
          notices: (r.notices ?? undefined) as any,
        })),
      });
    }
  }

  // ─── Consulta ───────────────────────────────────────

  async list(limit = 50) {
    return this.prisma.client.importBatch.findMany({
      where: { tenantId: this.tenantId() },
      orderBy: { startedAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
  }

  async findOne(id: string) {
    const batch = await this.prisma.client.importBatch.findFirst({ where: { id, tenantId: this.tenantId() } });
    if (!batch) throw new NotFoundException({ error: 'IMPORT_BATCH_NOT_FOUND', message: 'Import batch not found' });
    return batch;
  }

  async rows(id: string, query: unknown, page: { limit?: number; offset?: number } = {}) {
    await this.findOne(id);
    const filters = parseOrThrow(ImportBatchRowsQuerySchema, query, 'Invalid rows filter');
    const where = this.rowsWhere(id, filters);
    const [data, total] = await Promise.all([
      this.prisma.client.importRowLog.findMany({
        where,
        orderBy: [{ entity: 'asc' }, { rowNumber: 'asc' }],
        take: Math.min(Math.max(page.limit ?? 500, 1), 5000),
        skip: Math.max(page.offset ?? 0, 0),
      }),
      this.prisma.client.importRowLog.count({ where }),
    ]);
    return { data, total };
  }

  /** La pantalla y la descarga filtran igual. */
  private rowsWhere(batchId: string, { action, entity }: { action?: ImportRowAction[]; entity?: ImportEntity }) {
    return { batchId, tenantId: this.tenantId(), ...(action && { action: { in: action } }), ...(entity && { entity }) };
  }

  /** Las filas del lote (filtradas) como CSV para descargar. */
  async rowsCsv(id: string, query: unknown): Promise<{ buffer: Buffer; fileName: string }> {
    await this.findOne(id);
    const filters = parseOrThrow(ImportBatchRowsQuerySchema, query, 'Invalid rows filter');
    const rows = await this.prisma.client.importRowLog.findMany({
      where: this.rowsWhere(id, filters),
      orderBy: [{ entity: 'asc' }, { rowNumber: 'asc' }],
    });
    const suffix = filters.action ? `-${filters.action.join('-').toLowerCase()}` : '';
    return {
      buffer: Buffer.from(rowsToCsv(rows), 'utf-8'),
      fileName: `importacion-${id.slice(0, 8)}${suffix}.csv`,
    };
  }
}
