'use client';

import { useEffect, useState } from 'react';

/**
 * Token de un enlace de un solo uso (invitación). Se lee del fragmento (`#t=…`), que no llega a ningún servidor ni al
 * encabezado `Referer`; un enlace de antes lo trae en `?token=` y también sirve. En cuanto se lee se borra de la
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
    const found = fromHash || fromQuery || null;
    if (fromHash !== null || fromQuery !== null) {
      url.hash = '';
      url.searchParams.delete('token');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
    }
    setToken(found);
  }, []);

  return token;
}
