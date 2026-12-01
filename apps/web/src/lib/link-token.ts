'use client';

import { useEffect, useState } from 'react';

/**
 * Hasta cuándo se acepta un token en `?token=`: los enlaces de invitaciones mandadas antes del enlace en el fragmento
 * (siete días de vigencia, más la gracia). Pasada esta fecha un `?token=` se descarta (se borra de la dirección y no se usa).
 */
export const LEGACY_TOKEN_QUERY_UNTIL = '2027-01-31T23:59:59-03:00';

/**
 * Token de un enlace de un solo uso (invitación). Se lee del fragmento (`#t=…`), que no llega a ningún servidor ni al
 * encabezado `Referer`; un enlace de antes lo trae en `?token=` y sirve solo hasta `LEGACY_TOKEN_QUERY_UNTIL`. En cuanto se lee se borra de la
 * dirección, para que no quede en el historial ni en una captura de pantalla.
 *
 * Devuelve `undefined` mientras se lee (en el servidor no hay dirección), `null` si el enlace no trae token.
 */
export function useLinkToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const url = new URL(window.location.href);
    const fromHash = new URLSearchParams(url.hash.replace(/^#/, '')).get('t');
    const fromQuery = url.searchParams.get('token');
    const legacyOpen = Date.now() <= Date.parse(LEGACY_TOKEN_QUERY_UNTIL);
    const found = fromHash || (legacyOpen ? fromQuery : null) || null;
    if (fromHash !== null || fromQuery !== null) {
      url.hash = '';
      url.searchParams.delete('token');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    }
    setToken(found);
  }, []);

  return token;
}
