import { Prisma } from '@prisma/client';
import { normalizeSearch } from '@realfy/shared';
import { escapeLike } from '../validation/search-words';

/** Tablas y columnas que se pueden buscar sin acentos (los identificadores van tal cual en el SQL). */
const SEARCHABLE = {
  tickets: ['title', 'description'],
  conversations: ['counterpartName', 'address', 'subject'],
  contract_templates: ['name'],
  email_templates: ['name', 'subject'],
  leads: ['notes'],
  properties: ['city'],
} as const;

interface RawReader {
  $queryRaw(query: Prisma.Sql): PromiseLike<unknown>;
}

/**
 * Ids de las filas de la inmobiliaria cuyo texto contiene `text` sin distinguir acentos ni mayúsculas, para las
 * columnas que no tienen una copia normalizada. Usa la misma función de la base que llena `searchText`.
 *
 * La consulta es SQL directo y no pasa por las extensiones del cliente: filtra por inmobiliaria acá, y quien la
 * usa combina los ids con su propia consulta, que es la que aplica la eliminación lógica y el resto de los filtros.
 */
export async function idsMatchingText<T extends keyof typeof SEARCHABLE>(
  db: unknown,
  tenantId: string | undefined,
  table: T,
  columns: readonly (typeof SEARCHABLE)[T][number][],
  text: string,
): Promise<string[]> {
  const needle = normalizeSearch(text);
  if (!tenantId || needle === '') return [];
  const pattern = `%${escapeLike(needle)}%`;
  const matches = columns.map((column) => Prisma.sql`realfy_normalize_search(${Prisma.raw(`"${column}"`)}) LIKE ${pattern}`);
  const rows = (await (db as RawReader).$queryRaw(
    Prisma.sql`SELECT "id" FROM ${Prisma.raw(`"${table}"`)} WHERE "tenantId" = ${tenantId} AND (${Prisma.join(matches, ' OR ')})`,
  )) as { id: string }[];
  return rows.map((row) => row.id);
}
