'use client';

import type { ReactNode } from 'react';
import { usePhotoSrc, type PhotoRef, type PhotoVariant } from '@/lib/property-photo';
import { SmartImage } from '@/components/ui/entity-cover';

interface PhotoImageProps {
  photo: PhotoRef;
  variant: PhotoVariant;
  alt: string;
  /** Lo que se muestra si la foto no se puede leer. */
  fallback?: ReactNode;
  priority?: boolean;
  className?: string;
}

/** Una foto de propiedad, venga del almacén privado (se baja con la sesión) o de una dirección anterior a él. */
export function PhotoImage({ photo, variant, alt, fallback, priority, className }: PhotoImageProps) {
  const src = usePhotoSrc(photo, variant);
  if (src === undefined) return <div className="absolute inset-0 skeleton" aria-hidden="true" />;
  if (src === null) return <>{fallback ?? null}</>;
  return <SmartImage src={src} alt={alt} fallback={fallback} priority={priority} className={className} />;
}
