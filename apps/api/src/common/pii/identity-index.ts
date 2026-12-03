import { DataKeyUnavailableError, FileCryptoUsageError } from '../file-crypto/errors';
import { type BlindDomain, bidx } from './blind-index';
import { cuitKey } from './identity-keys';
import { type PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';

/**
 * Índices ciegos de lo que se busca (ADR-0027): la consulta de coincidencias, los controles de disponibilidad y la
 * búsqueda por documento comparan contra `cuitBidx`, `dniBidx` y `cuilDniBidx`, nunca contra el texto. Este módulo
 * calcula el índice de una clave ya normalizada con la versión vigente de la inmobiliaria. Sin la clave cargada falla con
 * 503 `DATA_KEY_UNAVAILABLE`: sin ella no se puede decidir si un documento ya existe.
 */

/** Lo mínimo que hace falta de un cliente de Prisma (o de una transacción) para leer la versión del índice. */
export interface IndexDb {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: any[]): Promise<T>;
}

/** Versión de la clave con que se calculan los índices de la inmobiliaria; en una transacción toma la fila con `FOR KEY SHARE`. */
export async function tenantIndexVersion(db: IndexDb, tenantId: string): Promise<number> {
  const rows = await db.$queryRaw<Array<{ v: number }>>`
    SELECT "piiIndexKeyVersion"::int AS v FROM "tenants" WHERE id = ${tenantId} FOR KEY SHARE`;
  if (rows.length === 0) throw new FileCryptoUsageError('la inmobiliaria no existe');
  return rows[0].v;
}

async function requireKeys(keys: PiiKeyRegistry): Promise<void> {
  await keys.ensureReady();
  if (!keys.ready) throw new DataKeyUnavailableError('unverified');
}

/** Índice del CUIT o CUIL (11 dígitos), o `null` si no hay clave de CUIT. */
export async function cuitIndex(db: IndexDb, tenantId: string, cuit: string | null | undefined, keys: PiiKeyRegistry = piiKeyRegistry): Promise<string | null> {
  const key = cuitKey(cuit);
  if (!key) return null;
  await requireKeys(keys);
  return bidx(keys, tenantId, await tenantIndexVersion(db, tenantId), 'cuit', key);
}

/** Índices de claves de DNI ya normalizadas (`identityDniKeys`); vacío si no hay ninguna. */
export async function dniIndexes(db: IndexDb, tenantId: string, dniKeys: readonly string[], keys: PiiKeyRegistry = piiKeyRegistry): Promise<string[]> {
  if (dniKeys.length === 0) return [];
  await requireKeys(keys);
  const version = await tenantIndexVersion(db, tenantId);
  return dniKeys.map((key) => bidx(keys, tenantId, version, 'dni' satisfies BlindDomain, key));
}
