import { API_BASE_URL } from './api-client';

interface FileUrlOptions {
  /** La miniatura del archivo (solo las imágenes la tienen). */
  thumb?: boolean;
  /** Mostrar el archivo en la página en lugar de descargarlo. */
  inline?: boolean;
}

/**
 * Dirección de un archivo privado del almacén (`GET /files/:id`). No es un enlace al almacenamiento ni lleva ningún
 * secreto: la API comprueba la sesión del personal, que el navegador manda en la cookie, y registra cada apertura.
 * La miniatura se pide con el id del original (`?variant=thumb`).
 */
export function fileUrl(fileId: string, options: FileUrlOptions = {}): string {
  const query = new URLSearchParams();
  if (options.thumb) query.set('variant', 'thumb');
  if (options.inline) query.set('disposition', 'inline');
  const suffix = query.toString();
  return `${API_BASE_URL}/files/${encodeURIComponent(fileId)}${suffix ? `?${suffix}` : ''}`;
}

/** Lo que identifica un adjunto: su archivo cifrado y, si es una imagen, el de su miniatura. */
export interface AttachmentRef {
  fileId?: string | null;
  thumbFileId?: string | null;
}

/** Dónde se ve la miniatura y dónde se abre el original de un adjunto. */
export function attachmentLinks(a: AttachmentRef): { thumbSrc: string | null; openHref: string | null } {
  if (!a.fileId) return { thumbSrc: null, openHref: null };
  return {
    thumbSrc: fileUrl(a.fileId, { thumb: !!a.thumbFileId, inline: true }),
    openHref: fileUrl(a.fileId, { inline: true }),
  };
}
