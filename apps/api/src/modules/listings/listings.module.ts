import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';
import { PublicMediaScheduler } from './public-media.scheduler';

@Module({
  imports: [TenantsModule],
  controllers: [ListingsController],
  providers: [ListingsService, PublicMediaScheduler],
  exports: [ListingsService, PublicMediaScheduler],
})
export class ListingsModule {}
