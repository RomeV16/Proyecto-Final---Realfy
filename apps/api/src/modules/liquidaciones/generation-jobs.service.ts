import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { ClsService } from 'nestjs-cls';
import { GenerateLiquidacionesSchema } from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { RequestContextService } from '../../common/logger/request-context.service';
import { AuditService } from '../../common/audit/audit.service';
import { parseOrThrow } from '../../common/validation/zod';
import { LiquidacionesService, type GenerationSummary } from './liquidaciones.service';

const ACTIVE = ['Pendiente', 'EnCurso'] as const;

/** Cuánto sin latido para dar por caída a la generación que la tenía (se reinició el servidor). */
const DEFAULT_STALE_MS = 60_000;
/** Cada cuánto renueva su latido una generación en curso. */
const HEARTBEAT_MS = 10_000;
/** Cada cuánto se guarda el avance (los contratos se cuentan todos, pero se escribe a lo sumo así de seguido). */
const PROGRESS_WRITE_MS = 1_000;
/** Cuántas veces se intenta una generación antes de darla por fallida. */
const MAX_ATTEMPTS = 3;
/** Cada cuánto busca generaciones abandonadas. */
const RECLAIM_INTERVAL_MS = 15_000;

export const staleGenerationMs = () => {
  const raw = Number(process.env.GENERATION_JOB_STALE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_STALE_MS;
};

/** Con `GENERATION_JOBS_INLINE=1` el pedido genera dentro de sí mismo y responde el resumen (salida de emergencia, y lo que usan las pruebas de otras áreas). */
export const generationInline = () => process.env.GENERATION_JOBS_INLINE === '1';

interface GenerationJobView {
  jobId: string;
  status: 'Pendiente' | 'EnCurso' | 'Terminada' | 'Fallida';
  year: number;
  month: number;
  total: number | null;
  processed: number;
  /** 0 a 100; `null` mientras no se sabe cuántos contratos son. */
  progress: number | null;
  result: GenerationSummary | null;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export const toGenerationJobView = (job: any): GenerationJobView => ({
  jobId: job.id,
  status: job.status,
  year: job.year,
  month: job.month,
  total: job.total ?? null,
  processed: job.processed,
  progress:
    job.status === 'Terminada' ? 100 : job.total == null ? null : job.total === 0 ? 0 : Math.floor((job.processed / job.total) * 100),
  result: (job.result as GenerationSummary | null) ?? null,
  error: job.error ?? null,
  createdAt: job.createdAt,
  startedAt: job.startedAt ?? null,
  finishedAt: job.finishedAt ?? null,
});

/**
 * Generación de las liquidaciones del mes en segundo plano. El pedido solo valida y encola (una sola
 * generación activa por inmobiliaria y mes: un segundo pedido recibe la misma); un proceso del servidor la
 * toma con un reclamo atómico, corre `generateForPeriod` sin cambios y deja el avance y el resultado en la
 * fila. Si el servidor se cae a mitad, la fila queda «En curso» sin latido y otro proceso (o el mismo, al
 * reiniciar) la retoma: lo ya liquidado se saltea por ser la generación idempotente por contrato y mes.
 */
@Injectable()
export class GenerationJobsService {
  private readonly logger = new Logger(GenerationJobsService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly cls: ClsService,
    private readonly requestContext: RequestContextService,
    private readonly audit: AuditService,
    private readonly liquidaciones: LiquidacionesService,
  ) {}

  /** `POST /liquidaciones/generate`: valida y encola (o devuelve la generación que ya está en marcha). */
  async enqueue(data: unknown): Promise<{ job: GenerationJobView; created: boolean }> {
    const { year, month }: { year: number; month: number } = parseOrThrow(
      GenerateLiquidacionesSchema,
      data,
      'Invalid generation parameters',
    );
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId() ?? null;

    // El bloqueo serializa los pedidos del mismo mes de la misma inmobiliaria: el segundo ve la fila del primero.
    const { job, created } = await this.prisma.client.$transaction(async (tx: any) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:liquidacion-generation:${tenantId}:${year}-${month}`}))::text AS locked`,
      );
      const active = await tx.liquidacionGenerationJob.findFirst({
        where: { tenantId, year, month, status: { in: [...ACTIVE] } },
        orderBy: { createdAt: 'asc' },
      });
      if (active) return { job: active, created: false };
      const fresh = await tx.liquidacionGenerationJob.create({ data: { tenantId, year, month, requestedBy: userId } });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'LiquidacionGenerationJob',
        entityId: fresh.id,
        after: { year, month },
        metadata: { operation: 'liquidaciones-generate-enqueue' },
      });
      return { job: fresh, created: true };
    });

    if (created) this.dispatch(job.id, tenantId, userId);
    return { job: toGenerationJobView(job), created };
  }

  /** `GET /liquidaciones/generate/:jobId`. */
  async get(jobId: string): Promise<GenerationJobView> {
    const job = await this.prisma.client.liquidacionGenerationJob.findFirst({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException({ error: 'GENERATION_JOB_NOT_FOUND', message: 'Generation job not found' });
    }
    return toGenerationJobView(job);
  }

  /** Lanza la corrida sin esperarla: el pedido ya respondió. */
  private dispatch(jobId: string, tenantId: string, userId: string | null): void {
    void this.run(jobId, tenantId, userId).catch((error: Error) =>
      this.logger.error(`Generation job ${jobId} crashed: ${error.message}`, error.stack),
    );
  }

  /**
   * Corre una generación y espera a que termine (la usan el lanzamiento en segundo plano, la retoma y las
   * pruebas). No hace nada si otro proceso la reclamó antes o si ya terminó.
   */
  async run(jobId: string, tenantId: string, userId: string | null): Promise<void> {
    if (this.running.has(jobId)) return;
    this.running.add(jobId);
    try {
      await this.cls.run({ ifNested: 'override' }, async () => {
        this.tenantContext.setTenantId(tenantId);
        if (userId) this.tenantContext.setUserId(userId);
        this.requestContext.setCorrelationId(`gen-${randomUUID()}`);
        await this.execute(jobId, tenantId, userId);
      });
    } finally {
      this.running.delete(jobId);
    }
  }

  private async execute(jobId: string, tenantId: string, userId: string | null): Promise<void> {
    const db = this.prisma.client;
    const job = await db.liquidacionGenerationJob.findFirst({ where: { id: jobId } });
    if (!job || job.status === 'Terminada' || job.status === 'Fallida') return;

    if (job.attempts >= MAX_ATTEMPTS && job.status === 'EnCurso') {
      await db.liquidacionGenerationJob.updateMany({
        where: { id: jobId, status: 'EnCurso', attempts: job.attempts },
        data: { status: 'Fallida', error: 'GENERATION_ABANDONED', finishedAt: new Date() },
      });
      return;
    }

    // Reclamo atómico: sirve tanto para tomar una Pendiente como para retomar una En curso sin latido; si otra réplica
    // llegó antes, `count` es 0 y no se hace nada.
    const now = new Date();
    const claim = await db.liquidacionGenerationJob.updateMany({
      where: {
        id: jobId,
        OR: [
          { status: 'Pendiente' },
          { status: 'EnCurso', heartbeatAt: { lt: new Date(now.getTime() - staleGenerationMs()) } },
        ],
      },
      data: { status: 'EnCurso', attempts: { increment: 1 }, heartbeatAt: now, startedAt: job.startedAt ?? now },
    });
    if (claim.count === 0) return;

    const touch = (data: Record<string, unknown>) =>
      db.liquidacionGenerationJob
        .updateMany({ where: { id: jobId, status: 'EnCurso' }, data: { heartbeatAt: new Date(), ...data } })
        .catch((error: Error) => this.logger.warn(`Generation job ${jobId}: could not save progress: ${error.message}`));

    let lastWrite = 0;
    let pending: Promise<unknown> = Promise.resolve();
    const heartbeat = setInterval(() => void touch({}), HEARTBEAT_MS);
    heartbeat.unref();
    try {
      const summary = await this.liquidaciones.generateForPeriod(job.year, job.month, (processed, total) => {
        const at = Date.now();
        if (processed < total && processed > 0 && at - lastWrite < PROGRESS_WRITE_MS) return;
        lastWrite = at;
        pending = pending.then(() => touch({ processed, total }));
      });
      await pending;
      clearInterval(heartbeat);
      const finished = await db.liquidacionGenerationJob.updateMany({
        where: { id: jobId, status: 'EnCurso' },
        data: {
          status: 'Terminada',
          result: summary as unknown as Prisma.InputJsonValue,
          total: summary.total,
          processed: summary.total,
          error: null,
          finishedAt: new Date(),
          heartbeatAt: new Date(),
        },
      });
      if (finished.count > 0) await this.auditResult(tenantId, userId, jobId, job.year, job.month, summary);
    } catch (error) {
      clearInterval(heartbeat);
      await pending;
      const message = (error as Error).message ?? String(error);
      this.logger.error(`Generation job ${jobId} failed: ${message}`, (error as Error).stack);
      await db.liquidacionGenerationJob.updateMany({
        where: { id: jobId, status: 'EnCurso' },
        data: { status: 'Fallida', error: message.slice(0, 500), finishedAt: new Date() },
      });
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async auditResult(
    tenantId: string,
    userId: string | null,
    jobId: string,
    year: number,
    month: number,
    summary: GenerationSummary,
  ): Promise<void> {
    try {
      await this.audit.record(this.prisma.client as any, {
        action: 'CREATE',
        entity: 'Liquidacion',
        entityId: null,
        tenantId,
        userId,
        after: {
          period: `${year}-${String(month).padStart(2, '0')}`,
          created: summary.created,
          skipped: summary.skipped,
          outOfRange: summary.outOfRange,
          notBilled: summary.notBilled,
          failed: summary.failed,
          adjustmentsApplied: summary.adjustments.applied.length,
          adjustmentsPending: summary.adjustments.pending.length,
          withWarnings: summary.withWarnings,
        },
        metadata: { operation: 'liquidaciones-generate', jobId },
      });
    } catch (error) {
      this.logger.error(`Generation job ${jobId}: could not audit the result: ${(error as Error).message}`);
    }
  }

  /**
   * Retoma las generaciones abandonadas: En curso sin latido (el servidor se reinició) o Pendientes que nadie
   * tomó. Devuelve cuántas retomó (cada una corre hasta terminar).
   */
  async reclaimStale(): Promise<number> {
    const limit = new Date(Date.now() - staleGenerationMs());
    const jobs = await this.prisma.baseClient.liquidacionGenerationJob.findMany({
      where: {
        OR: [
          { status: 'EnCurso', heartbeatAt: { lt: limit } },
          { status: 'Pendiente', createdAt: { lt: limit } },
        ],
      },
      select: { id: true, tenantId: true, requestedBy: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    for (const job of jobs) this.dispatch(job.id, job.tenantId, job.requestedBy);
    return jobs.length;
  }

  @Interval('liquidaciones-generation-reclaim', RECLAIM_INTERVAL_MS)
  async onInterval(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.reclaimStale();
    } catch (error) {
      this.logger.error(`Could not look for abandoned generations: ${(error as Error).message}`);
    }
  }
}
