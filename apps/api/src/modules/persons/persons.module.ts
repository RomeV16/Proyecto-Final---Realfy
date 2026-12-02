import { Module } from '@nestjs/common';
import { PersonsController } from './persons.controller';
import { PersonsService } from './persons.service';
import { PersonBankAccountsService } from './person-bank-accounts.service';
import { PersonPowersService } from './person-powers.service';
import { PersonPortalAccessService } from './person-portal-access.service';
import { AccessLinksModule } from '../../common/access/access-links.module';

@Module({
  imports: [AccessLinksModule],
  controllers: [PersonsController],
  providers: [PersonsService, PersonBankAccountsService, PersonPowersService, PersonPortalAccessService],
  exports: [PersonsService, PersonBankAccountsService],
})
export class PersonsModule {}
