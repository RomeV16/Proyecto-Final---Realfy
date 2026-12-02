import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/** Tipos de archivo que la API genera al vuelo (PDF, CSV, Excel): llevan datos de personas y no se guardan en cachés. */
const GENERATED_TYPES = [
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

/**
 * Agrega `Cache-Control: no-store` a las descargas generadas (PDF, CSV, Excel) que no declaran su propia política. Se
 * decide al escribir las cabeceras, cuando ya se conoce el tipo de la respuesta.
 */
@Injectable()
export class NoStoreDownloadsMiddleware implements NestMiddleware {
  use(_req: Request, res: Response, next: NextFunction): void {
    const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
    res.writeHead = ((...args: unknown[]) => {
      const type = String(res.getHeader('Content-Type') ?? '').toLowerCase();
      if (!res.getHeader('Cache-Control') && GENERATED_TYPES.some((t) => type.startsWith(t))) {
        res.setHeader('Cache-Control', 'no-store');
      }
      return writeHead(...args);
    }) as typeof res.writeHead;
    next();
  }
}
