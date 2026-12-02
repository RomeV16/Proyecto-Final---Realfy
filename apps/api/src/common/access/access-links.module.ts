import { Module } from '@nestjs/common';
import { AccessLinksService } from './access-links.service';
import { PortalAccessService } from './portal-access.service';

@Module({
  providers: [AccessLinksService, PortalAccessService],
  exports: [AccessLinksService, PortalAccessService],
})
export class AccessLinksModule {}
