import { z } from 'zod';
import { deletedFilterFields, resolveDeletedFilter } from './deleted-filter.schema';
import { PersonRole, FiscalCondition, PersonType, PayoutMethod, Currency, PortalAudience, PersonDocumentKind } from '../enums';
import { multiEnum } from './multi-value';
import { cuitDigits, isValidCuit } from '../cuit';

// ─── CUIT/CUIL ──────────────────────────────────────────

// La validación del dígito verificador es una sola (`isValidCuit`, en `../cuit`).
export { cuitDigits } from '../cuit';

/**
 * Forma única en que se guarda un CUIT/CUIL: `XX-XXXXXXXX-X`, la misma que
 * muestra y escribe la pantalla. Lo que no tiene 11 dígitos queda como vino
 * (la validación lo rechaza antes). Dos escrituras del mismo número dan el
 * mismo texto, así que el índice único `(tenantId, cuit)` las reconoce.
 */
export function canonicalCuit(cuit: string): string {
  const d = cuitDigits(cuit);
  if (!/^\d{11}$/.test(d)) return cuit.trim();
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
}

/** Largo máximo del texto de un CUIT tal como se escribe (11 dígitos más separadores). */
export const CUIT_INPUT_MAX = 20;

/** CUIT del cuerpo de un pedido: validado y en su forma única; vacío es "sin CUIT". */
export const cuitField = z
  .string()
  .max(CUIT_INPUT_MAX)
  .optional()
  .nullable()
  .refine((val) => !val || isValidCuit(val), { message: 'Invalid CUIT/CUIL check digit' })
  .transform((val) => (val ? canonicalCuit(val) : val === undefined ? undefined : null));

// ─── Person CRUD ────────────────────────────────────────

const cbuSchema = z.string().regex(/^\d{22}$/, 'CBU must be exactly 22 digits');

/** Identificador de otro sistema (legado, planilla); único por inmobiliaria. */
export const externalRefSchema = z.string().trim().min(1).max(100);

