import { Controller, Get, HttpStatus, Optional, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { PdfInspector } from '../common/files/pdf-inspector';
import { PiiBackfillService } from '../common/pii/pii-backfill.service';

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
 *
 * `pii` dice si quedan filas de personas o cuentas con datos personales sin cifrar (ADR-0027): `pending` o `ok` (el relleno
 * de la API las va bajando a 0). Mientras el relleno del arranque no termina, `pending` responde 503 (sin índice ciego una
 * ficha queda fuera de los únicos de identidad); después es informativo. `null` si no se pudo contar.
 * El número no se publica (esta ruta no pide sesión y el total sería un dato de la plataforma): lo da `cifrar-datos-personales
 * --verificar`.
 *
 * `buildSha` es el commit con el que se construyó la imagen (argumento de construcción `BUILD_SHA` del Dockerfile, que
 * pone el flujo de despliegue desde CI): permite comprobar qué código corre en cada ambiente. `null` en una imagen
 * construida a mano. Es un dato público (el repositorio lo es) y no cambia el estado ni el código de respuesta.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keyring: KeyringService,
    private readonly pdfInspector: PdfInspector,
    @Optional() private readonly backfill?: PiiBackfillService,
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
    const pending = db === 'connected' ? ((await this.backfill?.pendingForHealth()) ?? null) : null;
    const filesReady = keyState === 'ready';
    const pdfReady = pdfState === 'ready';
    const piiPending = !!pending && pending.persons + pending.bankAccounts > 0;
    // Mientras el relleno del arranque no termina, quedan filas sin índice ciego fuera de los únicos: Railway no pasa a un
    // despliegue nuevo hasta que la salud responda bien. Después de ese primer pase, pendiente es solo informativo.
    const piiStarting = piiPending && this.backfill?.startupFinished === false;
    if (!filesReady || !pdfReady || piiStarting) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: db === 'connected' && filesReady && pdfReady && !piiStarting ? 'ok' : 'degraded',
      db,
      files: filesReady ? 'ready' : 'unavailable',
      pdf: pdfReady ? 'ready' : 'unavailable',
      pii: pending ? (piiPending ? 'pending' : 'ok') : null,
      buildSha: process.env.BUILD_SHA?.trim() || null,
      timestamp: new Date().toISOString(),
    };
  }
}
