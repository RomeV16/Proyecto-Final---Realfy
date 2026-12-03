import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { SoftDeleteCoherenceModule } from './common/prisma/soft-delete-coherence.module';
import { TenantContextModule } from './common/tenant/tenant-context.module';
import { LoadShieldModule } from './common/load-shield/load-shield.module';
import { MediaModule } from './common/media/media.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { FileCryptoModule } from './common/file-crypto/file-crypto.module';
import { FilesModule } from './common/files/files.module';
import { KeyVersionsModule } from './common/files/key-versions.module';
import { PiiModule } from './common/pii/pii.module';
import { FilesOpsModule } from './operations/files-ops.module';
import { FilesHttpModule } from './modules/files/files.module';
import { AuthModule } from './modules/auth/auth.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { UsersModule } from './modules/users/users.module';
import { AccessModule } from './modules/access/access.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { PropertiesModule } from './modules/properties/properties.module';
import { PersonsModule } from './modules/persons/persons.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { IndexDataModule } from './modules/index-data/index-data.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ContractTemplatesModule } from './modules/contract-templates/contract-templates.module';
import { LiquidacionesModule } from './modules/liquidaciones/liquidaciones.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { RenditionsModule } from './modules/renditions/renditions.module';
import { PortalAuthModule } from './modules/portal-auth/portal-auth.module';
import { PortalModule } from './modules/portal/portal.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { PenaltiesModule } from './modules/penalties/penalties.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { EmailTemplatesModule } from './modules/email-templates/email-templates.module';
import { ServicesModule } from './modules/services/services.module';
import { ChargesModule } from './modules/charges/charges.module';
import { CashModule } from './modules/cash/cash.module';
import { OwnerAccountsModule } from './modules/owner-accounts/owner-accounts.module';
import { FollowUpsModule } from './modules/follow-ups/follow-ups.module';
import { FeesModule } from './modules/fees/fees.module';
import { DepositsModule } from './modules/deposits/deposits.module';
import { KeysModule } from './modules/keys/keys.module';
import { SalesModule } from './modules/sales/sales.module';
import { CollectionsModule } from './modules/collections/collections.module';
import { PipelinesModule } from './modules/pipelines/pipelines.module';
import { LeadsModule } from './modules/leads/leads.module';
import { InteractionsModule } from './modules/interactions/interactions.module';
import { PublicModule } from './modules/public/public.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { BillsIntakeModule } from './modules/bills-intake/bills-intake.module';
import { ListingsModule } from './modules/listings/listings.module';
import { ScoringModule } from './modules/scoring/scoring.module';
import { ValuationsModule } from './modules/valuations/valuations.module';
import { ImportExportModule } from './modules/import-export/import-export.module';
import { DataQualityModule } from './modules/data-quality/data-quality.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AiModule } from './modules/ai/ai.module';
import { CommonEmailModule } from './common/email/common-email.module';
import { CommonMessagingModule } from './common/messaging/messaging.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { PdfModule } from './common/pdf/pdf.module';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { RbacGuard } from './common/auth/rbac.guard';
import { AuditInterceptor } from './common/audit/audit.interceptor';
import { AuditModule } from './common/audit/audit.module';
import { SchedulerModule } from './common/scheduler/scheduler.module';

import { ReadPolicyGuard } from './common/read-policy/read-policy.guard';
import { ReadMaskInterceptor } from './common/read-policy/read-mask.interceptor';
import { ReadPolicyModule } from './common/read-policy/read-policy.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    ScheduleModule.forRoot(),
    AuditModule,
    SchedulerModule,
    // El frontend proxea sus llamadas a la API, así que buena parte del tráfico
    // legítimo llega con la IP del proxy. El límite general es holgado a
    // propósito: corta avalanchas contra la API expuesta sin castigar a los
    // visitantes que entran por el frontend.
    // RATE_LIMIT_DISABLED existe para el desarrollo local y para las pruebas de
    // extremo a extremo, que abren muchas sesiones seguidas contra el mismo
    // localhost. Se ignora en producción para que un env mal cargado no deje la
    // API sin límite.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60000, limit: 600 }],
      skipIf: () =>
        process.env.NODE_ENV !== 'production' &&
        process.env.RATE_LIMIT_DISABLED === '1',
    }),
    TenantContextModule,
    LoadShieldModule,
    PrismaModule,
    SoftDeleteCoherenceModule,
    MediaModule,
    CryptoModule,
    FileCryptoModule,
    KeyVersionsModule,
    PiiModule,
    FilesOpsModule,
    FilesModule,
    CommonEmailModule,
    CommonMessagingModule,
    PdfModule,
    AuthModule,
    TenantsModule,
    UsersModule,
    AccessModule,
    AuditLogsModule,
    PropertiesModule,
    PersonsModule,
    ContractsModule,
    IndexDataModule,
    PaymentsModule,
    DashboardModule,
    ContractTemplatesModule,
    LiquidacionesModule,
    InvoicesModule,
    RenditionsModule,
    ServicesModule,
    ChargesModule,
    CashModule,
    OwnerAccountsModule,
    MessagingModule,
    FollowUpsModule,
    FeesModule,
    DepositsModule,
    SalesModule,
    KeysModule,
    CollectionsModule,
    NotificationsModule,
    EmailTemplatesModule,
    PortalAuthModule,
    PortalModule,
    TicketsModule,
    ProvidersModule,
    PenaltiesModule,
    PipelinesModule,
    LeadsModule,
    InteractionsModule,
    PublicModule,
    ListingsModule,
    InboxModule,
    BillsIntakeModule,
    ScoringModule,
    ValuationsModule,
    ImportExportModule,
    DataQualityModule,
    ReportsModule,
    AiModule,
    ReadPolicyModule,
    FilesHttpModule,
  ],
  controllers: [HealthController],
  providers: [
    // Filtro de errores global — una sola forma de respuesta, con correlationId,
    // y sin dejar escapar stacks ni detalles internos al cliente.
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    // Guard de límite de peticiones global — corre antes que el de auth para cortar
    // los picos sin sesión. El decorador @Throttle ajusta el límite por endpoint.
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    // Guard JWT global — todos los endpoints requieren auth salvo los marcados con @Public()
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Guard RBAC global — restringe por rol con el decorador @Roles()
    {
      provide: APP_GUARD,
      useClass: RbacGuard,
    },
    // Guard de política de lectura — @ReadResource según la política de cada inmobiliaria
    {
      provide: APP_GUARD,
      useClass: ReadPolicyGuard,
    },
    // Enmascara campos sensibles según la política de lectura (@MaskReads)
    {
      provide: APP_INTERCEPTOR,
      useClass: ReadMaskInterceptor,
    },
    // Interceptor de auditoría global — registra todas las mutaciones
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule {}
