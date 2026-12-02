import { Module } from '@nestjs/common';
import { AccessController } from './access.controller';
import { AccessLinksModule } from '../../common/access/access-links.module';
import { AuthModule } from '../auth/auth.module';
import { PortalAuthModule } from '../portal-auth/portal-auth.module';

@Module({
  imports: [AuthModule, AccessLinksModule, PortalAuthModule],
  controllers: [AccessController],
})
export class AccessModule {}
