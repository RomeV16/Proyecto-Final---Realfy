import { UserRole } from './enums';

/**
 * Orden de los roles del equipo, del más amplio al más acotado. Define el **rol principal** de un usuario con varios
 * roles: el primero de los suyos en este orden. El principal solo se usa para mostrar y para la columna `role` que
 * conserva la base durante la transición a roles múltiples (la mantiene un disparador con la misma regla,
 * `realfy_primary_role`); los permisos se deciden siempre con todos los roles.
 */
export const USER_ROLE_PRIORITY: readonly UserRole[] = [
  UserRole.Admin,
  UserRole.Gerente,
  UserRole.Liquidaciones,
  UserRole.Ventas,
  UserRole.Soporte,
  UserRole.Marketing,
  UserRole.Lectura,
];

const RANK = new Map<string, number>(USER_ROLE_PRIORITY.map((role, i) => [role, i]));

/** Los roles dados sin repetidos ni valores desconocidos, en el orden de {@link USER_ROLE_PRIORITY}. */
export function sortUserRoles(roles: readonly unknown[]): UserRole[] {
  const known = new Set(roles.filter((r): r is UserRole => typeof r === 'string' && RANK.has(r)));
  return [...known].sort((a, b) => RANK.get(a)! - RANK.get(b)!);
}

/** El rol principal: el primero de los del usuario en el orden de prioridad, o `null` si no tiene ninguno conocido. */
export function primaryUserRole(roles: readonly unknown[]): UserRole | null {
  return sortUserRoles(roles)[0] ?? null;
}

/** Si alguno de los roles del usuario está entre los permitidos: los permisos de varios roles se suman (unión). */
export function hasAnyUserRole(roles: readonly string[] | null | undefined, allowed: readonly string[]): boolean {
  if (!roles?.length) return false;
  return roles.some((role) => allowed.includes(role));
}

/** Los roles como texto para un registro (`Liquidaciones,Ventas`), en orden de prioridad; sin roles, `null`. */
export function userRolesLabel(roles: readonly unknown[]): string | null {
  const sorted = sortUserRoles(roles);
  return sorted.length ? sorted.join(',') : null;
}

/**
 * Los roles de un usuario autenticado, leídos solo de su lista `roles`. Un objeto con el `role` único de antes y sin
 * `roles` no tiene permisos: así ningún camino viejo decide con un solo rol sin que se note.
 */
export function userRolesOf(user: { roles?: unknown } | null | undefined): UserRole[] {
  return Array.isArray(user?.roles) ? sortUserRoles(user.roles) : [];
}
