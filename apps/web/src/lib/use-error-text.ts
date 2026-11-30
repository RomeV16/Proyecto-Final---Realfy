'use client';

import { useCallback } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ApiRequestError } from '@/lib/api-client';
import { translateApiError, translateRowError, type ErrorsTranslator, type RowError } from '@/lib/error-text';

/**
 * Traductor de códigos de error de la API: el texto de `errors.codes.<código>` con los datos (`params`) y el detalle de
 * un tercero (`detail`) que trae la respuesta, o `null` si el código no tiene traducción. Para un código que viene
 * dentro de otra respuesta (el resultado de una fila de una carga masiva) se le pasa el cuerpo de ese error.
 */
export function useApiErrorTranslator(): (code: string | undefined, body?: Record<string, unknown>) => string | null {
  const t = useTranslations('errors');
  const locale = useLocale();
  return useCallback(
    (code, body) => translateApiError(t as unknown as ErrorsTranslator, locale, code, body),
    [t, locale],
  );
}

/**
 * Texto de un error de la API para mostrar en un aviso propio (un toast, una etiqueta): la traducción de
 * su código (`errors.codes.<código>`) con sus datos si existe; si no, el mensaje que trae la API y, como último recurso,
 * el texto de respaldo (o este directamente con `apiMessage: false`). Para un aviso completo conviene `ErrorNotice`, que hace lo mismo.
 */
export function useErrorText(): (error: unknown, fallback: string, options?: { apiMessage?: boolean }) => string {
  const translate = useApiErrorTranslator();
  return useCallback(
    (error: unknown, fallback: string, options: { apiMessage?: boolean } = {}) => {
      if (!(error instanceof ApiRequestError)) return fallback;
      const translated = translate(error.errorCode, error.body);
      if (translated) return translated;
      // `apiMessage: false`: sin traducción va el respaldo en el idioma de la pantalla (los rechazos de la subida vienen en inglés).
      return options.apiMessage === false ? fallback : error.message || fallback;
    },
    [translate],
  );
}

/** Traductor de los errores por fila de una importación por lote: el texto del código con su situación y sus datos, o `null`. */
export function useRowErrorTranslator(): (error: RowError) => string | null {
  const t = useTranslations('errors');
  const locale = useLocale();
  return useCallback((error) => translateRowError(t as unknown as ErrorsTranslator, locale, error), [t, locale]);
}
