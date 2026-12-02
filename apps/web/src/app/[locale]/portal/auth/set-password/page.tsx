'use client';

import { useEffect } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useLinkToken } from '@/lib/link-token';

/**
 * Las invitaciones del portal de antes apuntan acá: la activación vive en `/activar` y el token pasa al fragmento (se
 * lee y se borra de la dirección en `useLinkToken`).
 */
export default function PortalSetPasswordPage() {
  const token = useLinkToken();
  const router = useRouter();
  useEffect(() => {
    if (token === undefined) return;
    router.replace(token ? `/activar#t=${encodeURIComponent(token)}` : '/activar');
  }, [token, router]);
  return null;
}
