import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { PortalAccess } from '../../common/auth/portal-access.guard';
import { PortalOwnerService } from './portal-owner.service';

/** Portal de titulares: solo lectura de lo propio. `@PortalAccess('titular')` exige token del portal y acceso de titular. */
@Public()
@PortalAccess('titular')
@Controller('portal/titular')
export class PortalOwnerController {
  constructor(private readonly owner: PortalOwnerService) {}

  /** GET /portal/titular/propiedades — Titularidades vigentes con la parte propia. */
  @Get('propiedades')
  properties() {
    return this.owner.properties();
  }

  /** GET /portal/titular/contratos — Contratos en curso de los que es locador hoy. */
  @Get('contratos')
  contracts() {
    return this.owner.contracts();
  }

  /** GET /portal/titular/contratos/:id */
  @Get('contratos/:id')
  contract(@Param('id') id: string) {
    return this.owner.contract(id);
  }

  /** GET /portal/titular/cuenta-corriente?currency= — Hasta el cierre del último estado emitido. */
  @Get('cuenta-corriente')
  ledger(@Query() query: Record<string, unknown>) {
    return this.owner.ledger(query);
  }

  /** GET /portal/titular/estados-de-cuenta — Emitidos y enviados. */
  @Get('estados-de-cuenta')
  statements(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.owner.statementList({ page, limit });
  }

  /** GET /portal/titular/estados-de-cuenta/:id/pdf */
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get('estados-de-cuenta/:id/pdf')
  async statementPdf(@Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.owner.statementPdf(id);
    this.sendPdf(res, buffer, filename);
  }

  /** GET /portal/titular/rendiciones */
  @Get('rendiciones')
  renditions(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.owner.renditionList({ page, limit });
  }

  /** GET /portal/titular/rendiciones/:id/pdf */
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get('rendiciones/:id/pdf')
  async renditionPdf(@Param('id') id: string, @Res() res: Response) {
    const buffer = await this.owner.renditionPdf(id);
    this.sendPdf(res, buffer, `rendicion-${id}.pdf`);
  }

  private sendPdf(res: Response, buffer: Buffer, filename: string) {
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }
}
