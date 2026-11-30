import { sortUserRoles } from '@realfy/shared';
import { userRoles } from './permissions';

/** Traductor de `users.roles` (el de `useTranslations('users.roles')`). */
export interface RoleTranslator {
  (key: string): string;
  has(key: string): boolean;
}

/**
 * Los rótulos de los roles de un usuario, en el orden de prioridad (Admin, Gerente, Liquidaciones, Ventas, Soporte,
 * Marketing, Lectura) y sin repetidos. Un valor que no es un rol del equipo se muestra tal cual, al final.
 */
export function roleLabels(
  user: { roles?: readonly string[]; role?: string } | null | undefined,
  t: RoleTranslator,
): string[] {
  const roles = userRoles(user);
  const known = sortUserRoles(roles);
  const unknown = [...new Set(roles.filter((r) => !(known as string[]).includes(r)))];
  return [...known, ...unknown].map((role) => (t.has(role) ? t(role) : role));
}
