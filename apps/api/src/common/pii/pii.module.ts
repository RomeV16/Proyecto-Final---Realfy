import { Global, Module } from '@nestjs/common';
import { PiiBackfillService } from './pii-backfill.service';
import { PiiService } from './pii.service';

/**
 * Escritura doble del cifrado de datos personales y su relleno (ADR-0027). Global: lo usan los escritores de personas y
 * cuentas de varios módulos. Depende de Prisma y del anillo de claves, que también son globales.
 */
@Global()
@Module({
  providers: [PiiService, PiiBackfillService],
  exports: [PiiService, PiiBackfillService],
})
export class PiiModule {}
