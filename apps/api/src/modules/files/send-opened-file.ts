import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { contentDisposition, FILE_RESPONSE_CSP } from '../../common/files/download-headers';
import type { OpenedFile } from '../../common/files/file-access.service';

/**
 * Tiempo máximo para enviar una descarga (B-15 de la revisión del PR #284): 15 s más lo que tarda a 128 KB/s (una
 * conexión móvil lenta), hasta 3 minutos. El tiempo de inactividad del socket no alcanza: un cliente que lee de a
 * pocos bytes nunca queda inactivo y retendría su lugar en el carril de memoria.
 */
export const sendDeadlineMs = (bytes: number): number => Math.min(180_000, 15_000 + Math.ceil((bytes / (128 * 1024)) * 1000));

/**
 * Responde un archivo abierto con las cabeceras del almacén (ADR-0024) y devuelve la memoria que tomó cuando la
 * respuesta terminó, el cliente cortó o venció el tiempo máximo. Lo comparten la ruta del personal y la del portal.
 */
export function sendOpenedFile(res: Response, opened: OpenedFile): StreamableFile {
    let released = false;
    let deadline: NodeJS.Timeout | undefined;
    const release = () => {
      clearTimeout(deadline);
      if (released) return;
      released = true;
      opened.release();
    };
    if (res.destroyed || res.writableFinished) {
      release();
    } else {
      res.once('finish', release);
      res.once('close', release);
      // Un cliente que lee muy lento no retiene la memoria de la descarga: al vencer, se corta la conexión.
      deadline = setTimeout(() => {
        res.destroy();
        release();
      }, sendDeadlineMs(opened.content.length));
      deadline.unref();
    }
    res.set({
      'Content-Type': opened.mimeType,
      'Content-Length': String(opened.content.length),
      'Content-Disposition': contentDisposition(opened.disposition, opened.fileName),
      'Cache-Control': opened.cacheControl,
      'Content-Security-Policy': FILE_RESPONSE_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-site',
      'Referrer-Policy': 'no-referrer',
      'Accept-Ranges': 'none',
    });
    return new StreamableFile(opened.content);
}
