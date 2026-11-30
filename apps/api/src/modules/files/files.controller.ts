import { BadRequestException, Controller, Get, Headers, Param, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { contentDisposition, FILE_RESPONSE_CSP } from '../../common/files/download-headers';
import { FileAccessService, type FileSummary } from '../../common/files/file-access.service';
import { FilesBusyError } from '../../common/files/semaphore';

/** Límite propio de las rutas de archivos (el global es de 600 por minuto). */
const FILES_THROTTLE = { default: { ttl: 60000, limit: 120 } };

/**
 * Tiempo máximo para enviar una descarga (B-15 de la revisión del PR #284): 15 s más lo que tarda a 128 KB/s (una
 * conexión móvil lenta), hasta 3 minutos. El tiempo de inactividad del socket no alcanza: un cliente que lee de a
 * pocos bytes nunca queda inactivo y retendría su lugar en el carril de memoria.
 */
export const sendDeadlineMs = (bytes: number): number => Math.min(180_000, 15_000 + Math.ceil((bytes / (128 * 1024)) * 1000));

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
  if (value === undefined || value === '') return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new BadRequestException({ error: 'VALIDATION_ERROR', message: `${name} admite: ${allowed.join(', ')}` });
}

/**
 * Archivos privados del personal (ADR-0024). Son la única forma de leer un archivo del almacén: no hay enlaces al
 * almacenamiento. Las rutas no llevan `@Roles`: quién abre cada archivo lo decide `FileAccessPolicy` según su
 * propósito (el rol y la política de lectura de la inmobiliaria), y cada acceso y cada rechazo queda registrado.
 */
@Controller('files')
@Throttle(FILES_THROTTLE)
export class FilesController {
  constructor(private readonly files: FileAccessService) {}

  /**
   * GET /files/:id — el contenido descifrado. `?variant=thumb` pide la miniatura (solo clase B);
   * `?disposition=inline` muestra una imagen en lugar de descargarla (un PDF se descarga siempre). Sin rangos.
   * La memoria que toma la descarga se devuelve cuando la respuesta terminó o el cliente cortó.
   */
  @Get(':id')
  async download(
    @Param('id') id: string,
    @Query('variant') variant: string | undefined,
    @Query('disposition') disposition: string | undefined,
    @Headers('user-agent') userAgent: string | undefined,
    @Headers('sec-fetch-site') fetchSite: string | undefined,
    @Headers('referer') referer: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    let opened;
    try {
      opened = await this.files.open({
        fileId: id,
        variant: oneOf(variant, ['original', 'thumb'] as const, 'original', 'variant'),
        disposition: oneOf(disposition, ['attachment', 'inline'] as const, 'attachment', 'disposition'),
        userAgent: userAgent ?? null,
        fetchSite: fetchSite ?? null,
        referer: referer ?? null,
      });
    } catch (err) {
      if (err instanceof FilesBusyError) res.set('Retry-After', String(err.retryAfterSeconds));
      throw err;
    }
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

  /** GET /files/:id/meta — tipo, tamaño y fecha; el nombre original solo para quien puede abrirlo. */
  @Get(':id/meta')
  meta(@Param('id') id: string, @Headers('user-agent') userAgent: string | undefined): Promise<FileSummary> {
    return this.files.describe(id, userAgent ?? null);
  }
}
