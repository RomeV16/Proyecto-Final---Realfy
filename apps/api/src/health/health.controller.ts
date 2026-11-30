import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { PdfInspector } from '../common/files/pdf-inspector';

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
 *
 * `pdf` dice si arranca el hilo que revisa los PDF (ADR-0024): si falta el
 * trabajador del build o `unpdf`, todo PDF se rechazaría como no verificable.
 * Mismo criterio: 503 mientras no esté disponible.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keyring: KeyringService,
    private readonly pdfInspector: PdfInspector,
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
    const [keyState, pdfState] = await Promise.all([this.keyring.verify(), this.pdfInspector.check()]);
    const filesReady = keyState === 'ready';
    const pdfReady = pdfState === 'ready';
    if (!filesReady || !pdfReady) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: db === 'connected' && filesReady && pdfReady ? 'ok' : 'degraded',
      db,
      files: filesReady ? 'ready' : 'unavailable',
      pdf: pdfReady ? 'ready' : 'unavailable',
      timestamp: new Date().toISOString(),
    };
  }
}
