import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { TenantIsolationError } from '../../common/tenant/tenant-isolation.error';
import {
  CreateIndexDataSchema,
  IndexDataFilterSchema,
  IndexType,
  AdjustmentType,
  INDEX_VARIATION_MAX,
  INDEX_VARIATION_MIN,
  indexValueOutOfRange,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { SYSTEM_TENANT_ID } from '../../common/tenant/system-tenant';
import { softDeleteData } from '../../common/prisma/soft-delete';

export { SYSTEM_TENANT_ID };

/** Entidad del registro de auditoría con que se anota un estimado reemplazado por el oficial. */
const ESTIMATE_REPLACED_ENTITY = 'index_estimate_replaced';

interface IndexRow {
  tenantId: string;
  indexType: string;
  period: Date;
  isEstimate?: boolean;
}

/** `row` debe reemplazar a `current`: el oficial le gana al estimado y, entre iguales, la fila propia a la de sistema. */
function outranks<T extends IndexRow>(row: T, current: T, tenantId: string): boolean {
  const rowEstimate = row.isEstimate === true;
  const currentEstimate = current.isEstimate === true;
  if (rowEstimate !== currentEstimate) return currentEstimate;
  return current.tenantId === SYSTEM_TENANT_ID && row.tenantId === tenantId;
}

/**
 * Entre dos filas para el mismo (tipo, período), gana la oficial sobre la
 * estimada y, si son del mismo tipo, la propia sobre la de sistema. Conserva
 * el orden de entrada para el resto.
 */
export function mergeVisibleRows<T extends IndexRow>(rows: T[], tenantId: string): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.indexType}|${row.period.toISOString()}`;
    const current = byKey.get(key);
    if (!current || outranks(row, current, tenantId)) {
      byKey.set(key, row);
    }
  }
  return [...byKey.values()];
}

/** Un estimado que ya tiene valor oficial. */
export interface ReplacedEstimate {
  indexType: string;
  period: string;
  estimateValue: string;
  estimateSource: string | null;
  officialValue: string;
  replacedAt: string;
  /** manual: se cargó el oficial a mano; published: lo publicó la fuente de sistema. */
  via: 'manual' | 'published';
  contractIds: string[];
}

/** Tope de filas de una carga masiva de índices: es una sola transacción. */
export const MAX_BULK_ROWS = 200;

@Injectable()
export class IndexDataService {
  private readonly logger = new Logger(IndexDataService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Las lecturas de índices unen la inmobiliaria actual con los valores de
   * sistema, así que no pueden pasar por la extensión de aislamiento (que
   * fija un único tenantId). Se usa el cliente base con el filtro explícito y,
   * fiel al ADR-0006, sin inmobiliaria en contexto se falla cerrado.
   */
  private requireTenantId(operation: string): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) throw new TenantIsolationError('IndexData', operation);
    return tenantId;
  }

  private visibleTo(tenantId: string) {
    return { tenantId: { in: [tenantId, SYSTEM_TENANT_ID] } };
  }

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(IndexDataFilterSchema, query, 'Invalid filter parameters');

    const tenantId = this.requireTenantId('findMany');

    // Unión propia + sistema resuelta en SQL: DISTINCT ON deja una fila por
    // (tipo, período) prefiriendo la propia, y la paginación se aplica sobre
    // ese conjunto. Antes se traían todas las filas visibles y se paginaba en
    // memoria; con dos años de índices diarios eso eran ~750 filas por
    // petición (docs/calidad/10-stress.md, mejora medida).
    const conditions: Prisma.Sql[] = [
      Prisma.sql`"tenantId" IN (${tenantId}, ${SYSTEM_TENANT_ID})`,
    ];
    if (filters.indexType) {
      conditions.push(Prisma.sql`"indexType" = ${filters.indexType}::"IndexType"`);
    }
    if (filters.periodFrom) {
      conditions.push(Prisma.sql`"period" >= ${new Date(filters.periodFrom)}`);
    }
    if (filters.periodTo) {
      conditions.push(Prisma.sql`"period" <= ${new Date(filters.periodTo)}`);
    }
    const where = Prisma.join(conditions, ' AND ');

    const visible = Prisma.sql`
      SELECT DISTINCT ON ("indexType", "period")
        "id", "tenantId", "indexType", "period", "value", "source", "isEstimate", "estimateSource", "createdAt"
      FROM "index_data"
      WHERE ${where} AND "deletedAt" IS NULL -- SQL directo: no pasa por la extensión de eliminación lógica (ADR-0020).
      ORDER BY "indexType", "period", "isEstimate" ASC, ("tenantId" = ${tenantId}) DESC
    `;

    const skip = (filters.page - 1) * filters.limit;

    const [items, countRows] = await Promise.all([
      this.prisma.baseClient.$queryRaw<any[]>(Prisma.sql`
        SELECT * FROM (${visible}) AS visible
        ORDER BY "period" DESC, "indexType"
        LIMIT ${filters.limit} OFFSET ${skip}
      `),
      this.prisma.baseClient.$queryRaw<{ count: bigint | number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS count FROM (${visible}) AS visible
      `),
    ]);

    const total = Number(countRows[0]?.count ?? 0);

    return {
      items,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Create (upsert) ───────────────────────────────

  /**
   * Un IPC, CVS o CER se carga como variación mensual en %: el nivel del índice (122, 127...) en ese campo
   * multiplicaba el alquiler por decenas. Fuera de [-10, 60] se rechaza diciendo qué se espera (el rango y su
   * porqué están en `index-value-range.ts`). Solo rige para la carga a mano: la fuente oficial no pasa por acá.
   */
  private assertReasonableValue(validated: { indexType: string; period: string; value: string }): void {
    if (!indexValueOutOfRange(validated.indexType, validated.value)) return;
    throw new BadRequestException({
      error: 'INDEX_VALUE_OUT_OF_RANGE', params: { value: validated.value, indexType: validated.indexType, min: INDEX_VARIATION_MIN, max: INDEX_VARIATION_MAX },
      message:
        `El valor ${validated.value} no es razonable para ${validated.indexType}: se espera la variación mensual en %, ` +
        `por ejemplo 2,7 (entre ${INDEX_VARIATION_MIN} y ${INDEX_VARIATION_MAX}); no el nivel del índice.`,
      indexType: validated.indexType,
      period: new Date(validated.period).toISOString().slice(0, 10),
      value: validated.value,
      min: INDEX_VARIATION_MIN,
      max: INDEX_VARIATION_MAX,
    });
  }

  /** `tx` es la transacción de la carga masiva; sin ella cada alta es una escritura aparte. */
  async create(data: unknown, tx?: any) {
    const db: any = tx ?? this.prisma.client;
    const validated: any = parseOrThrow(CreateIndexDataSchema, data, 'Invalid index data');
    this.assertReasonableValue(validated);

    const tenantId = this.tenantContext.getTenantId()!;
    const period = new Date(validated.period);
    const isEstimate: boolean = validated.isEstimate;
    const estimateSource: string | null = isEstimate ? (validated.estimateSource ?? null) : null;

    const existing = await db.indexData.findFirst({
      where: { indexType: validated.indexType, period },
    });
    // Un estimado nunca pisa a un valor oficial ya cargado.
    if (existing && !existing.isEstimate && isEstimate) {
      throw new ConflictException({
        error: 'OFFICIAL_VALUE_EXISTS',
        message: 'There is already an official value for that index and period',
      });
    }

    // Upsert by [tenantId, indexType, period] unique constraint. El único sigue completo (ADR-0020): un valor
    // eliminado del mismo período se reactiva con el valor nuevo, en la misma fila.
    const record = await db.indexData.upsert({
      where: {
        tenantId_indexType_period: {
          tenantId,
          indexType: validated.indexType,
          period,
        },
      },
      update: {
        value: validated.value,
        source: validated.source ?? null,
        isEstimate,
        estimateSource,
        deletedAt: null,
        deletedById: null,
      },
      create: {
        tenantId,
        indexType: validated.indexType,
        period,
        value: validated.value,
        source: validated.source ?? null,
        isEstimate,
        estimateSource,
      },
    });

    // El oficial reemplaza al estimado bajo la misma clave: queda registrado
    // qué se había estimado para corregir los ajustes provisionales.
    if (existing?.isEstimate && !isEstimate) {
      await (tx ?? this.prisma.baseClient).auditLog.create({
        data: {
          tenantId,
          userId: this.tenantContext.getUserId() ?? null,
          action: 'UPDATE',
          entity: ESTIMATE_REPLACED_ENTITY,
          piiKeyVersion: 0, // sin datos personales: nace revisado, no queda pendiente de sellado
          entityId: record.id,
          changes: {
            indexType: validated.indexType,
            period: period.toISOString(),
            estimateValue: existing.value.toString(),
            estimateSource: existing.estimateSource,
            officialValue: record.value.toString(),
          },
        },
      });
    }

    this.logger.log('Created/updated index data', {
      indexDataId: record.id,
      tenantId,
      indexType: validated.indexType,
      period: period.toISOString(),
      isEstimate,
    });

    return record;
  }

  // ─── Bulk Create ────────────────────────────────────

  async createBulk(data: unknown) {
    if (!Array.isArray(data)) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Body must be an array of index data points',
      });
    }

    // Una carga de cientos de filas dentro de una transacción larga la corta el tiempo de espera.
    if (data.length > MAX_BULK_ROWS) {
      throw new BadRequestException({
        error: 'BULK_TOO_LARGE', params: { max: MAX_BULK_ROWS },
        message: `A bulk load takes at most ${MAX_BULK_ROWS} rows; split it in several`,
        max: MAX_BULK_ROWS,
      });
    }

    // Todo o nada: si un renglón falla (un estimado sobre un oficial, un valor inválido) no queda
    // guardado ninguno de los anteriores, como promete la pantalla de carga masiva.
    const results = await this.prisma.client.$transaction(
      async (tx: any) => {
        const saved = [];
        for (const item of data) {
          saved.push(await this.create(item, tx));
        }
        return saved;
      },
      { timeout: 30_000 },
    );

    this.logger.log('Bulk created index data', {
      count: results.length,
      tenantId: this.tenantContext.getTenantId(),
    });

    return results;
  }

  // ─── Delete ─────────────────────────────────────────

  /**
   * Eliminación lógica (ADR-0020): la fila queda con `deletedAt` y `deletedById` y deja de verse en el listado, en el
   * último valor y en el cálculo de ajustes, que vuelve a usar el valor del sistema para ese período si lo hay. Los
   * ajustes ya aplicados no cambian.
   */
  async delete(id: string) {
    // Solo las filas propias se pueden borrar: las de sistema no son de nadie.
    const existing = await this.prisma.client.indexData.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'INDEX_DATA_NOT_FOUND',
        message: 'Index data not found',
      });
    }

    await this.prisma.client.indexData.update({
      where: { id },
      data: softDeleteData(this.tenantContext.getUserId()),
    });

    this.logger.log('Deleted index data', {
      indexDataId: id,
      tenantId: this.tenantContext.getTenantId(),
      indexType: existing.indexType,
      period: existing.period.toISOString(),
    });

    return { deleted: true };
  }

  // ─── Get for period range (used by adjustment calculation) ──

  /**
   * Valores de un índice entre dos fechas, inclusive, en orden ascendente:
   * los propios de la inmobiliaria más los de sistema, con prioridad para los
   * propios. Es el único punto de lectura para el cálculo de ajustes
   * (`ContractAdjustmentService`, `ContractsService`).
   *
   * `tenantId` se pasa cuando no hay petición en curso (barridos del
   * sistema); `client` permite leer dentro de una transacción. El cliente de
   * la transacción pasa por la extensión de aislamiento, que conserva este
   * filtro (propia + sistema) en las lecturas de IndexData (DEF-115).
   * `startExclusive` deja afuera la fecha de inicio: lo usan los ajustes
   * posteriores al primero, cuyo mes inicial ya entró en el anterior (DEF-07).
   */
  async getForPeriod(
    indexType: IndexType,
    startDate: Date,
    endDate: Date,
    options: {
      tenantId?: string;
      client?: { indexData: { findMany: (args: any) => Promise<any[]> } };
      startExclusive?: boolean;
      /** Incluye los valores estimados (REM). Por defecto el cálculo usa solo oficiales. */
      includeEstimates?: boolean;
    } = {},
  ) {
    const tenantId = options.tenantId ?? this.requireTenantId('findMany');
    const client = options.client ?? this.prisma.baseClient;

    const rows = await client.indexData.findMany({
      where: {
        ...this.visibleTo(tenantId),
        indexType: indexType as any,
        ...(options.includeEstimates ? {} : { isEstimate: false }),
        period: {
          ...(options.startExclusive ? { gt: startDate } : { gte: startDate }),
          lte: endDate,
        },
      },
      orderBy: { period: 'asc' },
    });

    return mergeVisibleRows(rows, tenantId);
  }

  // ─── Estimados reemplazados por el oficial ─────────────

  /**
   * Estimados (REM) que ya tienen valor oficial, para corregir los ajustes
   * provisionales calculados con ellos. Reúne los reemplazos manuales (quedan
   * en el registro de auditoría) y los estimados propios tapados por un valor
   * oficial de sistema publicado desde `since`. `contractIds` son los contratos
   * con un ajuste provisional sin corregir de ese índice desde el período: la
   * corrección en sí (cargo de ajuste retroactivo) es de una etapa posterior.
   */
  async findEstimatesReplaced(since?: string) {
    const tenantId = this.requireTenantId('findMany');
    const sinceDate = since ? new Date(since) : new Date(0);
    if (Number.isNaN(sinceDate.getTime())) {
      throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'since must be a valid date' });
    }

    const logs = await this.prisma.baseClient.auditLog.findMany({
      where: { tenantId, entity: ESTIMATE_REPLACED_ENTITY, createdAt: { gte: sinceDate } },
      orderBy: { createdAt: 'asc' },
    });
    const items: ReplacedEstimate[] = logs.map((log) => {
      const c = log.changes as Record<string, string | null>;
      return {
        indexType: c.indexType as string,
        period: c.period as string,
        estimateValue: c.estimateValue as string,
        estimateSource: c.estimateSource ?? null,
        officialValue: c.officialValue as string,
        replacedAt: log.createdAt.toISOString(),
        via: 'manual',
        contractIds: [],
      };
    });

    const estimates = await this.prisma.baseClient.indexData.findMany({
      where: { tenantId, isEstimate: true },
    });
    if (estimates.length > 0) {
      const published = await this.prisma.baseClient.indexData.findMany({
        where: {
          tenantId: SYSTEM_TENANT_ID,
          isEstimate: false,
          createdAt: { gte: sinceDate },
          OR: estimates.map((e) => ({ indexType: e.indexType, period: e.period })),
        },
      });
      for (const official of published) {
        const estimate = estimates.find(
          (e) => e.indexType === official.indexType && e.period.getTime() === official.period.getTime(),
        )!;
        items.push({
          indexType: official.indexType,
          period: official.period.toISOString(),
          estimateValue: estimate.value.toString(),
          estimateSource: estimate.estimateSource,
          officialValue: official.value.toString(),
          replacedAt: official.createdAt.toISOString(),
          via: 'published',
          contractIds: [],
        });
      }
    }

    for (const item of items) {
      if (!(item.indexType in AdjustmentType)) continue;
      const provisional = await this.prisma.baseClient.contractAdjustment.findMany({
        where: {
          tenantId,
          isProvisional: true,
          indexType: item.indexType as AdjustmentType,
          adjustmentDate: { gte: new Date(item.period) },
          trueUpOfId: null,
        },
        select: { contractId: true },
      });
      item.contractIds = [...new Set(provisional.map((a) => a.contractId))];
    }

    return { since: sinceDate.toISOString(), items };
  }

  // ─── Latest per IndexType ────────────────────────────────

  async findLatest(): Promise<{ indexType: IndexType; latest: any; history: any[] }[]> {
    const tenantId = this.requireTenantId('findMany');
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // Dos consultas en total (antes eran dos por tipo de índice, diez en
    // total): el último valor por tipo con DISTINCT ON prefiriendo la fila
    // propia, y el historial de 30 días de todos los tipos de una vez
    // (docs/calidad/10-stress.md, segunda mejora medida).
    const [latestRows, historyRows] = await Promise.all([
      this.prisma.baseClient.$queryRaw<any[]>(Prisma.sql`
        SELECT DISTINCT ON ("indexType")
          "id", "tenantId", "indexType", "period", "value", "source", "createdAt"
        FROM "index_data"
        WHERE "tenantId" IN (${tenantId}, ${SYSTEM_TENANT_ID}) AND NOT "isEstimate" AND "deletedAt" IS NULL
        ORDER BY "indexType", "period" DESC, ("tenantId" = ${tenantId}) DESC
      `),
      this.prisma.baseClient.indexData.findMany({
        where: { ...this.visibleTo(tenantId), isEstimate: false, period: { gte: thirtyDaysAgo } },
        orderBy: { period: 'asc' },
      }),
    ]);

    const history = mergeVisibleRows(historyRows, tenantId);
    const latestByType = new Map<string, any>(latestRows.map((row) => [row.indexType, row]));

    return Object.values(IndexType)
      .filter((indexType) => latestByType.has(indexType))
      .map((indexType) => ({
        indexType,
        latest: latestByType.get(indexType),
        history: history.filter((row) => row.indexType === indexType),
      }));
  }
}
