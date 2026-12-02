import type { ZodIssue } from 'zod';
import type { ImportRowError } from '@realfy/shared';

type Params = NonNullable<ImportRowError['params']>;

/**
 * El problema de una celda del CSV como código estable más los datos de la situación (`params`): la pantalla lo traduce
 * (`errors.rowCodes.<código>`) y el mensaje original queda como respaldo para quien lee los registros.
 */
export function csvIssueCode(issue: ZodIssue): { code: string; params?: Params } {
  const field = String(issue.path[issue.path.length - 1] ?? '');
  switch (issue.code) {
    case 'invalid_type':
      if (issue.received === 'undefined' || issue.received === 'null') return { code: 'CSV_REQUIRED' };
      return { code: issue.expected === 'number' || issue.expected === 'integer' ? 'CSV_INVALID_NUMBER' : 'CSV_INVALID_VALUE' };
    case 'too_small': {
      if (issue.type === 'string') return Number(issue.minimum) <= 1 ? { code: 'CSV_REQUIRED' } : { code: 'CSV_TOO_SHORT', params: { min: Number(issue.minimum) } };
      if (issue.type === 'number' && !issue.inclusive && Number(issue.minimum) === 0) return { code: 'CSV_NOT_POSITIVE' };
      return { code: 'CSV_TOO_SMALL', params: { min: Number(issue.minimum) } };
    }
    case 'too_big':
      return issue.type === 'string' ? { code: 'CSV_TOO_LONG', params: { max: Number(issue.maximum) } } : { code: 'CSV_TOO_BIG', params: { max: Number(issue.maximum) } };
    case 'invalid_enum_value':
      return { code: 'CSV_INVALID_OPTION', params: { options: issue.options.map(String).join(', ') } };
    case 'invalid_string':
      if (issue.validation === 'email') return { code: 'CSV_INVALID_EMAIL' };
      if (field === 'cbu') return { code: 'CSV_INVALID_CBU' };
      return { code: 'CSV_INVALID_FORMAT' };
    default:
      return { code: 'CSV_INVALID_VALUE' };
  }
}

/** Un error de celda con su código y datos. */
export function csvRowError(row: number, issue: ZodIssue, value: unknown): ImportRowError {
  const { code, params } = csvIssueCode(issue);
  return { row, field: issue.path.join('.'), message: issue.message, value, code, ...(params ? { params } : {}) };
}