/** Los datos de la ficha de una persona (sin sus roles). */
export const PersonFieldsSchema = z.object({
  firstName: z.string().min(1).max(200),
  lastName: z.string().min(1).max(200),
  email: z.string().email().max(300).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  phone2: z.string().max(50).optional().nullable(),
  cuit: cuitField,
  fiscalCondition: z.nativeEnum(FiscalCondition).optional().nullable(),
  personType: z.nativeEnum(PersonType).optional(),
  dni: z.string().max(20).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  maritalStatus: z.string().max(50).optional().nullable(),
  nationality: z.string().max(100).optional().nullable(),
  payoutMethod: z.nativeEnum(PayoutMethod).optional().nullable(),
  externalRef: externalRefSchema.optional().nullable(),
  // Atajo de compatibilidad: estos tres campos se guardan como la cuenta
  // predeterminada en pesos (PersonBankAccount); no hay columnas propias.
  bankName: z.string().max(200).optional().nullable(),
  cbu: cbuSchema.optional().nullable(),
  bankAlias: z.string().max(200).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

/**
 * Roles que se pueden elegir al dar de alta una persona. Proveedor e interesado necesitan su perfil o su consulta, que
 * nacen en sus propias pantallas: la API los rechaza con `ROLE_REQUIRES_OWN_FLOW`.
 */
export const PERSON_CREATE_ROLES: readonly PersonRole[] = [
  PersonRole.Propietario,
  PersonRole.Inquilino,
  PersonRole.Garante,
  PersonRole.Comprador,
  PersonRole.Apoderado,
];

/**
 * Ids de las personas con el mismo correo o teléfono que quien escribe vio y confirmó que son otras: sin ellos, el
 * alta o el cambio responde 409 `PERSON_POSSIBLE_DUPLICATE` con las coincidencias.
 */
export const AcknowledgeDuplicatesSchema = z.array(z.string().uuid()).max(50).optional();

/** Alta: los datos de la ficha más, opcionalmente, sus roles (sin repetidos). */
export const CreatePersonSchema = PersonFieldsSchema.extend({
  acknowledgeDuplicates: AcknowledgeDuplicatesSchema,
  roles: z
    .array(z.nativeEnum(PersonRole))
    .max(Object.values(PersonRole).length)
    .refine((roles) => new Set(roles).size === roles.length, { message: 'Roles must not repeat' })
    .optional(),
});

/** Edición de la ficha: los roles se cambian en `/persons/:id/roles`, no acá. */
export const UpdatePersonSchema = PersonFieldsSchema.partial().extend({ acknowledgeDuplicates: AcknowledgeDuplicatesSchema });

/**
 * `POST /persons/match`: los datos de identidad y de contacto de un alta o de un cambio. `excludeId` es la persona que
 * se edita (no coincide consigo misma).
 */
export const MatchPersonSchema = z
  .object({
    cuit: z.string().max(20).optional().nullable(),
    /** El CUIT/CUIL ya guardado de la persona que se edita: solo sirve para comparar con el del otro dueño del DNI. */
    ownCuit: z.string().max(20).optional().nullable(),
    dni: z.string().max(20).optional().nullable(),
    personType: z.nativeEnum(PersonType).optional().nullable(),
    email: z.string().max(300).optional().nullable(),
    phone: z.string().max(50).optional().nullable(),
    phone2: z.string().max(50).optional().nullable(),
    excludeId: z.string().uuid().optional(),
  })
  .strict();

// ─── Person Filtering ───────────────────────────────────

export const PersonFilterSchema = z.object({
  search: z.string().max(300).optional(),
  /** Uno o varios roles (repetido o separado por comas): alcanza con tener cualquiera. */
  role: multiEnum(PersonRole),
  fiscalCondition: z.nativeEnum(FiscalCondition).optional(),
  personType: multiEnum(PersonType),
  externalRef: externalRefSchema.optional(),
  /** `true`: solo quienes tienen acceso al portal activo; `false`: solo quienes no lo tienen. Lo usa el personal que gestiona el acceso. */
  portalAccess: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  ...deletedFilterFields,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'firstName', 'lastName'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).transform(resolveDeletedFilter);

// ─── Role Assignment ────────────────────────────────────

export const AssignPersonRoleSchema = z.object({
  role: z.nativeEnum(PersonRole),
  propertyId: z.string().uuid().optional().nullable(),
  guarantorForPersonId: z.string().uuid().optional().nullable(),
});

// ─── Bank Accounts ──────────────────────────────────────

export const CreatePersonBankAccountSchema = z.object({
  currency: z.nativeEnum(Currency),
  bankName: z.string().max(200).optional().nullable(),
  cbu: cbuSchema.optional().nullable(),
  alias: z.string().max(200).optional().nullable(),
  holder: z.string().max(200).optional().nullable(),
  /** Si se omite, la primera cuenta de cada moneda queda como predeterminada. */
  isDefault: z.boolean().optional(),
});

/** La moneda no se cambia: se crea otra cuenta. */
export const UpdatePersonBankAccountSchema = CreatePersonBankAccountSchema.omit({
  currency: true,
}).partial();

// ─── Documents ──────────────────────────────────────────

/** Un campo de texto de un formulario multipart llega como texto: `Inquilino,Propietario` o vacío. */
const audienceList = z.preprocess(
  (value) => (typeof value === 'string' ? value.split(',').map((v) => v.trim()).filter(Boolean) : value),
  z
    .array(z.nativeEnum(PortalAudience))
    .max(10)
    .transform((list) => [...new Set(list)]),
);

/** Campos de texto de la subida de un documento (el archivo va aparte): el tipo es obligatorio. */
export const UploadPersonDocumentSchema = z.object({
  kind: z.nativeEnum(PersonDocumentKind),
  sharedWith: audienceList.optional().default([]),
});

/** Cambia el tipo o con quién se comparte; el contenido no se reemplaza (se sube otro y se elimina el anterior). */
export const UpdatePersonDocumentSchema = z
  .object({
    kind: z.nativeEnum(PersonDocumentKind).optional(),
    sharedWith: audienceList.optional(),
  })
  .strict()
  .refine((value) => value.kind !== undefined || value.sharedWith !== undefined, { message: 'Nothing to update' });
