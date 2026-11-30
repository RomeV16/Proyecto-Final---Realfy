import type { FormSchema } from '@/hooks/use-zod-form';
import { amountIssue, currencyOfContext, localeOfContext, withCurrency, type AmountSpec, type NumberLocale } from '@/lib/amount-input';

/** Lo que se usa de un esquema zod compartido. */
export interface SharedSchema {
  safeParse: (input: unknown) => { success: boolean; data?: unknown; error?: { issues: { path: PropertyKey[] }[] } };
}

/**
 * Esquema de formulario a partir de uno compartido: `body` arma el cuerpo con los textos del formulario y cada
 * error va a su campo con la clave `<namespace>.errors.<campo>` (la traduce `useSchemaMessages`).
 */
export function sharedFormSchema(
  namespace: string,
  shared: SharedSchema,
  body: (values: Record<string, string>, locale: NumberLocale, currency?: string) => Record<string, unknown>,
  fallbackField: string,
  /** Campo del formulario al que va el error de un campo del cuerpo que el formulario no tiene con ese nombre. */
  fieldOf: Record<string, string> = {},
  /**
   * Campos del formulario que son números escritos: si no se entienden en el idioma de la interfaz el error dice por
   * qué (con un ejemplo) en vez del mensaje genérico del campo. Se aplican solo a los que no están vacíos y se
   * muestran aunque el esquema compartido ya haya fallado por otro campo.
   */
  numbers: Record<string, AmountSpec> = {},
): FormSchema<Record<string, unknown>> {
  return {
    safeParse(input, context) {
      const locale = localeOfContext(context);
      const currency = currencyOfContext(context);
      const values = input as Record<string, string>;
      const unreadable = Object.entries(numbers).flatMap(([field, spec]) => {
        const key = amountIssue(values[field], locale, withCurrency(spec, currencyOfContext(context, field) ?? currency));
        return key ? [{ path: [field] as PropertyKey[], message: key }] : [];
      });
      const result = shared.safeParse(body(values, locale, currency));
      if (result.success && unreadable.length === 0) return { success: true, data: result.data as Record<string, unknown> };
      // Un número que no se lee en el idioma explica por qué; los demás campos con error conservan su mensaje.
      const named = new Set(unreadable.map((i) => String(i.path[0])));
      const others = (result.success ? [] : (result.error?.issues ?? []))
        .map((issue) => {
          const raw = String(issue.path[0] ?? fallbackField);
          const field = fieldOf[raw] ?? raw;
          return { path: [field] as PropertyKey[], message: `${namespace}.errors.${field}` };
        })
        .filter((issue) => !named.has(String(issue.path[0])));
      return { success: false, error: { issues: [...unreadable, ...others] } };
    },
  };
}
