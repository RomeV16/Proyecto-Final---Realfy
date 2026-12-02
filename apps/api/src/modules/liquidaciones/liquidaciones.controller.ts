import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Res,
  HttpCode,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import type { Response } from 'express';
import { LiquidacionesService } from './liquidaciones.service';
import { LiquidacionesScheduler } from './liquidaciones.scheduler';
import { GenerationJobsService, generationInline } from './generation-jobs.service';
import { PenaltiesService } from '../penalties/penalties.service';
import { parseOrThrow } from '../../common/validation/zod';
import { PayoffQuerySchema } from '@realfy/shared';
import { Roles } from '../../common/auth/roles.decorator';
import { ADMIN_ONLY, BILLING_READ_ROLES, BILLING_ROLES, MANAGEMENT_ROLES } from '../../common/auth/role-groups';

@Controller('liquidaciones')
export class LiquidacionesController {
  constructor(
    private readonly liquidacionesService: LiquidacionesService,
    private readonly scheduler: LiquidacionesScheduler,
    private readonly penalties: PenaltiesService,
    private readonly generationJobs: GenerationJobsService,
  ) {}

  /**
   * GET /liquidaciones — List with filters + pagination.
   * Any authenticated user can read.
   */
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    const coerced = { ...query };
    const numericFields = ['page', 'limit', 'month', 'year'];
    for (const field of numericFields) {
      if (coerced[field] !== undefined) {
        coerced[field] = Number(coerced[field]);
      }
    }
    return this.liquidacionesService.findAll(coerced);
  }

  /**
   * POST /liquidaciones/generate — Encola la generación de las liquidaciones de un mes/año y responde 202 con
   * la tarea (la misma si ya hay una en marcha para ese mes). Admin, Gerente, Liquidaciones.
   */
  @Roles(...BILLING_ROLES)
  @Post('generate')
  async generate(@Body() body: Record<string, any>, @Res({ passthrough: true }) res: Response) {
    if (generationInline()) {
      res.status(201);
      return this.liquidacionesService.generate(body);
    }
    const { job, created } = await this.generationJobs.enqueue(body);
    res.status(202);
    return { ...job, alreadyRunning: !created };
  }

  /** GET /liquidaciones/generate/:jobId — Estado, avance, resultado y error de una generación. */
  @Roles(...BILLING_ROLES)
  @Get('generate/:jobId')
  async generationStatus(@Param('jobId') jobId: string) {
    return this.generationJobs.get(jobId);
  }

  /**
   * POST /liquidaciones/_run-now
   * Corre ahora el proceso diario de generación (el del cron), con `today`
   * opcional (YYYY-MM-DD) para fijar el día. Solo Admin, y solo con
   * NODE_ENV=test o E2E_TEST_MODE=1, igual que `/penalties/_run-now`.
   */
  @Roles(...ADMIN_ONLY)
  @Post('_run-now')
  @HttpCode(200)
  async runNow(@Body() body: { today?: string } = {}) {
    const isTestMode = process.env.NODE_ENV === 'test' || process.env.E2E_TEST_MODE === '1';
    if (!isTestMode) {
      throw new ForbiddenException({
        error: 'FORBIDDEN',
        message: 'This endpoint is only available in test mode',
      });
    }
    let today: Date | undefined;
    if (body?.today !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.today) || Number.isNaN(Date.parse(body.today))) {
        throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'today must be YYYY-MM-DD' });
      }
      today = new Date(`${body.today}T00:00:00.000Z`);
    }
    return this.scheduler.generateForAllTenants(today, 'run-now');
  }

  /**
   * POST /liquidaciones/maintenance/recalculate-drafts — Mantenimiento, idempotente: recalcula
   * contra el contrato actual el alquiler de cada borrador de la inmobiliaria (los que el recálculo
   * anterior salteó quedaban con el alquiler viejo). `{ dryRun }`, por defecto true: solo informa.
   * Solo Admin; se corre al desplegar el cambio (docs/despliegue.md).
   */
  @Roles(...ADMIN_ONLY)
  @Post('maintenance/recalculate-drafts')
  @HttpCode(200)
  async recalculateDrafts(@Body() body: Record<string, any>) {
    return this.liquidacionesService.recalculateDrafts(body);
  }

  /**
   * POST /liquidaciones/rent-differences/settle — «Dar por saldada la diferencia de <mes>» de la
   * corrección de un ajuste provisorio: `{ contractId, period, reason }`. Desde entonces ese mes no
   * genera ni consume diferencia. Admin y Gerente.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post('rent-differences/settle')
  @HttpCode(200)
  async settleRentDifference(@Body() body: Record<string, any>) {
    return this.liquidacionesService.settleRentDifference(body);
  }

  /**
   * GET /liquidaciones/rent-differences/review?contractId= — Los meses del contrato aprobados antes del
   * cambio que un ajuste toca: fuera de la cuenta automática, con una diferencia sugerida, para
   * resolverlos a mano (convertir en cargo o dar por saldado).
   */
  @Roles(...BILLING_READ_ROLES)
  @Get('rent-differences/review')
  async rentDifferenceReview(@Query('contractId') contractId: string) {
    return this.liquidacionesService.rentDifferenceReview(contractId);
  }

  /**
   * GET /liquidaciones/rent-differences/pending-review[?refresh=true] — Cuántos meses anteriores al
   * cambio siguen sin resolver en la inmobiliaria y en qué contratos (`{ count, contracts: [{ contractId,
   * property, periods }], computedAt }`), como los guardó el proceso diario; `refresh` los cuenta ahora.
   * Lo muestra la pantalla de generar.
   */
  @Roles(...BILLING_READ_ROLES)
  @Get('rent-differences/pending-review')
  async pendingLegacyReview(@Query('refresh') refresh?: string) {
    return this.liquidacionesService.storedLegacyPending(refresh);
  }

  /**
   * POST /liquidaciones/rent-differences/settle-covered — Saldar en 0, de a varios y con un motivo
   * común, meses a revisar a mano que lo cobrado antes del cambio ya cubre. Devuelve la lista.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post('rent-differences/settle-covered')
  @HttpCode(200)
  async settleCoveredRentDifferences(@Body() body: unknown) {
    return this.liquidacionesService.settleCoveredRentDifferences(body);
  }

  /**
   * POST /liquidaciones/rent-differences/unsettle — Deshace el saldo de un mes, con motivo
   * (`{ contractId, period, reason }`): el mes vuelve a la cuenta. Solo Admin.
   */
  @Roles(...ADMIN_ONLY)
  @Post('rent-differences/unsettle')
  @HttpCode(200)
  async unsettleRentDifference(@Body() body: Record<string, any>) {
    return this.liquidacionesService.unsettleRentDifference(body);
  }

  /**
   * POST /liquidaciones/rent-differences/charge — Convierte la diferencia pendiente de un mes en un
   * cargo al inquilino, creado por el sistema con su mes (`{ contractId, period, reason }`): el camino
   * cuando el contrato ya no tiene una próxima liquidación. Admin y Gerente.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post('rent-differences/charge')
  @HttpCode(200)
  async chargeRentDifference(@Body() body: Record<string, any>) {
    return this.liquidacionesService.chargeRentDifference(body);
  }

  /**
   * POST /liquidaciones/bulk-approve — Bulk approve liquidaciones.
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post('bulk-approve')
  async bulkApprove(@Body() body: { ids: string[] }) {
    return this.liquidacionesService.bulkApprove(body.ids);
  }

  /**
   * POST /liquidaciones/bulk-send — Bulk send liquidaciones.
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post('bulk-send')
  async bulkSend(@Body() body: { ids: string[] }) {
    return this.liquidacionesService.bulkSend(body.ids);
  }

  /**
   * GET /liquidaciones/:id — Full detail with line items, payments, contract.
   * Any authenticated user can read.
   */
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.liquidacionesService.findOne(id);
  }

  /**
   * GET /liquidaciones/:id/payoff?date=YYYY-MM-DD — Lo que debe hoy (o en esa
   * fecha): saldo más punitorios devengados, sin guardar nada. Es el monto que
   * se le da al inquilino para pagar. Any authenticated user can read.
   */
  @Get(':id/payoff')
  async payoff(@Param('id') id: string, @Query() query: unknown) {
    const q = parseOrThrow(PayoffQuerySchema, query, 'Invalid payoff query');
    return this.penalties.payoff(id, q.date);
  }

  /**
   * GET /liquidaciones/:id/pdf — Generate and return PDF inline.
   * Any authenticated user can read.
   */
  @Get(':id/pdf')
  async getPdf(@Param('id') id: string, @Res() res: Response) {
    const pdfBuffer = await this.liquidacionesService.generatePdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="liquidacion-${id}.pdf"`,
      'Cache-Control': 'no-store',
      'Content-Length': pdfBuffer.length,
    });
    res.end(pdfBuffer);
  }

  /**
   * POST /liquidaciones/:id/line-items — Add a line item.
   * Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/line-items')
  async addLineItem(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.liquidacionesService.addLineItem(id, body);
  }

  /**
   * PATCH /liquidaciones/:id/line-items/:lineItemId — Update a line item.
   * Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Patch(':id/line-items/:lineItemId')
  async updateLineItem(
    @Param('id') id: string,
    @Param('lineItemId') lineItemId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.liquidacionesService.updateLineItem(lineItemId, body, id);
  }

  /**
   * POST /liquidaciones/:id/rent-lines/restore — «Restablecer lo calculado»: reemplaza el alquiler
   * y las bonificaciones del borrador por lo que corresponde por contrato y conserva los demás
   * renglones. Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/rent-lines/restore')
  @HttpCode(200)
  async restoreRentLines(@Param('id') id: string) {
    return this.liquidacionesService.restoreRentLines(id);
  }

  /**
   * POST /liquidaciones/:id/rent-lines/confirm — «Confirmar estos importes»: `{ reason, fingerprint }`.
   * Vale mientras el borrador y lo que corresponde por contrato sigan como se confirmaron.
   * Admin y Gerente: quien liquida puede restablecer, pero no aceptar una diferencia.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/rent-lines/confirm')
  @HttpCode(200)
  async confirmRentLines(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.liquidacionesService.confirmRentLines(id, body);
  }

  /**
   * DELETE /liquidaciones/:id/line-items/:lineItemId — Remove a line item.
   * Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Delete(':id/line-items/:lineItemId')
  async removeLineItem(@Param('id') id: string, @Param('lineItemId') lineItemId: string) {
    return this.liquidacionesService.removeLineItem(lineItemId, id);
  }

  /**
   * POST /liquidaciones/:id/transition — Transition liquidación status.
   * Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/transition')
  @HttpCode(200)
  async transition(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.liquidacionesService.transition(id, body);
  }

  /**
   * POST /liquidaciones/:id/close-without-payment — Cierra sin cobro una liquidación emitida con
   * total cero, enviada o vencida (pasa a Pagada sin pago ni recibo, marcada y con auditoría).
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/close-without-payment')
  @HttpCode(200)
  async closeWithoutPayment(@Param('id') id: string) {
    return this.liquidacionesService.closeWithoutPayment(id);
  }

  /**
   * POST /liquidaciones/:id/payments — Register a payment.
   * Admin, Gerente, Liquidaciones roles.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/payments')
  @HttpCode(200)
  async registerPayment(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.liquidacionesService.registerPayment(id, body);
  }

  /**
   * GET /liquidaciones/:id/payments — List payments for a liquidación.
   * Any authenticated user can read.
   */
  @Get(':id/payments')
  async findPayments(@Param('id') id: string) {
    return this.liquidacionesService.findPayments(id);
  }

  /**
   * DELETE /liquidaciones/:id — Soft delete (annul) or hard delete.
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.liquidacionesService.remove(id);
  }
}
