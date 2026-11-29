import { z } from 'zod';

/**
 * Filtro `deleted` de los listados de registros con eliminación lógica (ADR-0020):
 * - `exclude` (por defecto): solo lo vigente;
 * - `include`: lo vigente y lo eliminado (los selectores de históricos lo usan para seguir
 *   viendo a quien se eliminó después);
 * - `only`: solo lo eliminado (la vista de eliminados).
 */
export const DELETED_FILTERS = ['exclude', 'include', 'only'] as const;
export type DeletedFilter = (typeof DELETED_FILTERS)[number];

export const DeletedFilterSchema = z.enum(DELETED_FILTERS).default('exclude');

/**
 * Parámetro anterior, `isActive`, que se acepta durante una versión en personas,
 * propiedades e interesados: `all` equivale a `deleted=include`, `false` a `deleted=only`
 * y `true` al valor por defecto.
 *
 * @deprecated Usar `deleted`. Se retira junto con la columna `isActive`.
 */
export const LegacyActiveFilterSchema = z.union([z.boolean(), z.enum(['true', 'false', 'all'])]).optional();

/** Equivalencia del parámetro anterior; `undefined` si no vino. */
export function deletedFromLegacy(isActive: boolean | string | undefined | null): DeletedFilter | undefined {
  if (isActive === undefined || isActive === null || isActive === '') return undefined;
  if (isActive === 'all') return 'include';
  if (isActive === false || isActive === 'false') return 'only';
  return 'exclude';
}

/**
 * Campos de un filtro de listado con eliminación lógica que todavía acepta el parámetro
 * anterior. Se combinan con {@link resolveDeletedFilter} en un `transform`: si vienen los dos,
 * manda `deleted`.
 */
export const deletedFilterFields = {
  deleted: z.enum(DELETED_FILTERS).optional(),
  /** @deprecated Ver {@link LegacyActiveFilterSchema}. */
  isActive: LegacyActiveFilterSchema,
};

/** Deja solo `deleted`, resuelto desde el parámetro nuevo o desde el anterior. */
export function resolveDeletedFilter<T extends { deleted?: DeletedFilter; isActive?: boolean | string }>(
  filters: T,
): Omit<T, 'deleted' | 'isActive'> & { deleted: DeletedFilter } {
  const { deleted, isActive, ...rest } = filters;
  return { ...rest, deleted: deleted ?? deletedFromLegacy(isActive) ?? 'exclude' };
}

/**
 * Lo mismo para la coerción de un controlador, antes del esquema: un `deleted` explícito
 * gana, y si no, el `isActive` anterior se traduce. El resto de la consulta pasa igual.
 */
export function withDeletedParam(query: Record<string, unknown>): Record<string, unknown> {
  const { isActive, ...rest } = query;
  // Un valor que no es del parámetro anterior queda para que el esquema lo rechace.
  if (!LegacyActiveFilterSchema.safeParse(isActive).success) return query;
  const legacy = deletedFromLegacy(isActive as boolean | string | undefined);
  if (rest.deleted !== undefined || legacy === undefined) return rest;
  return { ...rest, deleted: legacy };
}
