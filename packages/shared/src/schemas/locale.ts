import { z } from 'zod';

/** Idiomas de la interfaz. El inglés es solo de la interfaz y de los mensajes de error: PDF, planillas y notificaciones siguen en español. */
export const UI_LOCALES = ['es', 'en'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const DEFAULT_UI_LOCALE: UiLocale = 'es';

export function isUiLocale(value: unknown): value is UiLocale {
  return typeof value === 'string' && (UI_LOCALES as readonly string[]).includes(value);
}

/** Cuerpo del pedido que guarda el idioma de la cuenta. */
export const SetLocaleSchema = z.object({ locale: z.enum(UI_LOCALES) }).strict();
export type SetLocaleInput = z.infer<typeof SetLocaleSchema>;
