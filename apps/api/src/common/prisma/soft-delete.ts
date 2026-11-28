import { Prisma } from '@prisma/client';

/**
 * Modelos con eliminación lógica (ADR-0020).
 *
 * Para cada modelo de esta lista, la extensión `soft-delete` agrega
 * `deletedAt: null` a sus lecturas y actualizaciones, oculta sus filas
 * eliminadas cuando se leen como relación a-muchos desde cualquier otro modelo
 * y rechaza su borrado físico.
 *
 * Sumar un modelo exige, en el mismo cambio, las columnas `deletedAt` y
 * `deletedById` en el esquema, que sus `DELETE` del API pasen a `soft` en
 * `delete-policy.ts`, y que ninguna relación `onDelete: Cascade` cuelgue de él.
 * Las pruebas de `test/unit/soft-delete-models.spec.ts` y
 * `test/unit/delete-policy.spec.ts` fallan si falta alguna de esas piezas.
 */
export const SOFT_DELETE_MODELS: ReadonlySet<Prisma.ModelName> = new Set<Prisma.ModelName>([]);

/**
 * Condición que deja ver también las filas eliminadas. La clave `deletedAt`
 * existe, así que la extensión no agrega su filtro, y como vale `undefined`
 * Prisma la ignora (el generador no activa `strictUndefinedChecks`).
 *
 * Se esparce dentro del `where`: `{ where: { id, ...includeDeleted() } }`.
 */
export function includeDeleted(): { deletedAt: undefined } {
  return { deletedAt: undefined };
}

/** Condición que deja solo las filas eliminadas (vista de eliminados). */
export function onlyDeleted(): { deletedAt: { not: null } } {
  return { deletedAt: { not: null } };
}

/**
 * Datos de una eliminación lógica. `via` es el id de la fila raíz cuya
 * eliminación arrastró a esta (solo en los modelos que tienen `deletedVia`):
 * al restaurar la raíz vuelve exactamente lo que cayó con ella.
 */
export function softDeleteData(
  userId: string | null | undefined,
  via?: string,
): { deletedAt: Date; deletedById: string | null; deletedVia?: string } {
  return { deletedAt: new Date(), deletedById: userId ?? null, ...(via ? { deletedVia: via } : {}) };
}

/**
 * Datos de una restauración. `clearVia` limpia también `deletedVia`, y solo se
 * pasa en los modelos que tienen esa columna: en los demás Prisma rechazaría
 * el campo.
 */
export function restoreData(options: { clearVia?: boolean } = {}): {
  deletedAt: null;
  deletedById: null;
  deletedVia?: null;
} {
  return { deletedAt: null, deletedById: null, ...(options.clearVia ? { deletedVia: null } : {}) };
}

/**
 * Se lanza cuando una consulta intenta borrar físicamente filas de un modelo
 * con eliminación lógica, sea con `delete`/`deleteMany` o con un borrado
 * anidado dentro de `data`. No se convierte en silencio en una actualización:
 * eso saltearía los bloqueos de negocio de cada servicio y ocultaría el error.
 */
export class PhysicalDeleteForbiddenError extends Error {
  readonly model: string;
  readonly operation: string;

  constructor(model: string, operation: string) {
    super(
      `Physical delete forbidden: ${model} uses soft delete (${operation}). ` +
        `Update it with softDeleteData() instead.`,
    );
    this.name = 'PhysicalDeleteForbiddenError';
    this.model = model;
    this.operation = operation;
  }
}

/**
 * Se lanza cuando un `upsert` sobre un modelo con eliminación lógica no nombra
 * `deletedAt` en `update`: cada `upsert` tiene que decidir explícitamente si
 * reactiva una fila eliminada (`deletedAt: null`) o la deja como está.
 */
export class SoftDeleteUpsertError extends Error {
  readonly model: string;

  constructor(model: string) {
    super(
      `Upsert on ${model} must set deletedAt in update: it decides whether a ` +
        `deleted row is restored.`,
    );
    this.name = 'SoftDeleteUpsertError';
    this.model = model;
  }
}
