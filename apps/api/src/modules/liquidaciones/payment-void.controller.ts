import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator';
import { BILLING_ROLES } from '../../common/auth/role-groups';
import { LiquidacionesService } from './liquidaciones.service';
import { PaymentVoidService } from './payment-void.service';

@Controller('liquidaciones')
export class PaymentVoidController {
  constructor(
    private readonly voids: PaymentVoidService,
    private readonly liquidaciones: LiquidacionesService,
  ) {}

  /**
   * POST /liquidaciones/:id/payments/:paymentId/void — Anula un cobro con su motivo: el cobro
   * queda visible y deja de contar; caja, cuenta del locador y recibo se revierten en la misma
   * transacción. Los mismos roles que registran cobros. Devuelve la liquidación actualizada.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/payments/:paymentId/void')
  @HttpCode(200)
  async void(@Param('id') id: string, @Param('paymentId') paymentId: string, @Body() body: Record<string, unknown>) {
    await this.voids.void(id, paymentId, body);
    return this.liquidaciones.findOne(id);
  }
}
