import { z } from 'zod';
import { MAX_MONEY_INTEGER_DIGITS, readCoordinate, readUserNumber, type NumberLocale, type NumberReadError, type NumberReadOptions } from '../number-input';

// Web-form schema for property create/edit.
// Error messages are i18n keys — translate client-side via t(message).

/** Mensaje (clave i18n) de cada rechazo del lector de números. */
const NUMBER_MESSAGE: Record<NumberReadError, string> = {
  invalid: 'validation.invalidNumber',
  decimalSeparator: 'validation.numberSeparator',
  tooManyDecimals: 'validation.numberTooManyDecimals',
  integer: 'validation.integerOnly',
  positive: 'validation.mustBePositive',
  negative: 'validation.mustBePositive',
  tooLarge: 'validation.numberTooLarge',
  ambiguousGroup: 'validation.numberGroupAmbiguous',
};

/** Campo numérico de texto: vacío o un número que lee `readUserNumber` con esas reglas. */
function numberField(locale: NumberLocale, options: NumberReadOptions = {}) {
  return z
    .string()
    .superRefine((value, ctx) => {
      const result = readUserNumber(value, locale, options);
      if (result.ok === false) ctx.addIssue({ code: 'custom', message: NUMBER_MESSAGE[result.reason] });
    })
    .optional();
}

/** Latitud o longitud: punto decimal siempre. */
function coordinateField(limit: 90 | 180) {
  return z
    .string()
    .superRefine((value, ctx) => {
      const result = readCoordinate(value, limit);
      if (result.ok === false) {
        ctx.addIssue({ code: 'custom', message: result.reason === 'decimalSeparator' ? 'validation.coordinateSeparator' : 'validation.invalidNumber' });
      }
    })
    .optional();
}

/**
 * Esquema del formulario según el idioma de la interfaz: «1.500» es mil quinientos en español y 1,5 en inglés.
 * Los campos numéricos son de texto y los lee `readUserNumber`; hay que usar el mismo lector al armar el cuerpo.
 */
export const createPropertyFormSchema = (locale: NumberLocale) => z.object({
  title: z
    .string()
    .min(1, { message: 'validation.required' })
    .max(300, { message: 'validation.maxLength' }),
  description: z.string().max(5000, { message: 'validation.maxLength' }).optional(),
  type: z.string().min(1, { message: 'validation.required' }),

  // Address
  street: z.string().max(300, { message: 'validation.maxLength' }).optional(),
  number: z.string().max(20, { message: 'validation.maxLength' }).optional(),
  floor: z.string().max(10, { message: 'validation.maxLength' }).optional(),
  apartment: z.string().max(10, { message: 'validation.maxLength' }).optional(),
  city: z.string().max(200, { message: 'validation.maxLength' }).optional(),
  province: z.string().max(200, { message: 'validation.maxLength' }).optional(),
  postalCode: z.string().max(20, { message: 'validation.maxLength' }).optional(),
  latitude: coordinateField(90),
  longitude: coordinateField(180),
  cadastralId: z.string().max(100, { message: 'validation.maxLength' }).optional(),
  parentPropertyId: z.string().optional(),

  // Characteristics (stored as strings in the form, coerced for display)
  // Las superficies admiten decimales: «1.000» solo (¿1,000 o mil m²?) es ambiguo y se rechaza.
  totalArea: numberField(locale, { positive: true, strictGroup: true }),
  coveredArea: numberField(locale, { positive: true, strictGroup: true }),
  rooms: numberField(locale, { integer: true }),
  bedrooms: numberField(locale, { integer: true }),
  bathrooms: numberField(locale, { integer: true }),
  garages: numberField(locale, { integer: true }),
  age: numberField(locale, { integer: true }),
  orientation: z.string().max(50, { message: 'validation.maxLength' }).optional(),

  // Pricing
  price: numberField(locale, { positive: true, maxDecimals: 2, maxIntegerDigits: MAX_MONEY_INTEGER_DIGITS }),
  currency: z.string().min(1, { message: 'validation.required' }),

  amenities: z.array(z.string()).default([]),
});

export type PropertyFormInput = z.infer<ReturnType<typeof createPropertyFormSchema>>;
