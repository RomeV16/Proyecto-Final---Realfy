import { Module } from '@nestjs/common';
import { PersonsController } from './persons.controller';
import { PersonsService } from './persons.service';
import { PersonBankAccountsService } from './person-bank-accounts.service';
import { PersonPowersService } from './person-powers.service';
import { PersonPortalAccessService } from './person-portal-access.service';
import { AccessLinksModule } from '../../common/access/access-links.module';
import { PortalAccessReviewService } from './portal-access-review.service';
import { PortalAccessReviewScheduler } from './portal-access-review.scheduler';
import { PortalAccessReviewsController } from './portal-access-reviews.controller';

@Module({
  imports: [AccessLinksModule],
  controllers: [PersonsController, PortalAccessReviewsController],
  providers: [
    PersonsService,
    PersonBankAccountsService,
    PersonPowersService,
    PersonPortalAccessService,
    PortalAccessReviewService,
    PortalAccessReviewScheduler,
  ],
  exports: [PersonsService, PersonBankAccountsService],
})
export class PersonsModule {}
