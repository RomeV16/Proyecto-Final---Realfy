'use client';

import { ActivateForm } from '@/components/auth/activate-form';
import { useLinkToken } from '@/lib/link-token';

/**
 * Activación de un enlace de acceso. El token llega en el fragmento (`#t=`), que no llega a ningún servidor ni al
 * `Referer`; uno de antes, en `?token=`. Se lee en el navegador y se borra de la dirección enseguida.
 */
export default function ActivatePage() {
  const token = useLinkToken();
  if (token === undefined) return null;
  return (
    <>
      <meta name="referrer" content="no-referrer" />
      <ActivateForm token={token} />
    </>
  );
}
