import { Module } from '@nestjs/common';
import { InvoicesController } from './invoices.controller';
import { EmissionAdminController } from './emission-admin.controller';
import { InvoicesService } from './invoices.service';
import { EmissionService } from './emission.service';
import { IssuersService } from './issuers.service';
import { CertificateService } from './certificate.service';
import { FiscalPdfService } from './fiscal-pdf.service';
import { FiscalScheduler } from './fiscal.scheduler';
import { LibroIvaService } from './libro-iva.service';
import { LessorInvoicingController } from './lessor-invoicing.controller';
import { LessorInvoicingScheduler } from './lessor-invoicing.scheduler';
import { LessorInvoicingService } from './lessor-invoicing.service';
import { PaymentInvoicingClaimsController } from './payment-invoicing-claims.controller';
import { PaymentInvoicingClaimsService } from './payment-invoicing-claims.service';
import { PaymentInvoicingRecoveryService } from './payment-invoicing-recovery.service';
import { TenantsModule } from '../tenants/tenants.module';
import { ArcaModule } from './arca/arca.module';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [ArcaModule, CryptoModule, NotificationsModule, TenantsModule],
  controllers: [LessorInvoicingController, EmissionAdminController, InvoicesController],
  providers: [
    InvoicesService,
    EmissionService,
    IssuersService,
    CertificateService,
    FiscalPdfService,
    FiscalScheduler,
    LibroIvaService,
    LessorInvoicingService,
    LessorInvoicingScheduler,
    PaymentInvoicingClaimsService,
    PaymentInvoicingRecoveryService,
  ],
  exports: [LessorInvoicingService, InvoicesService, FiscalPdfService, IssuersService, CertificateService],
})
export class InvoicesModule {}
