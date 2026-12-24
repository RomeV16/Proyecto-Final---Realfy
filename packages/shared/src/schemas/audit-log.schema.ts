import { z } from 'zod';
import { multiValue } from './multi-value';

export const AUDIT_ACTIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;

/** Filtros de opciones de `GET /audit-logs`: cada uno admite varios valores. */
export const AuditLogFilterSchema = z.object({
  entity: multiValue(z.string().min(1).max(80)),
  action: multiValue(z.enum(AUDIT_ACTIONS)),
  userId: multiValue(z.string().uuid()),
});
