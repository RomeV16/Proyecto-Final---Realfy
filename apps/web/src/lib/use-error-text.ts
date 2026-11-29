'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { ApiRequestError } from '@/lib/api-client';

/**
 * Texto de un error de la API para mostrar en un aviso propio (un toast, una etiqueta): la traducción de
 * su código (`errors.codes.<código>`) si existe; si no, el mensaje que trae la API y, como último recurso,
 * el texto de respaldo (o este directamente con `apiMessage: false`). Para un aviso completo conviene `ErrorNotice`, que hace lo mismo.
 */
export function useErrorText(): (error: unknown, fallback: string, options?: { apiMessage?: boolean }) => string {
  const t = useTranslations('errors');
  return useCallback(
    (error: unknown, fallback: string, options: { apiMessage?: boolean } = {}) => {
      if (!(error instanceof ApiRequestError)) return fallback;
      if (error.errorCode && t.has(`codes.${error.errorCode}`)) return t(`codes.${error.errorCode}`);
      // `apiMessage: false`: sin traducción va el respaldo en el idioma de la pantalla (los rechazos de la subida vienen en inglés).
      return options.apiMessage === false ? fallback : error.message || fallback;
    },
    [t],
  );
}
