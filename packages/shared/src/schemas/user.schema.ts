import { z } from 'zod';
import { AccessLinkPurpose, UserRole } from '../enums';

export const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  role: z.nativeEnum(UserRole),
});

/** Los roles de un usuario del equipo: entre uno y siete, del enum y sin repetidos. Los permisos son la unión. */
export const UserRolesSchema = z
  .array(z.nativeEnum(UserRole))
  .min(1)
  .max(Object.values(UserRole).length)
  .refine((roles) => new Set(roles).size === roles.length, { message: 'Roles must not repeat' });

/** `PATCH /users/:id/roles`: reemplaza todos los roles del usuario. */
export const UpdateUserRolesSchema = z.object({ roles: UserRolesSchema }).strict();

/**
 * Invitar: `roles`, o el `role` único de antes (que vale como lista de uno). Devuelve siempre `{ email, roles }`; mandar
 * los dos es ambiguo y se rechaza.
 */
export const InviteUserSchema = z
  .object({
    email: z.string().trim().email(),
    role: z.nativeEnum(UserRole).optional(),
    roles: UserRolesSchema.optional(),
  })
  .refine((data) => (data.role === undefined) !== (data.roles === undefined), {
    message: 'Send either roles or role',
    path: ['roles'],
  })
  .transform(({ email, role, roles }) => ({ email, roles: roles ?? [role as UserRole] }));

/** Mínimo y máximo de una contraseña nueva, en un solo lugar para API y web. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

// Los mensajes son claves i18n: la web las traduce con `useSchemaMessages`.
const newPassword = z
  .string()
  .min(1, { message: 'auth.passwordFields.required' })
  .min(PASSWORD_MIN_LENGTH, { message: 'auth.passwordFields.tooShort' })
  .max(PASSWORD_MAX_LENGTH, { message: 'auth.passwordFields.tooLong' });

const required = z.string().trim().min(1, { message: 'validation.required' });
const email = z
  .string()
  .trim()
  .min(1, { message: 'validation.required' })
  .email({ message: 'validation.email.invalid' });

/** Agrega la confirmación de la contraseña nueva a un esquema de formulario. */
function withConfirmation<S extends z.ZodTypeAny>(schema: S, field: string) {
  return schema.refine(
    (data: Record<string, unknown>) => data.confirmPassword === data[field],
    { message: 'validation.passwordMismatch', path: ['confirmPassword'] },
  );
}

export const UpdateUserSchema = z.object({
  role: z.nativeEnum(UserRole),
});

const personName = required.max(100);

/** `PATCH /users/:id/profile`: el Admin corrige el nombre de otro usuario. El nombre no es una credencial. */
export const UpdateUserProfileSchema = z.object({ firstName: personName, lastName: personName }).strict();

/** `POST /users/:id/email-change` (Admin): el correo nuevo, que se confirma desde un enlace que va a esa dirección. */
export const StartEmailChangeSchema = z
  .object({ newEmail: email.max(254), currentPassword: z.string().min(1).optional() })
  .strict();

/** `POST /users/me/email-change`: lo mismo, con la contraseña actual como verificación. */
export const StartOwnEmailChangeSchema = z.object({
  newEmail: email.max(254),
  currentPassword: z.string().min(1, { message: 'validation.required' }),
}).strict();

export const AcceptInvitationSchema = z.object({
  token: z.string().min(1),
  password: newPassword,
  firstName: required.max(100),
  lastName: required.max(100),
});

/**
 * Activar un enlace de acceso (`POST /access/complete`): el token, la contraseña y, si el enlace lo pide (`needsName`),
 * el nombre. Los tres de la invitación del equipo.
 */
export const CompleteAccessSchema = z.object({
  token: z.string().min(1),
  password: newPassword,
  firstName: required.max(100).optional(),
  lastName: required.max(100).optional(),
});

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, { message: 'validation.required' }),
  newPassword,
});

export const PasswordResetRequestSchema = z.object({ email });

export const PasswordResetConfirmSchema = z.object({
  token: z.string().min(1),
  newPassword,
});

/** Formularios de la web: los mismos campos que la API más la confirmación de la contraseña. */
export const InviteUserFormSchema = z.object({
  email,
  roles: z
    .array(z.nativeEnum(UserRole, { errorMap: () => ({ message: 'users.rolesMulti.required' }) }))
    .min(1, { message: 'users.rolesMulti.required' }),
});

