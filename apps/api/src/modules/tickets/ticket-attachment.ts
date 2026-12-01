import type { PreparedUpload } from '../../common/files/file.service';

/** La fila del adjunto: apunta al archivo cifrado del original y de su miniatura, sin dirección del almacenamiento. */
export function attachmentData(
  tenantId: string,
  commentId: string,
  ids: { id: string; thumbnailId: string | null },
  photo: PreparedUpload,
) {
  const [original] = photo.objects;
  return {
    tenantId,
    commentId,
    fileId: ids.id,
    thumbFileId: ids.thumbnailId,
    mimeType: original.mimeType,
    sizeBytes: original.body.length,
    width: original.width,
    height: original.height,
  };
}
