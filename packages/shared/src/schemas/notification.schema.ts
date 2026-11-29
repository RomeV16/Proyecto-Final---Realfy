import { z } from 'zod';

export const NotificationFilterSchema = z
  .object({
  isRead: z.union([z.boolean(), z.string().transform((v) => v === 'true')]).optional(),
  type: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Cursor: trae los avisos anteriores a este (fecha y id del último que ya se ve), sin depender de `page`. */
  before: z.string().datetime().optional(),
  beforeId: z.string().uuid().optional(),
})
  .refine((f) => (f.before === undefined) === (f.beforeId === undefined), {
    message: 'before and beforeId go together',
    path: ['beforeId'],
  });
