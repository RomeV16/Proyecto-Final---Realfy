import { Controller, Get, Query } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { Roles } from '../../common/auth/roles.decorator';
import { BILLING_READ_ROLES } from '../../common/auth/role-groups';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  /** GET /payments?month=YYYY-MM&page&limit — Extracto de cobros del mes, con los totales del período. */
  @Get()
  @Roles(...BILLING_READ_ROLES)
  list(@Query() query: Record<string, unknown>) {
    return this.paymentsService.list(query);
  }

  /** GET /payments/debt — Deuda vencida y pendiente por moneda. */
  @Get('debt')
  @Roles(...BILLING_READ_ROLES)
  debt() {
    return this.paymentsService.debtSummary();
  }
}
