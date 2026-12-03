import type { AuditService } from '../../../common/audit/audit.service';
import type { PiiService } from '../../../common/pii/pii.service';
import type { ZodTypeAny, z } from 'zod';
import type { ImportEntity, ImportErrorCode, ImportRowErrorDetail, OperationalDefaults } from '@realfy/shared';
import { includeDeleted, onlyDeleted } from '../../../common/prisma/soft-delete';

/** Cliente de Prisma o transacción. */
export type Db = any;

/** Error de una fila: lleva el código estable que ve quien llama al importador. */
export class ImportRowError extends Error {
  readonly details: ImportRowErrorDetail[];

  constructor(code: ImportErrorCode, message: string, field?: string, params?: ImportRowErrorDetail['params']) {
    super(message);
    this.details = [{ code, message, ...(field ? { field } : {}), ...(params ? { params } : {}) }];
  }

  static fromDetails(details: ImportRowErrorDetail[]): ImportRowError {
    const first = details[0];
    const err = new ImportRowError(first.code, first.message, first.field, first.params);
    (err as { details: ImportRowErrorDetail[] }).details = details;
    return err;
  }
}

export interface ImportContext {
  tenantId: string;
  defaults: OperationalDefaults;
  /** Lote que se está aplicando: queda en la auditoría de lo que el importador quita. */
  batchId: string;
  /** Ensayo: no escribe nada, así que no retiene bloqueos de los contratos. */
  dryRun?: boolean;
  audit: AuditService;
  /** Escritura doble del cifrado de datos personales (CUIT, DNI, cuentas). */
  pii: PiiService;
  /** Si quien importa puede leer documentos (política de lectura): si no, un choque de CUIT o DNI no dice de quién es. */
  canReadDocuments?: boolean;
  /** Adoptar a la persona viva sin referencia externa que tiene el mismo CUIT o DNI (apagado por defecto). */
  linkByIdentity?: boolean;
  /** Recalcula las partes de las boletas de un servicio desde una fecha (tras cambiar sus reglas). */
  reallocateService?: (db: Db, serviceId: string, from: Date) => Promise<unknown>;
}

export type UpsertAction = 'Creado' | 'Actualizado' | 'SinCambios';

/** Algo que la fila hizo y conviene saber, sin ser un error (por ejemplo, una entrega deducida). */
export interface ImportRowNotice {
  code: 'EXPIRED_DELIVERY_DEDUCED' | 'POSSIBLE_DUPLICATE';
  message: string;
  field?: string;
  /** Las personas con las que coincide (solo para quien puede leer documentos). */
  personIds?: string[];
}

export interface RowOutcome {
  action: UpsertAction;
  entityId: string;
  notices?: ImportRowNotice[];
}

/** Una entrada del registro de importadores: esquema de la fila y su upsert por referencia externa. */
export interface EntityImporter<S extends ZodTypeAny = ZodTypeAny> {
  entity: ImportEntity;
  schema: S;
  /** Clave de la fila dentro del lote, para detectar repetidas. Por defecto, su `externalRef`. */
  keyOf?(row: z.output<S>): string;
  /** Referencia que se registra de una fila sin validar. Por defecto, su `externalRef`. */
  refOf?(raw: unknown): string | null;
  upsert(db: Db, ctx: ImportContext, row: z.output<S>): Promise<RowOutcome>;
}

/** Decimal o número como texto con `places` decimales, para comparar sin ruido de coma flotante. */
export function dec(value: unknown, places = 2): string | null {
  if (value === null || value === undefined) return null;
  return Number(value).toFixed(places);
}

export function dayIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Date(value).toISOString();
}

/** Un vínculo: el id de la persona o propiedad y el papel que cumple en el registro (inquilino, locador, padre...). */
export type RefRole = readonly [id: string | null | undefined, role: string];

/** Referencias de una fila que resolvieron a algo eliminado: `rol|id` → { id, rol, campo }. */
export type DeletedRefs = Map<string, { id: string; role: string; field: string }>;

const roleKey = (id: string, role: string) => `${role}|${id}`;

/**
 * Resuelve una referencia externa dentro de la inmobiliaria; si no existe es un error de la fila.
 * Si es de algo eliminado, sin `deleted` es `REFERENCE_INACTIVE`; con `deleted`, se anota ahí con
 * el papel que cumple y quien llama decide con {@link assertDeletedRefsKept} si es un vínculo que
 * ya existía.
 */
