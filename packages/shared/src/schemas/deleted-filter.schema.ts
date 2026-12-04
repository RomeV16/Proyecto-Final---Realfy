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
