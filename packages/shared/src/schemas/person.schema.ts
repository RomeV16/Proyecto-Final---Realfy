import { z } from 'zod';
import { deletedFilterFields, resolveDeletedFilter } from './deleted-filter.schema';
import { PersonRole, FiscalCondition, PersonType, PayoutMethod, Currency } from '../enums';
import { multiEnum } from './multi-value';

// ─── CUIT/CUIL Validation ───────────────────────────────

/**
 * Argentine CUIT/CUIL check-digit validation.
 * Format: XX-XXXXXXXX-X where the last digit is a check digit.
 *
 * Algorithm:
 * 1. Strip dashes → 11 digits
 * 2. Multiply each of the first 10 digits by weights [5,4,3,2,7,6,5,4,3,2]
 * 3. Sum products, mod 11 → remainder
 * 4. Check digit = 11 - remainder (with special cases: 11→0, 10→invalid for most prefixes)
 */
export function validateCuit(cuit: string): boolean {
  // Con o sin guiones, puntos o espacios: se validan los dígitos, los mismos que `canonicalCuit` guarda
  const clean = cuitDigits(cuit);
  if (!/^\d{11}$/.test(clean)) return false;

  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const digits = clean.split('').map(Number);

  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += digits[i] * weights[i];
  }

  const remainder = sum % 11;
  const checkDigit = 11 - remainder;

  // Special cases
  if (checkDigit === 11) return digits[10] === 0;
  if (checkDigit === 10) return false; // invalid CUIT
  return digits[10] === checkDigit;
}

/**
 * El CUIT/CUIL sin los separadores habituales (espacios, puntos y guiones). Cualquier otro carácter que
 * no sea un dígito queda, y hace inválido el CUIT: la validación y la forma única usan este mismo criterio.
 */
export function cuitDigits(cuit: string): string {
  return cuit.replace(/[\s.\-]/g, '');
}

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
  .refine((val) => !val || validateCuit(val), { message: 'Invalid CUIT/CUIL check digit' })
  .transform((val) => (val ? canonicalCuit(val) : val === undefined ? undefined : null));

// ─── Person CRUD ────────────────────────────────────────

const cbuSchema = z.string().regex(/^\d{22}$/, 'CBU must be exactly 22 digits');

/** Identificador de otro sistema (legado, planilla); único por inmobiliaria. */
export const externalRefSchema = z.string().trim().min(1).max(100);

export const CreatePersonSchema = z.object({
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

export const UpdatePersonSchema = CreatePersonSchema.partial();

// ─── Person Filtering ───────────────────────────────────

export const PersonFilterSchema = z.object({
  search: z.string().max(300).optional(),
  /** Uno o varios roles (repetido o separado por comas): alcanza con tener cualquiera. */
  role: multiEnum(PersonRole),
  fiscalCondition: z.nativeEnum(FiscalCondition).optional(),
  personType: multiEnum(PersonType),
  externalRef: externalRefSchema.optional(),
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
