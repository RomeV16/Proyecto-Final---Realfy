import { Module } from '@nestjs/common';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';
import { PortalTicketsService } from './portal-tickets.service';
import { PortalFilesService } from './portal-files.service';
import { PortalDocumentsService } from './portal-documents.service';
import { LiquidacionesModule } from '../liquidaciones/liquidaciones.module';
import { TicketsModule } from '../tickets/tickets.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccessLinksModule } from '../../common/access/access-links.module';

@Module({
  imports: [LiquidacionesModule, TicketsModule, NotificationsModule, AccessLinksModule],
  controllers: [PortalController],
  providers: [PortalService, PortalTicketsService, PortalFilesService, PortalDocumentsService],
})
export class PortalModule {}