export const AcceptInvitationFormSchema = withConfirmation(
  z.object({
    firstName: required.max(100),
    lastName: required.max(100),
    password: newPassword,
    confirmPassword: z.string(),
  }),
  'password',
);

/** Activar el acceso al portal (invitación o contraseña nueva): solo la contraseña, repetida. */
export const ActivatePortalFormSchema = withConfirmation(
  z.object({ password: newPassword, confirmPassword: z.string() }),
  'password',
);

export const ChangePasswordFormSchema = withConfirmation(
  ChangePasswordSchema.extend({ confirmPassword: z.string() }),
  'newPassword',
);

export const PasswordResetFormSchema = withConfirmation(
  z.object({ newPassword, confirmPassword: z.string() }),
  'newPassword',
);

export const USER_STATUSES = {
  Invited: 'invited',
  Active: 'active',
  Inactive: 'inactive',
} as const;

/** Estado visible de una persona del equipo en el listado. */
export type UserStatus = (typeof USER_STATUSES)[keyof typeof USER_STATUSES];

export interface TeamMember {
  /** Id del usuario; para una invitación pendiente, el de la invitación. */
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  /** Rol principal (el primero de `roles` por prioridad). Se mantiene mientras la web lea un solo rol. */
  role: UserRole;
  /** Todos los roles: los permisos son la unión. */
  roles: UserRole[];
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  /** Solo en invitaciones pendientes. */
  invitationExpiresAt: string | null;
  invitationExpired: boolean;
  /** Por qué venció una invitación pendiente: `EMAIL_REGISTERED` si el correo ya tiene cuenta (aceptó otra invitación). */
  invitationExpiredReason?: 'EMAIL_REGISTERED' | null;
  /** Correo nuevo que espera confirmación (cambio de correo pendiente de un usuario); el login sigue con `email`. */
  pendingEmail?: string | null;
  /** La cuenta se creó con un enlace copiado a mano y su dueño todavía no probó que controla el correo: no puede ingresar. */
  emailVerificationPending?: boolean;
}

/**
 * Respuesta de pedir un cambio de correo. El enlace (`link`) solo viaja al Admin que lo pide para otro y solo si el
 * correo no pudo salir: quien cambia el propio nunca lo recibe, porque el correo nuevo se prueba abriéndolo desde allí.
 */
export interface EmailChangeRequest {
  newEmail: string;
  expiresAt: string;
  emailQueued: boolean;
  link?: string;
}

/** Respuesta de invitar, reenviar o generar un enlace de recupero (solo Admin). */
export interface ShareableLink {
  id: string;
  email: string;
  /** Rol principal de la invitación (ver `TeamMember.role`). */
  role?: UserRole;
  roles?: UserRole[];
  expiresAt: string;
  /** Token en claro, visible una única vez. */
  token: string;
  /** Enlace listo para compartir. */
  link: string;
  /**
   * `true` si además quedó en la bandeja de salida para mandarse por correo
   * (hay servicio de correo). Sale según MESSAGING_MODE; el estado se ve en
   * Mensajería.
   */
  emailQueued: boolean;
}

/** Para quién es un enlace de acceso (`POST /access/inspect`): lo único que ve quien tiene el token. */
export interface AccessInspection {
  purpose: `${AccessLinkPurpose}`;
  agencyName: string;
  /** El correo del destinatario con el medio tapado (`a***@dominio.com`). */
  emailMasked: string;
  /** `true` si la activación pide nombre y apellido (la invitación al equipo). */
  needsName: boolean;
  /** Portales a los que entra la persona (invitación del portal); el correo dice «portal de inquilinos», «de titulares» o «de clientes». */
  portals?: { inquilino: boolean; titular: boolean };
}

/** Respuesta de «Reenviar verificación» (equipo o portal): el enlace nunca vuelve, llega solo al correo de la cuenta. */
export interface EmailVerificationResend {
  emailQueued: boolean;
}

/**
 * Respuesta de invitar, reenviar o «Copiar enlace» del equipo. El token y el enlace solo vienen si el correo no pudo
 * salir (`emailQueued: false`) o con «Copiar enlace»: si el correo sale, el secreto no pasa por la pantalla del Admin.
 */
export type InvitationLink = Omit<ShareableLink, 'token' | 'link'> & { token?: string; link?: string };
