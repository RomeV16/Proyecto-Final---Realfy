import { z } from 'zod';
import { deletedFilterFields, resolveDeletedFilter } from './deleted-filter.schema';
import {
  PropertyType,
  PropertyOperationType,
  PropertyState,
  Currency,
} from '../enums';
import { externalRefSchema } from './person.schema';
import { MAX_MONEY_AMOUNT } from '../number-input';
import { multiEnum } from './multi-value';

// ─── Property Operation ─────────────────────────────────

/** Estados en los que una operación puede nacer: el resto lo fijan un contrato o una venta. */
export const INITIAL_OPERATION_STATES = [PropertyState.Borrador, PropertyState.Disponible] as const;

/**
 * Precio de una operación, como el resto de los importes de la API: texto decimal con punto, hasta 13 enteros y 2
 * decimales, mayor que cero, y viaja como texto (sin coma flotante). Un número JSON se sigue aceptando si su texto cabe
 * en esa forma (los clientes de antes lo mandaban así); con más decimales, o uno que no se escribe exacto, se rechaza.
 */
export const operationPriceSchema = z
  .union([z.string(), z.number().transform(String)])
  .pipe(z.string().regex(/^\d{1,13}(\.\d{1,2})?$/, 'Must be a decimal with up to 13 integer digits and 2 places'))
  .refine((v) => /[1-9]/.test(v), 'Price must be positive');

/** Datos de una operación nueva; el alta de propiedad los acepta como `initialOperation`. */
export const PropertyOperationInputSchema = z.object({
  operationType: z.nativeEnum(PropertyOperationType),
  state: z.enum(INITIAL_OPERATION_STATES).optional(),
  price: operationPriceSchema.optional(),
  currency: z.nativeEnum(Currency).default(Currency.ARS),
});

export const CreatePropertyOperationSchema = PropertyOperationInputSchema.extend({
  propertyId: z.string().uuid(),
});

export const TransitionPropertyStateSchema = z.object({
  operationId: z.string().uuid(),
  toState: z.nativeEnum(PropertyState),
});

/** Lo que el cliente manda para mover una operación (el `operationId` va en la ruta). */
export type TransitionOperationBody = Omit<z.input<typeof TransitionPropertyStateSchema>, 'operationId'>;

// ─── Property CRUD ──────────────────────────────────────

export const CreatePropertySchema = z.object({
  title: z.string().min(1).max(300),
  description: z.string().max(5000).optional(),
  type: z.nativeEnum(PropertyType),

  // Address
  street: z.string().max(300).optional(),
  number: z.string().max(20).optional(),
  floor: z.string().max(10).optional(),
  apartment: z.string().max(10).optional(),
  city: z.string().max(200).optional(),
  province: z.string().max(200).optional(),
  zipCode: z.string().max(20).optional(),
  country: z.string().max(100).default('Argentina'),

  // Geolocation
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),

  // Characteristics
  area: z.number().positive().optional(),
  rooms: z.number().int().min(0).optional(),
  bedrooms: z.number().int().min(0).optional(),
  bathrooms: z.number().int().min(0).optional(),
  garages: z.number().int().min(0).optional(),
  age: z.number().int().min(0).optional(),
  orientation: z.string().max(50).optional(),
  amenities: z.array(z.string().max(100)).default([]),

  // Pricing
  price: z.number().positive().max(MAX_MONEY_AMOUNT).optional(),
  currency: z.nativeEnum(Currency).default(Currency.ARS),

  // Catastro, edificio y referencia externa
  cadastralId: z.string().max(100).optional().nullable(),
  parentPropertyId: z.string().uuid().optional().nullable(),
  externalRef: externalRefSchema.optional().nullable(),

  // Operación inicial: se crea junto con la propiedad, en una sola transacción
  initialOperation: PropertyOperationInputSchema.optional(),
});

/**
 * Edición: todo es opcional y los campos que no son obligatorios aceptan `null`
 * para vaciarse (un `undefined` significa "no tocar").
 */
export const UpdatePropertySchema = CreatePropertySchema.omit({ initialOperation: true })
  .partial()
  .extend({
    description: z.string().max(5000).nullable().optional(),
    street: z.string().max(300).nullable().optional(),
    number: z.string().max(20).nullable().optional(),
    floor: z.string().max(10).nullable().optional(),
    apartment: z.string().max(10).nullable().optional(),
    city: z.string().max(200).nullable().optional(),
    province: z.string().max(200).nullable().optional(),
    zipCode: z.string().max(20).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    area: z.number().positive().nullable().optional(),
    rooms: z.number().int().min(0).nullable().optional(),
    bedrooms: z.number().int().min(0).nullable().optional(),
    bathrooms: z.number().int().min(0).nullable().optional(),
    garages: z.number().int().min(0).nullable().optional(),
    age: z.number().int().min(0).nullable().optional(),
    orientation: z.string().max(50).nullable().optional(),
    price: z.number().positive().max(MAX_MONEY_AMOUNT).nullable().optional(),
  });

// ─── Property Filtering ─────────────────────────────────

export const PropertyFilterSchema = z.object({
  /** Tipo, operación y estado admiten varias opciones (repetido o separado por comas). */
  type: multiEnum(PropertyType),
  operationType: multiEnum(PropertyOperationType),
  state: multiEnum(PropertyState),
  city: z.string().optional(),
  province: z.string().optional(),
  minPrice: z.number().nonnegative().optional(),
  maxPrice: z.number().nonnegative().optional(),
  currency: z.nativeEnum(Currency).optional(),
  minArea: z.number().positive().optional(),
  maxArea: z.number().positive().optional(),
  minRooms: z.number().int().min(0).optional(),
  bedrooms: z.number().int().min(0).optional(),
  ...deletedFilterFields,
  search: z.string().max(300).optional(),
  externalRef: externalRefSchema.optional(),
  parentPropertyId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'price', 'area', 'title'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).transform(resolveDeletedFilter);
