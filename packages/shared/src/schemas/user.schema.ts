import { z } from 'zod';
import { UserRole } from '../enums';

export const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  role: z.nativeEnum(UserRole),
});

export const InviteUserSchema = z.object({
  email: z.string().trim().email(),
  role: z.nativeEnum(UserRole),
});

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

export const AcceptInvitationSchema = z.object({
  token: z.string().min(1),
  password: newPassword,
  firstName: required.max(100),
  lastName: required.max(100),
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
  role: z.nativeEnum(UserRole, { errorMap: () => ({ message: 'users.modal.roleRequired' }) }),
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
