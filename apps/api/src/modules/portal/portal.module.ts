import { Module } from '@nestjs/common';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';
import { PortalTicketsService } from './portal-tickets.service';
import { PortalFilesService } from './portal-files.service';
import { PortalDocumentsService } from './portal-documents.service';
import { LiquidacionesModule } from '../liquidaciones/liquidaciones.module';
import { TicketsModule } from '../tickets/tickets.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OwnerAccountsModule } from '../owner-accounts/owner-accounts.module';
import { RenditionsModule } from '../renditions/renditions.module';
import { TenantsModule } from '../tenants/tenants.module';
import { PortalOwnerController } from './portal-owner.controller';
import { PortalOwnerService } from './portal-owner.service';
import { OwnerScopeService } from './owner-scope.service';
import { AccessLinksModule } from '../../common/access/access-links.module';

@Module({
  imports: [LiquidacionesModule, TicketsModule, NotificationsModule, AccessLinksModule, OwnerAccountsModule, RenditionsModule, TenantsModule],
  controllers: [PortalController, PortalOwnerController],
  providers: [PortalService, PortalTicketsService, PortalFilesService, PortalDocumentsService, PortalOwnerService, OwnerScopeService],
})
export class PortalModule {}
