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
export const SOFT_DELETE_MODELS: ReadonlySet<Prisma.ModelName> = new Set<Prisma.ModelName>([
  'Person',
  'Property',
  'Lead',
  'ProviderProfile',
  'StoredFile',
  'ContractTemplate',
  'EmailTemplate',
  'ReportSchedule',
  'Pipeline',
  'PipelineStage',
  'IndexData',
  'ArcaIssuer',
  'ArcaPuntoDeVenta',
  'ArcaCertificate',
  'Service',
  'TicketCategory',
  'PersonBankAccount',
  'PowerOfAttorney',
  'PersonRoleAssignment',
  'PropertyOwnership',
  'PropertyValuation',
  'PropertyMedia',
  'PersonDocument',
  'Liquidacion',
]);

/**
 * Valor centinela de `includeDeleted()`. La extensión lo reconoce, no agrega su
 * filtro y lo quita antes de que la consulta llegue al motor.
 *
 * Es un valor y no una clave `Symbol` porque Prisma descarta las claves `Symbol`
 * al clonar los argumentos entre extensiones, y conserva los valores. Si el
 * centinela se pierde (por ejemplo, con `JSON.stringify`), la clave desaparece y
 * la consulta vuelve a filtrar; si llegara al motor sin quitar, Prisma la
 * rechaza por no poder serializarla. En los dos casos falla cerrada.
 */
export const INCLUDE_DELETED: unique symbol = Symbol('includeDeleted');

/**
 * Condición que deja ver también las filas eliminadas. Va en la raíz del `where`
 * o dentro de un `AND` de la raíz: `{ where: { id, ...includeDeleted() } }`.
 *
 * Un `deletedAt: undefined` no cuenta como decisión y la consulta se filtra:
 * `deletedAt: cond ? { not: null } : undefined` oculta lo eliminado en el caso
 * por defecto en lugar de mostrarlo.
 *
 * El tipo declara `deletedAt?: never` para que se pueda esparcir en el `where` de
 * cualquier modelo; el valor real es `INCLUDE_DELETED`.
 */
export function includeDeleted(): { deletedAt?: never } {
  return { deletedAt: INCLUDE_DELETED } as unknown as { deletedAt?: never };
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
 * Se lanza ante una consulta cuya intención sobre las filas eliminadas no se puede
 * deducir sin adivinar, o que no se puede filtrar con seguridad:
 * - `deletedAt` que aparece solo dentro de un `OR` o un `NOT`;
 * - `connectOrCreate`, `set` o `disconnect` anidados hacia un modelo de la lista,
 *   que podrían enlazar o soltar filas eliminadas;
 * - `includeDeleted()` en un modelo sin eliminación lógica.
 */
export class SoftDeleteQueryError extends Error {
  readonly model: string;
  readonly reason: string;

  constructor(model: string, reason: string) {
    super(`Soft delete: ${model}: ${reason}`);
    this.name = 'SoftDeleteQueryError';
    this.model = model;
    this.reason = reason;
  }
}

/**
 * Se lanza cuando un `upsert` sobre un modelo con eliminación lógica, también
 * anidado en `data`, no da un valor a `deletedAt` en `update`: cada `upsert`
 * tiene que decidir explícitamente si reactiva una fila eliminada
 * (`deletedAt: null`) o la deja como está. `undefined` no cuenta.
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
