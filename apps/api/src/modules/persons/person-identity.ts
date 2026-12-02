import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { personName } from '@realfy/shared';
import { cuitIndex, dniIndexes } from '../../common/pii/identity-index';
import { identityDniKeys } from '../../common/pii/identity-keys';
import { normalizeEmail, normalizePhone } from '../data-quality/normalize';
import { MIN_DNI_DIGITS, assertCuitAvailable, identityErased, isCuitConflict, isIdentityIndexConflict } from './person-write';

export { identityDniKeys };

/**
 * Duplicados en el alta y en el cambio de una persona (observación del profesor; decisión del responsable de
 * producto): el CUIT y el DNI repetidos bloquean, el correo y el teléfono repetidos solo advierten y, para seguir, hay
 * que confirmar con los ids exactos de las coincidencias. La regla se escribe una vez acá y la usan el alta y la edición
 * de personas, la de proveedores y la de interesados. El CUIT se sigue controlando con `assertCuitAvailable`.
 *
 * Las claves son las de `common/pii/identity-keys.ts` (la misma regla de la calidad de datos) y se comparan por su índice
 * ciego guardado (`cuitBidx`, `dniBidx`, `cuilDniBidx`, ADR-0027): el documento nunca viaja en una consulta ni se lee
 * descifrado para decidir un duplicado. Los dos únicos parciales de la base (`persons_cuitBidx_unique` y
 * `persons_dniBidx_unique`) son la última palabra cuando dos altas llegan a la vez.
 *
 * Dos excepciones del DNI (ADR-0026): si las dos personas tienen CUIL/CUIT y son distintos (una libreta de enrolamiento
 * y una cívica pueden repetir número), la coincidencia solo advierte; y un documento con letras (pasaporte) se compara
 * completo, no como DNI.
 */

/** Una persona que coincide con lo que se carga, con lo justo para reconocerla. */
export interface PersonMatch {
  /** `null` cuando quien consulta no puede leer documentos y la coincidencia es por CUIT o DNI. */
  personId: string | null;
  displayName: string | null;
  field: 'cuit' | 'dni' | 'email' | 'phone';
  roles: string[];
  deleted: boolean;
  /** Suprimida a pedido de su titular: no se restaura ni se ofrece restaurarla, y no se muestra quién es. */
  erased?: boolean;
}

