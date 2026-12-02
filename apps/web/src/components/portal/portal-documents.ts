'use client';

import { useQuery } from '@tanstack/react-query';
import type { PersonDocumentKind } from '@realfy/shared';
import { portalApiClient } from '@/lib/portal-api-client';

/** `GET /portal/documents`: un documento que el personal compartió con la persona. Nunca trae nombre, clave ni dirección. */
export interface PortalDocument {
  /** Id del archivo: se pasa a `GET /portal/files/:id`. */
  id: string;
  kind: PersonDocumentKind;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export function usePortalDocuments() {
  return useQuery({
    queryKey: ['portal', 'documents'],
    queryFn: () => portalApiClient<PortalDocument[]>('/portal/documents'),
  });
}
