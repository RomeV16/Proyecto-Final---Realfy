import { Global, Module } from '@nestjs/common';
import { KEY_VERSIONS_IN_USE, type KeyVersionsInUse } from '../file-crypto/keyring.service';
import { OPT_OUT_HASH_PATTERN } from '../messaging/opt-out-key';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Versiones de la clave maestra que todavía envuelven alguna clave de datos guardada, leídas de la cabecera de cada
 * sobre (bytes 5 y 6) y no de una columna aparte (ADR-0021). Incluye los archivos eliminados en forma lógica: se
 * pueden restaurar y siguen necesitando su clave. Suma las de los campos cifrados de personas y cuentas (cabecera del valor,
 * mismos bytes 5 y 6), también de las eliminadas, la de los registros de auditoría sellados y la de las bajas de comunicaciones
 * guardadas como HMAC. La versión de índice ciego de cada inmobiliaria solo cuenta cuando hay algún dato cifrado, índice
 * ciego o baja con dirección `hmac:`: sola (un ambiente que migró desde antes del cifrado, con la versión 1 por defecto) no
 * envuelve nada y no debe exigir un testigo que todavía no existe; ahí el primer arranque lo sella como en una instalación nueva.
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
      UNION SELECT "piiKeyVersion"::int FROM "audit_logs" WHERE "piiKeyVersion" > 0
      -- las bajas de comunicaciones de personas suprimidas (HMAC de la dirección) que no se pudieron volver a calcular en una rotación
      UNION SELECT split_part(address, ':', 2)::int FROM "contact_consents" WHERE address ~ ${OPT_OUT_HASH_PATTERN}`;
    const wrapped = rows.map((row) => row.v);
    if (wrapped.length === 0) {
      // Los índices ciegos de las personas y las bajas con dirección `hmac:` se calculan con la clave de la inmobiliaria:
      // con otra clave dejarían de coincidir (y se escribiría a quien se dio de baja), así que también la exigen.
      const [evidence] = await prisma.baseClient.$queryRaw<Array<{ used: boolean }>>`
        SELECT (
          EXISTS (SELECT 1 FROM "persons" WHERE "cuitBidx" IS NOT NULL OR "dniBidx" IS NOT NULL OR "cuilDniBidx" IS NOT NULL)
          OR EXISTS (SELECT 1 FROM "contact_consents" WHERE "address" LIKE 'hmac:%')
        ) AS used`;
      if (!evidence?.used) return [];
    }
    const indexes = await prisma.baseClient.$queryRaw<Array<{ v: number }>>`
      SELECT DISTINCT "piiIndexKeyVersion"::int AS v FROM "tenants"`;
    return [...new Set([...wrapped, ...indexes.map((row) => row.v)])].sort((a, b) => a - b);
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
