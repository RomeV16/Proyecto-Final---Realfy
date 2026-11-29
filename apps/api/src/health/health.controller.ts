import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { KeyringService } from '../common/file-crypto/keyring.service';

/**
 * Public health check endpoint — no auth required.
 * Used by Railway, load balancers, and monitoring.
 *
 * `files` dice si la clave maestra de datos (ADR-0021) está lista: `ready` o
 * `unavailable`. El motivo (falta, inválida, no abre su testigo, sin verificar)
 * no se publica: queda en el registro de la API. Mientras no esté lista responde
 * 503, también si todavía no se pudo verificar: Railway exige un chequeo de salud
 * correcto para pasar a un despliegue nuevo, así que uno con la clave equivocada
 * o sin verificar nunca reemplaza al que funciona. La API sigue atendiendo todo
 * lo demás; solo los archivos fallan cerrado.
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
    // Sin verificar todavía, cada consulta reintenta; una vez lista, la base caída no la cambia.
    const filesReady = (await this.keyring.verify()) === 'ready';
    if (!filesReady) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: db === 'connected' && filesReady ? 'ok' : 'degraded',
      db,
      files: filesReady ? 'ready' : 'unavailable',
      timestamp: new Date().toISOString(),
    };
  }
}
