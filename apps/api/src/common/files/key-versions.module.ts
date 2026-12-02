import { Global, Module } from '@nestjs/common';
import { KEY_VERSIONS_IN_USE, type KeyVersionsInUse } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Versiones de la clave maestra que todavía envuelven alguna clave de datos guardada, leídas de la cabecera de cada
 * sobre (bytes 5 y 6) y no de una columna aparte (ADR-0021). Incluye los archivos eliminados en forma lógica: se
 * pueden restaurar y siguen necesitando su clave. Suma las de los campos cifrados de personas y cuentas (cabecera del valor,
 * mismos bytes 5 y 6), también de las eliminadas, y la versión de índice ciego de cada inmobiliaria.
 */
export function keyVersionsInUse(prisma: Pick<PrismaService, 'baseClient'>): KeyVersionsInUse {
  return async () => {
    const rows = await prisma.baseClient.$queryRaw<Array<{ v: number }>>`
      -- incluye eliminados: un archivo eliminado se puede restaurar y sigue necesitando su versión de clave.
      SELECT DISTINCT (get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6))::int AS v FROM "stored_files"
      UNION SELECT (get_byte("cuitEnc", 5) * 256 + get_byte("cuitEnc", 6))::int FROM "persons" WHERE length("cuitEnc") >= 7
      UNION SELECT (get_byte("dniEnc", 5) * 256 + get_byte("dniEnc", 6))::int FROM "persons" WHERE length("dniEnc") >= 7
      UNION SELECT (get_byte("cbuEnc", 5) * 256 + get_byte("cbuEnc", 6))::int FROM "person_bank_accounts" WHERE length("cbuEnc") >= 7
      UNION SELECT (get_byte("aliasEnc", 5) * 256 + get_byte("aliasEnc", 6))::int FROM "person_bank_accounts" WHERE length("aliasEnc") >= 7
      UNION SELECT (get_byte("holderEnc", 5) * 256 + get_byte("holderEnc", 6))::int FROM "person_bank_accounts" WHERE length("holderEnc") >= 7
      UNION SELECT "piiIndexKeyVersion"::int FROM "tenants"`;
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
