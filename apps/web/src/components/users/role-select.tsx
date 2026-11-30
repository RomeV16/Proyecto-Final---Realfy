'use client';

import { useTranslations } from 'next-intl';
import { UserRole } from '@realfy/shared';

const ROLES = Object.values(UserRole) as string[];

/** Rótulo de un rol; un valor fuera del enum se muestra tal cual para no romper la clave. */
export function useRoleLabel(): (role: string) => string {
  const t = useTranslations('users.roles');
  return (role) => (ROLES.includes(role) ? t(role as UserRole) : role);
}
