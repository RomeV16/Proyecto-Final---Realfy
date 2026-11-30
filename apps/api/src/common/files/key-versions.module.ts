import { Global, Module } from '@nestjs/common';
import { KEY_VERSIONS_IN_USE, type KeyVersionsInUse } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Versiones de la clave maestra que todavía envuelven alguna clave de datos guardada, leídas de la cabecera de cada
 * sobre (bytes 5 y 6) y no de una columna aparte (ADR-0021). Incluye los archivos eliminados en forma lógica: se
 * pueden restaurar y siguen necesitando su clave.
 */
export function keyVersionsInUse(prisma: Pick<PrismaService, 'baseClient'>): KeyVersionsInUse {
  return async () => {
    const rows = await prisma.baseClient.$queryRaw<Array<{ v: number }>>`
      -- incluye eliminados: un archivo eliminado se puede restaurar y sigue necesitando su versión de clave.
      SELECT DISTINCT (get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6))::int AS v FROM "stored_files"`;
    return rows.map((row) => row.v);
  };
}

/**
 * Provee `KEY_VERSIONS_IN_USE` a `KeyringService`. Módulo global aparte que depende solo de Prisma: si dependiera del
 * almacén (que usa el cifrado) formaría un ciclo con `FileCryptoModule`.
 */
@Global()
@Module({
  providers: [{ provide: KEY_VERSIONS_IN_USE, useFactory: keyVersionsInUse, inject: [PrismaService] }],
  exports: [KEY_VERSIONS_IN_USE],
})
export class KeyVersionsModule {}
