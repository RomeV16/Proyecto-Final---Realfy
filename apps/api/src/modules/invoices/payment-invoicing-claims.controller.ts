import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ADMIN_ONLY } from '../../common/auth/role-groups';
import { Roles } from '../../common/auth/roles.decorator';
import { PaymentInvoicingClaimsService } from './payment-invoicing-claims.service';

@Controller()
export class PaymentInvoicingClaimsController {
  constructor(private readonly claims: PaymentInvoicingClaimsService) {}

  /**
   * POST /payments/:id/invoicing-claims/release — Libera la marca de una emisión de comprobante que
   * ARCA autorizó y no se pudo guardar (`{ reason }`). Solo Admin, después de verificar en ARCA.
   */
  @Roles(...ADMIN_ONLY)
  @Post('payments/:id/invoicing-claims/release')
  @HttpCode(200)
  release(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.claims.release(id, body);
  }
}
