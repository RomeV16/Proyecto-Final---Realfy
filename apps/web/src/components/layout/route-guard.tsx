'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useOptionalAuth } from '@/lib/auth-context';
import { usePathname } from '@/i18n/navigation';
import { canOpenRoute } from '@/lib/route-access';
import { userRoles } from '@/lib/permissions';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * Protege cada pantalla con la misma matriz de permisos que arma el menú: quien entra por la dirección a una
 * pantalla que su rol no puede usar ve un aviso de falta de permiso en lugar de la pantalla y su error 403.
 * La API es la que impone el permiso de verdad; esto solo evita mostrar lo que no va a funcionar.
 */
export function RouteGuard({ children }: { children: ReactNode }) {
  const t = useTranslations('routeAccess');
  const roles = userRoles(useOptionalAuth()?.user);
  const pathname = usePathname();

  if (!canOpenRoute(roles, pathname)) {
    return <EmptyState iconName="shield" title={t('forbidden')} subtitle={t('forbiddenHint')} />;
  }
  return <>{children}</>;
}
