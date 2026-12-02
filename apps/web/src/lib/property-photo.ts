'use client';

import { useEffect, useState } from 'react';
import { apiBlob } from './api-client';

/**
 * Una foto de propiedad tal como la entrega la API. Las nuevas viven cifradas en el almacén privado y solo traen
 * `fileId` (no tienen dirección directa: se leen por `GET /files/:id` con la sesión); las anteriores al almacén traen
 * `url` y `thumbnailUrl`, que se siguen usando hasta que se migren.
 */
export interface PhotoRef {
  url?: string | null;
  thumbnailUrl?: string | null;
  fileId?: string | null;
}

export type PhotoVariant = 'full' | 'thumb';

/** La ruta de la API que entrega la imagen de un archivo (la miniatura es una variante del original). */
export function photoFilePath(fileId: string, variant: PhotoVariant): string {
  const params = new URLSearchParams({ disposition: 'inline' });
  if (variant === 'thumb') params.set('variant', 'thumb');
  return `/files/${encodeURIComponent(fileId)}?${params.toString()}`;
}

/** La dirección directa de una foto anterior al almacén, si la tiene. */
export function legacyPhotoUrl(photo: PhotoRef | null | undefined, variant: PhotoVariant): string | null {
  if (!photo) return null;
  return (variant === 'thumb' ? photo.thumbnailUrl || photo.url : photo.url) || null;
}

/** ¿Tiene algo que mostrar? Un archivo del almacén o una dirección anterior. */
export function hasPhoto(photo: PhotoRef | null | undefined): boolean {
  return !!photo && (!!photo.fileId || !!photo.url || !!photo.thumbnailUrl);
}

/**
 * Dirección que el navegador puede cargar en un `<img>`: la directa de las fotos anteriores al almacén o, para las
 * del almacén, una URL de objeto del contenido que se baja con la sesión. Devuelve `undefined` mientras carga y
 * `null` si no hay foto o no se pudo leer. La URL de objeto se libera al cambiar de foto o al desmontar.
 */
export function usePhotoSrc(photo: PhotoRef | null | undefined, variant: PhotoVariant): string | null | undefined {
  const fileId = photo?.fileId ?? null;
  const legacy = fileId ? null : legacyPhotoUrl(photo, variant);
  const [loaded, setLoaded] = useState<{ key: string; src: string | null } | null>(null);
  const key = fileId ? `${fileId}:${variant}` : null;

  useEffect(() => {
    if (!fileId || !key) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void apiBlob(photoFilePath(fileId, variant))
      .then(({ blob }) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ key, src: objectUrl });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, src: null });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId, key, variant]);

  if (!fileId) return legacy;
  return loaded?.key === key ? loaded.src : undefined;
}
