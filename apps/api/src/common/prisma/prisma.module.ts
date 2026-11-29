import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { SoftDeleteCoherenceService } from './soft-delete-coherence';

@Global()
@Module({
  providers: [PrismaService, SoftDeleteCoherenceService],
  exports: [PrismaService],
})
export class PrismaModule {}