/** Lo mínimo que hace falta de un cliente de Prisma (o de una transacción) para las consultas. */
interface RawClient {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

/** Correos en minúsculas y teléfonos a sus 10 dígitos nacionales; lo que no alcanza para comparar se descarta. */
export function contactKeys(input: { email?: string | null; phone?: string | null; phone2?: string | null }): {
  emails: string[];
  phones: string[];
} {
  const email = normalizeEmail(input.email);
  const phones = [...new Set([normalizePhone(input.phone), normalizePhone(input.phone2)].filter((p): p is string => !!p))];
  return { emails: email ? [email] : [], phones };
}

/**
 * Para seguir con un alta o un cambio que coincide por correo o teléfono hay que confirmar cada coincidencia por su id.
 * Si falta alguna, 409 `PERSON_POSSIBLE_DUPLICATE` con todas: si aparece una nueva entre que se vio el aviso y se
 * guardó, se vuelve a preguntar.
 */
export function assertAcknowledged(warnings: readonly PersonMatch[], acknowledged: readonly string[] | undefined): void {
  const seen = new Set(acknowledged ?? []);
  if (warnings.every((w) => w.personId && seen.has(w.personId))) return;
  throw new ConflictException({
    error: 'PERSON_POSSIBLE_DUPLICATE',
    message: 'Another person has the same email, phone or DNI: use that person or confirm that this is a different one',
    warnings,
  });
}

interface MatchRow {
  id: string;
  firstName: string;
  lastName: string;
  deleted: boolean;
  erased?: boolean;
  roles: string[] | null;
}

/** La coincidencia sin decir quién es (para quien no puede leer documentos). */
export const hideOwner = (m: PersonMatch): PersonMatch => ({ ...m, personId: null, displayName: null, roles: [] });

const toMatch = (row: MatchRow, field: PersonMatch['field']): PersonMatch =>
  row.erased
    ? { personId: null, displayName: null, field, roles: [], deleted: true, erased: true }
    : {
        personId: row.id,
        displayName: personName(row),
        field,
        roles: [...(row.roles ?? [])].sort((a, b) => a.localeCompare(b)),
        deleted: row.deleted,
      };

const ROLES_OF = Prisma.sql`ARRAY(SELECT r.role::text FROM person_role_assignments r WHERE r."personId" = p.id AND r."deletedAt" IS NULL)`;

/**
 * Personas de la inmobiliaria con el mismo DNI (directo o el del CUIL), también entre las eliminadas (se ofrece
 * restaurarlas). Las unidas con otra no cuentan: no se restauran y la que queda tiene sus datos. La viva va primero.
 *
 * `blocking` son las que bloquean. Si las dos personas tienen CUIL/CUIT y son distintos, la coincidencia solo advierte
 * (`warnings`, solo entre las vivas): un varón y una mujer pueden repetir el número de libreta. `ownCuit` es el de
 * la persona que se carga. Quien no lee documentos (`canReadDocuments` falso) no recibe advertencias: todo bloquea, así
 * la advertencia, que se confirma por id, no sirve para probar de quién es un DNI. La regla compara `cuitBidx` contra
 * `cuitBidx`, sin descifrar.
 */
export async function findDniOwners(
  db: RawClient,
  tenantId: string,
  keys: readonly string[],
  exceptPersonId?: string,
  ownCuit?: string | null,
  canReadDocuments = false,
): Promise<{ blocking: PersonMatch[]; warnings: PersonMatch[] }> {
  if (keys.length === 0) return { blocking: [], warnings: [] };
  const indexes = await dniIndexes(db as never, tenantId, keys);
  const rows = await db.$queryRaw<(MatchRow & { cuitBidx: string | null })[]>(Prisma.sql`
    SELECT p.id, p."firstName", p."lastName", (p."deletedAt" IS NOT NULL) AS deleted, (p."erasedAt" IS NOT NULL) AS erased, p."cuitBidx", ${ROLES_OF} AS roles
    FROM persons p
    WHERE p."tenantId" = ${tenantId}
      AND p."mergedIntoId" IS NULL
      ${exceptPersonId ? Prisma.sql`AND p.id <> ${exceptPersonId}` : Prisma.empty}
      AND (p."dniBidx" IN (${Prisma.join(indexes)}) OR p."cuilDniBidx" IN (${Prisma.join(indexes)}))
    ORDER BY (p."deletedAt" IS NOT NULL), p."identityConflict", p."createdAt", p.id
    LIMIT 10`);
  const mine = canReadDocuments ? await cuitIndex(db as never, tenantId, ownCuit) : null;
  const blocking: PersonMatch[] = [];
  const warnings: PersonMatch[] = [];
  for (const row of rows) {
    if (mine && row.cuitBidx && mine !== row.cuitBidx) {
      if (!row.deleted) warnings.push(toMatch(row, 'dni'));
    } else {
      blocking.push(toMatch(row, 'dni'));
    }
  }
  return { blocking, warnings };
}

/** Personas de la inmobiliaria con los mismos 11 dígitos de CUIT/CUIL (también eliminadas; la viva primero). */
export async function findCuitOwners(
  db: RawClient,
  tenantId: string,
  cuit: string | null | undefined,
  exceptPersonId?: string,
): Promise<PersonMatch[]> {
  const index = await cuitIndex(db as never, tenantId, cuit);
  if (!index) return [];
  const rows = await db.$queryRaw<MatchRow[]>(Prisma.sql`
    SELECT p.id, p."firstName", p."lastName", (p."deletedAt" IS NOT NULL) AS deleted, (p."erasedAt" IS NOT NULL) AS erased, ${ROLES_OF} AS roles
    FROM persons p
    WHERE p."tenantId" = ${tenantId}
      AND p."mergedIntoId" IS NULL
      AND p."cuitBidx" = ${index}
      ${exceptPersonId ? Prisma.sql`AND p.id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY (p."deletedAt" IS NOT NULL), p."identityConflict", p."createdAt", p.id
    LIMIT 5`);
  return rows.map((row) => toMatch(row, 'cuit'));
}

/**
 * Personas vivas de la inmobiliaria con el mismo correo o alguno de los teléfonos (el principal o el segundo). Se
 * prefiltra en la base por los últimos ocho dígitos y se compara con la misma regla que la calidad de datos.
 */
export async function findContactMatches(
  db: RawClient,
  tenantId: string,
  input: { email?: string | null; phone?: string | null; phone2?: string | null },
  exceptPersonId?: string,
): Promise<PersonMatch[]> {
  const { emails, phones } = contactKeys(input);
  if (emails.length === 0 && phones.length === 0) return [];
  const tails = phones.map((p) => p.slice(-8));
  const rows = await db.$queryRaw<(MatchRow & { email: string | null; phone: string | null; phone2: string | null })[]>(Prisma.sql`
    SELECT p.id, p."firstName", p."lastName", false AS deleted, false AS erased, p.email, p.phone, p.phone2, ${ROLES_OF} AS roles
    FROM persons p
    WHERE p."tenantId" = ${tenantId}
      AND p."deletedAt" IS NULL
      AND p."mergedIntoId" IS NULL
      ${exceptPersonId ? Prisma.sql`AND p.id <> ${exceptPersonId}` : Prisma.empty}
      AND (
        ${emails.length ? Prisma.sql`lower(trim(p.email)) IN (${Prisma.join(emails)})` : Prisma.sql`false`}
        ${tails.length
          ? Prisma.sql`OR right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), 8) IN (${Prisma.join(tails)})
                       OR right(regexp_replace(coalesce(p.phone2, ''), '[^0-9]', '', 'g'), 8) IN (${Prisma.join(tails)})`
          : Prisma.empty}
      )
    ORDER BY p."createdAt", p.id
    LIMIT 20`);
  const matches: PersonMatch[] = [];
  for (const row of rows) {
    const own = contactKeys(row);
    if (own.emails.some((e) => emails.includes(e))) matches.push(toMatch(row, 'email'));
    else if (own.phones.some((p) => phones.includes(p))) matches.push(toMatch(row, 'phone'));
  }
  return matches;
}

/** Datos de contacto que cambian respecto de lo guardado (en la edición solo se advierte por lo que cambia). */
export function changedContact(
  wanted: { email?: string | null; phone?: string | null; phone2?: string | null },
  current: { email?: string | null; phone?: string | null; phone2?: string | null },
): { email?: string | null; phone?: string | null; phone2?: string | null } {
  const before = contactKeys(current);
  const out: { email?: string | null; phone?: string | null; phone2?: string | null } = {};
  const email = normalizeEmail(wanted.email);
  if (wanted.email !== undefined && email && !before.emails.includes(email)) out.email = wanted.email;
  for (const field of ['phone', 'phone2'] as const) {
    const phone = normalizePhone(wanted[field]);
    if (wanted[field] !== undefined && phone && !before.phones.includes(phone)) out[field] = wanted[field];
  }
  return out;
}

/**
 * Rechaza el DNI de otra persona de la inmobiliaria (decisión del responsable de producto: el DNI repetido bloquea),
 * comparado sin puntos ni ceros y cruzado con el que trae un CUIL. Si la otra está viva, 409 `PERSON_DNI_EXISTS` con
 * su id; si está eliminada, `PERSON_DNI_BELONGS_TO_DELETED` con su id, para ofrecer restaurarla. En la edición solo se
 * controla si la clave cambia, así una ficha con un DNI repetido de antes se puede seguir editando.
 *
 * Si las dos tienen CUIL y son distintos y quien escribe lee documentos, no bloquea: devuelve esas coincidencias para que quien llama las sume a las
 * advertencias que se confirman por id ({@link assertAcknowledged}).
 */
export async function assertDniAvailable(
  db: RawClient,
  tenantId: string,
  input: { dni?: string | null; cuit?: string | null; personType?: string | null },
  exceptPersonId?: string,
  current?: { dni?: string | null; cuit?: string | null; personType?: string | null },
  canReadDocuments = false,
): Promise<PersonMatch[]> {
  const before = current ? identityDniKeys(current) : [];
  const keys = identityDniKeys(input).filter((k) => !before.includes(k));
  const { blocking, warnings } = await findDniOwners(db, tenantId, keys, exceptPersonId, input.cuit, canReadDocuments);
  const [owner] = blocking;
  if (!owner) return warnings;
  if (owner.erased) throw identityErased();
  throw new ConflictException(
    owner.deleted
      ? {
          error: 'PERSON_DNI_BELONGS_TO_DELETED',
          message: 'A deleted person already uses that DNI: restore it instead of creating a duplicate',
          personId: owner.personId,
        }
      : {
          error: 'PERSON_DNI_EXISTS',
          message: 'Another person in your organization already has that DNI',
          personId: owner.personId,
        },
  );
}

/**
 * Si el error del índice único de CUIT o de DNI (dos pedidos a la vez con el mismo
 * documento, o una ficha cargada entre el control y la escritura), vuelve a consultar quién lo tiene y responde el mismo
 * 409 que el control previo (`PERSON_CUIT_EXISTS`, `PERSON_DNI_EXISTS` o su variante de eliminada), nunca un 500. Con
 * cualquier otro error no hace nada. Se llama con el cliente fuera de la transacción fallida.
 */
export async function rethrowIdentityConflict(
  err: unknown,
  db: RawClient,
  tenantId: string,
  input: { cuit?: string | null; dni?: string | null; personType?: string | null },
  exceptPersonId?: string,
  current?: { cuit?: string | null; dni?: string | null; personType?: string | null },
): Promise<void> {
  if (!isIdentityIndexConflict(err) && !isCuitConflict(err)) return;
  // En la edición solo se vuelve a controlar el documento que cambia: el que no cambió no puede ser la causa de la carrera.
  await assertCuitAvailable(db, tenantId, input.cuit, exceptPersonId, current?.cuit);
  await assertDniAvailable(db, tenantId, input, exceptPersonId, current);
}

export interface IdentityMarks {
  identityConflict: boolean;
  dniShared: boolean;
}

/**
 * Las marcas de una persona después de cambiarle el documento, con los índices ya calculados (`next`) y los que tenía
 * (`previous`):
 * - `dniShared` queda si el cambio trae una coincidencia confirmada de DNI con otro CUIL (`sharedByChange`) o si el DNI
 *   no cambió y ya la tenía;
 * - `identityConflict` se quita al corregir lo que chocaba: sigue marcada solo si el CUIT o el DNI que no cambió todavía
 *   lo tiene otra ficha dentro de los únicos. Corregir el dato que chocaba la saca de ese estado; el control previo ya
 *   comprobó que el valor nuevo está libre.
 */
export async function nextIdentityMarks(
  tx: RawClient,
  args: {
    tenantId: string;
    personId: string;
    current: IdentityMarks;
    previous: { cuitBidx: string | null; dniBidx: string | null };
    next: { cuitBidx: string | null; dniBidx: string | null };
    sharedByChange: boolean;
  },
): Promise<IdentityMarks> {
  const { tenantId, personId, current, previous, next } = args;
  const cuitSame = next.cuitBidx === previous.cuitBidx;
  const dniSame = next.dniBidx === previous.dniBidx;
  // Sin CUIT ya no hay otro CUIL que justifique compartir el DNI: la marca se recalcula contra los dueños del DNI.
  const dniShared = args.sharedByChange || (dniSame && current.dniShared && next.cuitBidx != null);
  const lostSharedReason = current.dniShared && !dniShared && dniSame;
  let identityConflict = false;
  if (current.identityConflict || lostSharedReason) {
    if (cuitSame && next.cuitBidx) {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        -- incluye eliminados: el único del CUIT las cuenta.
        SELECT id FROM persons WHERE "tenantId" = ${tenantId} AND "cuitBidx" = ${next.cuitBidx} AND id <> ${personId}
          AND NOT "identityConflict" LIMIT 1`);
      identityConflict = rows.length > 0;
    }
    if (!identityConflict && dniSame && next.dniBidx && !dniShared) {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        -- incluye eliminados: el único del DNI las cuenta.
        SELECT id FROM persons WHERE "tenantId" = ${tenantId} AND "dniBidx" = ${next.dniBidx} AND id <> ${personId}
          AND NOT "identityConflict" AND NOT "dniShared" LIMIT 1`);
      identityConflict = rows.length > 0;
    }
  }
  return { identityConflict, dniShared };
}

/**
 * Las marcas que hay que escribir junto con el nuevo documento de una ficha (`columns` son las columnas de identidad ya
 * armadas por `PiiService`), o nada si no cambian. Corrigiendo el dato que chocaba, la ficha sale de `identityConflict`;
 * un cambio que no mueve ninguna clave no toca las marcas. Va dentro de la transacción de la escritura.
 */
export async function identityMarksOnEdit(
  tx: any,
  tenantId: string,
  personId: string,
  columns: { cuitBidx?: string | null; dniBidx?: string | null },
  sharedByChange: boolean,
): Promise<Partial<IdentityMarks>> {
  const stored = await tx.person.findFirst({
    where: { id: personId },
    select: { cuitBidx: true, dniBidx: true, identityConflict: true, dniShared: true },
  });
  if (!stored) return {};
  const marks = await nextIdentityMarks(tx, {
    tenantId,
    personId,
    current: stored,
    previous: stored,
    next: { cuitBidx: columns.cuitBidx ?? null, dniBidx: columns.dniBidx ?? null },
    sharedByChange,
  });
  return marks.identityConflict === stored.identityConflict && marks.dniShared === stored.dniShared ? {} : marks;
}
