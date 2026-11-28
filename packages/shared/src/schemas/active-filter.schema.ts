import { z } from 'zod';

/**
 * Filtro `isActive` de los listados de registros con baja lógica: sin el
 * parámetro solo se listan los activos; `false` trae solo los eliminados y
 * `all` trae ambos (los selectores de históricos lo usan para seguir viendo a
 * quien se dio de baja después).
 */
export const ActiveFilterSchema = z
  .union([
    z.boolean(),
    z.enum(['true', 'false', 'all']).transform((v): boolean | 'all' => (v === 'all' ? 'all' : v === 'true')),
  ])
  .default(true);

export type ActiveFilter = z.infer<typeof ActiveFilterSchema>;
