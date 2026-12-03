import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditAction } from '@realfy/shared';
import { TenantContextService } from '../tenant/tenant-context.service';
import { type Json, containsSealed, sealAudit } from '../pii/audit-seal';
import { type PiiKeyRegistry, piiKeyRegistry } from '../pii/pii-key-registry';

/**
 * Campos que nunca deben quedar en el registro de auditoría.
 */
const REDACTED_FIELDS = new Set([
  'password',
  'passwordHash',
  'token',
  'refreshToken',
  'currentPassword',
  'newPassword',
  'secret',
  // El enlace de acceso lleva el token en el fragmento: nunca queda en la bitácora.
  'link',
  // Certificado de ARCA: la clave privada nunca queda en la bitácora.
  'keyPem',
  'certPem',
]);

/** Tapa los campos sensibles, también dentro de objetos y listas anidadas. */
export function sanitizeChanges<T>(data: T): T {
  if (Array.isArray(data)) return data.map(sanitizeChanges) as unknown as T;
  if (!data || typeof data !== 'object' || data instanceof Date) return data;

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    sanitized[key] = REDACTED_FIELDS.has(key) ? '[REDACTED]' : sanitizeChanges(value);
  }
  return sanitized as T;
}

/**
 * Lo que se guarda de `changes`: los campos sensibles tapados (`sanitizeChanges`) y los datos personales (CUIT, DNI, CBU,
 * alias, titular…) sellados con la clave de la inmobiliaria, con los datos asociados del registro (`auditId`). Devuelve la
 * versión de la clave con que se selló (0 si no había nada que sellar). Sin clave y con algo que sellar falla con 503
 * `DATA_KEY_UNAVAILABLE`: nunca queda un dato personal en claro en la bitácora.
 */
export async function sealChanges(
  keys: PiiKeyRegistry,
  tenantId: string,
  auditId: string,
  entity: string,
  changes: unknown,
): Promise<{ changes: Prisma.InputJsonValue; piiKeyVersion: number }> {
  // Como lo guarda Prisma: fechas y decimales ya serializados, sin `undefined`. Sellar recorre objetos, y una fecha sin serializar se vaciaría.
  const clean = JSON.parse(JSON.stringify(sanitizeChanges(changes))) as Json;
  if (!keys.ready) await keys.ensureReady();
  // Sin clave, `sealAudit` solo falla si hay un valor sensible que sellar.
  const sealed = sealAudit(keys, tenantId, auditId, clean, { entityType: entity });
  return { changes: sealed as Prisma.InputJsonValue, piiKeyVersion: containsSealed(sealed) ? keys.activeVersion() : 0 };
}

/** Lo mínimo que `record` necesita de un cliente o de una transacción de Prisma. */
export interface AuditTx {
  auditLog: { create(args: { data: Prisma.AuditLogUncheckedCreateInput }): PromiseLike<unknown> };
}

export interface AuditRecordInput {
  action: AuditAction | `${AuditAction}`;
  entity: string;
  entityId?: string | null;
  /** Estado previo de lo que cambió. */
  before?: unknown;
  /** Estado posterior. */
  after?: unknown;
  /** Quién lo hizo; por defecto el usuario del contexto, o ninguno en un proceso programado. */
  userId?: string | null;
  /** Datos sueltos (origen, motivo, operación) que se guardan junto al resto, en el nivel superior. */
  metadata?: Record<string, unknown>;
  /** Por defecto, la inmobiliaria del contexto. */
  tenantId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Único lugar donde se escribe una fila de auditoría. Lo usa el interceptor
 * para los pedidos HTTP y lo usan los puntos explícitos que no pasan por un
 * pedido: procesos programados, ajustes y condonaciones. Recibe el cliente o
 * la transacción en la que corre, para que la fila entre o no con el cambio
 * que describe.
 */
@Injectable()
export class AuditService {
  private readonly keys: PiiKeyRegistry;

  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional() keys?: PiiKeyRegistry,
  ) {
    this.keys = keys ?? piiKeyRegistry;
  }

  async record(tx: AuditTx, input: AuditRecordInput): Promise<void> {
    const tenantId = input.tenantId ?? this.tenantContext.getTenantId();
    if (!tenantId) {
      throw new Error(
        `Audit record for ${input.entity} has no tenant: pass tenantId or run inside a tenant context`,
      );
    }

    const changes: Record<string, unknown> = { ...(input.metadata ?? {}) };
    // La acción que hizo una persona desde el portal queda atribuida a ella: si pide su supresión, estas filas se redactan.
    const actorPersonId = this.tenantContext.getPersonId?.();
    if (actorPersonId && changes.actorPersonId === undefined) changes.actorPersonId = actorPersonId;
    if (input.before !== undefined) changes.before = input.before;
    if (input.after !== undefined) changes.after = input.after;
    const hasChanges = Object.keys(changes).length > 0;

    const id = randomUUID();
    const sealed = hasChanges ? await sealChanges(this.keys, tenantId, id, input.entity, changes) : null;

    await tx.auditLog.create({
      data: {
        id,
        tenantId,
        userId: input.userId === undefined ? (this.tenantContext.getUserId() ?? null) : input.userId,
        action: input.action as AuditAction,
        entity: input.entity,
        entityId: input.entityId ? String(input.entityId) : null,
        changes: sealed?.changes,
        piiKeyVersion: sealed ? sealed.piiKeyVersion : 0,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
    });
    // El interceptor no repite con una fila genérica lo que un servicio ya dejó asentado.
    this.tenantContext.noteServiceAudit();
  }
}
