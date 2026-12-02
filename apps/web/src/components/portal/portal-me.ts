'use client';

import { useQuery } from '@tanstack/react-query';
import type { PortalMe } from '@realfy/shared';
import { portalApiClient } from '@/lib/portal-api-client';

/**
 * Quién es la persona de la sesión del portal y a qué secciones accede (`GET /portal/me`). La web arma el menú con
 * `access`: una persona que solo es titular no ve las secciones del inquilino, que el servidor le niega.
 */
export function usePortalMe() {
  return useQuery({
    queryKey: ['portal', 'me'],
    queryFn: () => portalApiClient<PortalMe>('/portal/me'),
    staleTime: 60_000,
  });
}