export async function resolveRef(
  db: Db,
  model: 'person' | 'property' | 'service' | 'contract',
  ctx: ImportContext,
  externalRef: string,
  field: string,
  deleted?: { refs: DeletedRefs; role: string },
): Promise<string> {
  // Personas, propiedades y servicios se buscan también entre lo eliminado, para que el error sea
  // REFERENCE_INACTIVE y no REFERENCE_NOT_FOUND (ADR-0020).
  const soft = model === 'person' || model === 'property' || model === 'service';
  const found = await db[model].findFirst({
    where: { tenantId: ctx.tenantId, externalRef, ...(soft ? includeDeleted() : {}) },
    select: { id: true, ...(soft ? { deletedAt: true } : {}) },
  });
  if (!found) {
    throw new ImportRowError(
      'REFERENCE_NOT_FOUND',
      `${model[0].toUpperCase()}${model.slice(1)} with externalRef "${externalRef}" not found`,
      field,
      { kind: 'externalRef', ref: externalRef },
    );
  }
  if (soft && found.deletedAt) {
    if (deleted) {
      const key = roleKey(found.id, deleted.role);
      if (!deleted.refs.has(key)) deleted.refs.set(key, { id: found.id, role: deleted.role, field });
      return found.id;
    }
    throw new ImportRowError(
      'REFERENCE_INACTIVE',
      `${model[0].toUpperCase()}${model.slice(1)} with externalRef "${externalRef}" is deleted and cannot be used`,
      field,
      { kind: 'deleted', ref: externalRef },
    );
  }
  return found.id;
}

/**
 * Regla de lo existente (ADR-0020): el reenvío de un registro que ya estaba cargado puede seguir
 * apuntando a la persona o propiedad eliminada que ya tenía guardada en el mismo papel (`saved`,
 * pares de id y papel); solo un vínculo nuevo con algo eliminado, o el mismo en otro papel, es
 * `REFERENCE_INACTIVE`.
 */
export function assertDeletedRefsKept(deletedRefs: DeletedRefs, saved: Iterable<RefRole>): void {
  const had = new Set([...saved].filter(([id]) => !!id).map(([id, role]) => roleKey(id as string, role)));
  for (const [key, { field }] of deletedRefs) {
    if (!had.has(key)) {
      throw new ImportRowError('REFERENCE_INACTIVE', `The reference in ${field} is deleted and cannot be linked anew`, field, { kind: 'linkedDeleted' });
    }
  }
}

/**
 * Antes de dar de alta por `externalRef`: si la referencia es de una persona, propiedad o servicio
 * eliminado, la fila es un error (`EXTERNAL_REF_DELETED`). La referencia sigue siendo única
 * entre lo eliminado (ADR-0020): una persona o propiedad se restaura; un servicio eliminado no
 * vuelve (no se reactiva solo con un reenvío del sistema anterior).
 */
export async function assertRefNotDeleted(
  db: Db,
  model: 'person' | 'property' | 'service',
  ctx: ImportContext,
  externalRef: string,
): Promise<void> {
  const deleted = await db[model].findFirst({
    where: { tenantId: ctx.tenantId, externalRef, ...onlyDeleted() },
    select: { id: true },
  });
  if (deleted) {
    throw new ImportRowError(
      'EXTERNAL_REF_DELETED',
      model === 'service'
        ? `Service with externalRef "${externalRef}" was deleted (${deleted.id}): it is not imported again`
        : `${model[0].toUpperCase()}${model.slice(1)} with externalRef "${externalRef}" is deleted (${deleted.id}): restore it instead of importing it again`,
      'externalRef',
      { ref: externalRef, id: deleted.id },
    );
  }
}

/** Claves de `desired` (ignorando `undefined`) cuyo valor difiere del guardado según `same`. */
export function changedKeys<T extends Record<string, unknown>>(
  existing: Record<string, unknown>,
  desired: T,
  same: (key: string, a: unknown, b: unknown) => boolean = (_k, a, b) => a === b,
): string[] {
  return Object.keys(desired).filter(
    (k) => desired[k] !== undefined && !same(k, existing[k] ?? null, desired[k]),
  );
}

/** `externalRef` de una fila sin validar, o null si no trae uno legible. */
export function rawExternalRef(raw: unknown): string | null {
  const v = (raw as { externalRef?: unknown } | null)?.externalRef;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
