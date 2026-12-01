import { Module } from '@nestjs/common';
import { AccessLinksService } from './access-links.service';

@Module({
  providers: [AccessLinksService],
  exports: [AccessLinksService],
})
export class AccessLinksModule {}
