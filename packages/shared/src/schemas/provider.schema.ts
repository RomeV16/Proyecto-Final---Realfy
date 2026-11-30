import { z } from 'zod';
import { AcknowledgeDuplicatesSchema, PersonFieldsSchema } from './person.schema';
import { DeletedFilterSchema } from './deleted-filter.schema';

// ─── Provider Profile CRUD ──────────────────────────────

export const CreateProviderProfileSchema = z.object({
  personId: z.string().uuid(),
  rubros: z.array(z.string().min(1).max(200)).min(1),
  coverageZones: z.array(z.string().min(1).max(200)).min(1),
  notes: z.string().max(10000).optional().nullable(),
});

export const UpdateProviderProfileSchema = z.object({
  rubros: z.array(z.string().min(1).max(200)).min(1).optional(),
  coverageZones: z.array(z.string().min(1).max(200)).min(1).optional(),
  isActive: z.union([z.boolean(), z.string().transform((v) => v === 'true')]).optional(),
  notes: z.string().max(10000).optional().nullable(),
});

// ─── Provider (persona + perfil) ────────────────────────

/**
 * Cuerpo de `POST /providers` y `PATCH /providers/:id`: los datos de la persona
 * son los mismos que valida `POST /persons` (incluido el dígito verificador del
 * CUIT) y los del perfil son los propios. `notes` es la nota del perfil; el
 * resto es de la persona. Cualquier otro campo se rechaza: nada que no esté
 * listado llega a la base.
 */
const providerPersonFields = PersonFieldsSchema.omit({ notes: true });

export const CreateProviderSchema = providerPersonFields
  .extend({
    rubros: z.array(z.string().min(1).max(200)).min(1),
    coverageZones: z.array(z.string().min(1).max(200)).min(1),
    notes: z.string().max(10000).optional().nullable(),
    acknowledgeDuplicates: AcknowledgeDuplicatesSchema,
  })
  .strict();

export const UpdateProviderSchema = providerPersonFields
  .partial()
  .extend(UpdateProviderProfileSchema.shape)
  .extend({ acknowledgeDuplicates: AcknowledgeDuplicatesSchema })
  .strict();

// ─── Provider Filtering ─────────────────────────────────

export const ProviderFilterSchema = z.object({
  rubro: z.string().optional(),
  zone: z.string().optional(),
  /** Del perfil de proveedor (pausado o activo). */
  isActive: z.union([z.boolean(), z.string().transform((v) => v === 'true')]).optional(),
  /** La persona eliminada solo se lista si se pide (`include` u `only`). */
  deleted: DeletedFilterSchema,
  search: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ─── Assign Provider to Ticket ──────────────────────────

export const AssignProviderSchema = z.object({
  providerId: z.string().uuid(),
  providerNotes: z.string().max(10000).optional().nullable(),
});
