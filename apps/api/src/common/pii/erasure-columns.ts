import { Prisma } from '@prisma/client';

/**
 * Las columnas bancarias en claro de la ficha (deprecadas desde la migración de las cuentas) que la supresión de una
 * persona deja vacías. Vive acá para que el SQL crudo de fuera de `common/pii` no nombre `cbu` (CP-4512).
 */
export const ERASED_DEPRECATED_BANK_COLUMNS = Prisma.sql`"bankName" = NULL, cbu = NULL, "bankAlias" = NULL`;
