import { ListingStatus, PropertyState } from '@realfy/shared';

/**
 * Qué es «publicada» (plan de documentos, §5): la propiedad tiene al menos un aviso en `Publicado` y sin vencer, de
 * cualquier portal, cuya operación está `Disponible`, y la propiedad no está eliminada. La regla es una sola para el
 * micrositio (`public.service.ts`) y para la copia pública de las fotos (`PublicMediaService`): así los dos no
 * pueden divergir. Los portales externos también descargan las fotos, por eso cuentan todos los portales.
 */

/** Filtro de un aviso vigente: publicado y con la fecha de vencimiento por delante (o sin fecha). */
export function liveListingWhere(now: Date): {
  status: ListingStatus;
  OR: Array<{ expiresAt: null } | { expiresAt: { gt: Date } }>;
} {
  return { status: ListingStatus.Publicado, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

/** El mínimo de un aviso para decidir si publica: su operación y su vigencia. */
export interface ListingForState {
  operationType: string;
  status: string;
  expiresAt: Date | null;
}

export interface OperationForState {
  operationType: string;
  state: string;
}

/**
 * Decide en memoria si una propiedad está publicada: algún aviso vigente de una operación `Disponible`.
 * `deleted` es verdadero si la propiedad está eliminada.
 */
export function isPublishedState(
  input: { deleted: boolean; listings: readonly ListingForState[]; operations: readonly OperationForState[] },
  now: Date,
): boolean {
  if (input.deleted) return false;
  const available = new Set(input.operations.filter((o) => o.state === PropertyState.Disponible).map((o) => o.operationType));
  return input.listings.some(
    (l) =>
      l.status === ListingStatus.Publicado &&
      (l.expiresAt === null || l.expiresAt.getTime() > now.getTime()) &&
      available.has(l.operationType),
  );
}
