import { BadRequestException } from '@nestjs/common';
import type { ZodTypeAny } from 'zod';
import { parseOrThrow } from '../../common/validation/zod';

/** Campos de la propiedad que son enteros: un decimal se rechaza con un código que la interfaz traduce. */
const INTEGER_FIELDS = new Set(['rooms', 'bedrooms', 'bathrooms', 'garages', 'age']);
/** Campos que tienen que ser mayores que cero. */
const POSITIVE_FIELDS = new Set(['area', 'price']);

/**
 * Valida el cuerpo de una propiedad. Los rechazos de un entero con decimales y de una superficie o un precio que
 * no son mayores que cero salen con su propio código (`INTEGER_REQUIRED`, `MUST_BE_POSITIVE`) y el campo; el
 * resto sigue el camino común.
 */
export function parsePropertyInput(schema: ZodTypeAny, data: unknown, message: string): any {
  const result = schema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? '');
      if (INTEGER_FIELDS.has(field) && issue.code === 'invalid_type' && issue.expected === 'integer') {
        throw new BadRequestException({ error: 'INTEGER_REQUIRED', message: `${field} must be a whole number`, field });
      }
      if (POSITIVE_FIELDS.has(field) && issue.code === 'too_small') {
        throw new BadRequestException({ error: 'MUST_BE_POSITIVE', message: `${field} must be greater than zero`, field });
      }
    }
  }
  return parseOrThrow(schema, data, message);
}
