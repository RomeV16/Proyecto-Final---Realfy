'use client';

import { AcceptInvitationForm } from '@/components/auth/accept-invitation-form';
import { useLinkToken } from '@/lib/link-token';

/**
 * El enlace de invitación trae el token en el fragmento (`#t=`); uno de antes, en `?token=`. Se lee en el navegador y
 * se borra de la dirección enseguida (`useLinkToken`).
 */
export default function AcceptInvitationPage() {
  const token = useLinkToken();
  if (token === undefined) return null;
  return (
    <>
      <meta name="referrer" content="no-referrer" />
      <AcceptInvitationForm token={token} />
    </>
  );
}
