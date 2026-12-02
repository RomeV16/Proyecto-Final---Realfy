import type { PortalAccessReviewStatus } from '../enums';

/** A cuáles portales entra una persona. Se deduce de sus datos en cada pedido: no se guarda. */
export const PORTAL_KINDS = ['inquilino', 'titular'] as const;
export type PortalKind = (typeof PORTAL_KINDS)[number];

/** Resultado de `PortalAccessService.accessFor`: uno por portal. */
export type PortalAccessKinds = Record<PortalKind, boolean>;

/** `GET /portal/me`: quién es la persona del portal y a qué secciones accede. Nada más. */
export interface PortalMe {
  person: { firstName: string; lastName: string };
  access: PortalAccessKinds;
}

/**
 * Cómo va el correo de la invitación o del restablecimiento (panel «Acceso al portal»). Sale del enlace y del último
 * mensaje de la bandeja de salida que le pertenece.
 */
export const PORTAL_LINK_DELIVERY = [
  'sending',
  'sent',
  'delivered',
  'bounced',
  'failed',
  'noMailService',
  'optedOut',
  'expired',
  'notSent',
] as const;
export type PortalLinkDelivery = (typeof PORTAL_LINK_DELIVERY)[number];

/** Lo que el personal ve de la invitación abierta de una persona (sin ningún secreto). */
export interface PortalInvitationStatus {
  id: string;
  email: string;
  expiresAt: string;
  sendCount: number;
  lastSentAt: string | null;
  delivery: PortalLinkDelivery;
}

/** Por qué no se puede invitar a la persona al portal (si no se puede). */
export const PORTAL_INVITE_BLOCKERS = ['NO_EMAIL', 'NO_PORTAL', 'ALREADY_ACTIVE', 'DELETED'] as const;
export type PortalInviteBlocker = (typeof PORTAL_INVITE_BLOCKERS)[number];

/** `GET /persons/:id/portal-access`. */
export interface PersonPortalAccessView {
  personId: string;
  /** Tiene credencial (activa o no). */
  hasAccess: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  /** Correo con el que entra (el de la credencial). */
  loginEmail: string | null;
  /** Correo de la ficha, al que va la invitación. */
  email: string | null;
  /** Portales a los que entraría (o entra), deducidos hoy. */
  portals: PortalAccessKinds;
  invitation: PortalInvitationStatus | null;
  /** Hay un restablecimiento de contraseña pendiente (lo pidió la persona o el personal). */
  resetPending: boolean;
  /** `null` si se puede invitar; si no, por qué. */
  blocker: PortalInviteBlocker | null;
  /** El acceso se creó con un enlace copiado a mano y el dueño del correo todavía no lo verificó: no puede ingresar. */
  emailVerificationPending: boolean;
  /** Revisión abierta: sigue con acceso activo sin contrato vivo ni propiedad. `null` si no hay. */
  review: PortalAccessReviewView | null;
}

/** Una persona que sigue con acceso al portal sin contrato vivo (inquilino) ni propiedad (titular): decide la inmobiliaria. */
export interface PortalAccessReviewView {
  id: string;
  personId: string;
  personName: string;
  /** Portales que ya no tienen nada vivo. */
  kinds: PortalKind[];
  status: `${PortalAccessReviewStatus}`;
  detectedAt: string;
}

/**
 * Respuesta de invitar, reenviar o «Copiar enlace» del portal. `link` solo viaja si el correo no pudo salir
 * (`emailQueued: false`) o con «Copiar enlace»: si el correo sale, el secreto no pasa por la pantalla del personal.
 */
export interface PortalInvitationLink {
  id: string;
  personId: string;
  email: string;
  expiresAt: string;
  emailQueued: boolean;
  token?: string;
  link?: string;
}
