import type { FormSchema } from '@/hooks/use-zod-form';
import { amountIssue, localeOfContext, type AmountSpec, type NumberLocale } from '@/lib/amount-input';

interface SharedSchema {
  safeParse(
    input: unknown,
  ): { success: true; data: unknown } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

/**
 * Adapta un esquema compartido de la API a un formulario: `normalize` pasa los textos del formulario al cuerpo
 * que la API espera (vacío -> omitido o nulo) y los mensajes del esquema, que están en inglés, se reemplazan
 * por la clave `parties.errors.<campo>`, que `useSchemaMessages` traduce.
 */
export function partyFormSchema<D>(schema: SharedSchema, normalize: (values: any, locale: NumberLocale) => unknown,
  /** Campo del formulario al que corresponde un campo del cuerpo, cuando se llaman distinto. */
  fieldOf: Record<string, string> = {},
  /** Campos que son números escritos: si no se entienden en el idioma, el error dice por qué y con qué ejemplo. */
  numbers: Record<string, AmountSpec> = {},
): FormSchema<D> {
  return {
    safeParse(input, context) {
      const locale = localeOfContext(context);
      const unreadable = Object.entries(numbers).flatMap(([field, spec]) => {
        const key = amountIssue((input as Record<string, string>)[field], locale, spec);
        return key ? [{ path: [field] as PropertyKey[], message: key }] : [];
      });
      const result = schema.safeParse(normalize(input, locale));
      if (result.success && unreadable.length === 0) return { success: true, data: result.data as D };
      const named = new Set(unreadable.map((i) => String(i.path[0])));
      const others = (result.success ? [] : result.error.issues)
        .map((issue) => ({
          path: [fieldOf[String(issue.path[0])] ?? issue.path[0]] as PropertyKey[],
          message: `parties.errors.${String(issue.path[0] ?? 'invalid')}`,
        }))
        .filter((issue) => !named.has(String(issue.path[0])));
      return { success: false, error: { issues: [...unreadable, ...others] } };
    },
  };
}

/** Texto vacío -> `null` (campo que se limpia). */
export const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
