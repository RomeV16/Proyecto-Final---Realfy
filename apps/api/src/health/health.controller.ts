import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { BLOCKING_STATES, KeyringService } from '../common/file-crypto/keyring.service';

/**
 * Public health check endpoint — no auth required.
 * Used by Railway, load balancers, and monitoring.
 *
 * `files` informa el estado de la clave maestra de datos (ADR-0021), sin ningún
 * dato de la clave. Si falta, es inválida o no abre su testigo, responde 503:
 * Railway exige un chequeo de salud correcto para pasar a un despliegue nuevo,
 * así que uno con la clave equivocada nunca reemplaza al que funciona. La API
 * sigue atendiendo todo lo demás; solo los archivos fallan cerrado.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keyring: KeyringService,
  ) {}

  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response) {
    let db = 'disconnected';
    try {
      await this.prisma.baseClient.$queryRaw`SELECT 1`;
      db = 'connected';
    } catch {
      // DB unreachable — report it but don't crash
    }
    // Con la base caída la verificación queda `unverified` y se reintenta en la próxima consulta.
    const files = await this.keyring.verify();
    if (BLOCKING_STATES.has(files)) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: db === 'connected' && files === 'ready' ? 'ok' : 'degraded',
      db,
      files,
      timestamp: new Date().toISOString(),
    };
  }
}
