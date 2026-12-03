import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { personName } from '@realfy/shared';
import { normalizeEmail, normalizePhone } from '../data-quality/normalize';
import { MIN_DNI_DIGITS, identityErased } from './person-write';

/**
 * Duplicados en el alta y en el cambio de una persona (observación del profesor; decisión del responsable de
 * producto): el CUIT y el DNI repetidos bloquean, el correo y el teléfono repetidos solo advierten y, para seguir, hay
 * que confirmar con los ids exactos de las coincidencias. La regla se escribe una vez acá y la usan el alta y la edición
 * de personas, la de proveedores y la de interesados. El CUIT se sigue controlando con `assertCuitAvailable`.
 *
 * Las claves se calculan al consultar, con las mismas reglas que la calidad de datos (`data-quality/normalize.ts`):
 * guardarlas en columnas propias espera al diseño del cifrado de documentos (índice ciego).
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

const PHYSICAL_CUIT_PREFIXES = ['20', '23', '24', '27'];

/** Un documento con letras o guiones de verificador no es un DNI: se compara completo y con al menos estos caracteres. */
const MIN_DOCUMENT_CHARS = 6;

/** Prefijo de la clave de un documento que no es un DNI numérico, para que nunca coincida con uno. */
const TEXT_KEY_PREFIX = 'T:';

/** Clave de un DNI numérico: sin ceros a la izquierda y de 7 u 8 dígitos (el umbral de la calidad de datos). */
function numericDniKey(digits: string): string | null {
  const key = digits.replace(/^0+/, '');
  return key.length >= MIN_DNI_DIGITS && key.length <= 8 ? key : null;
}

/** El prefijo «DNI» (con sus separadores) que a veces se escribe delante del número. */
const DNI_PREFIX = /^\s*DNI[\s.:-]*/i;

/**
 * Un documento solo de dígitos, con espacios, puntos o guiones como separadores. Un guion con un único carácter al
 * final (`-7`, `-K`) es el verificador de un documento extranjero: no es un DNI.
 */
function isNumericDocument(raw: string): boolean {
  return /^[\d\s.-]*$/.test(raw) && !/-[0-9A-Za-z]$/.test(raw);
}

/**
 * Clave de un documento: un DNI 100 % numérico (se ignoran prefijo «DNI», espacios, puntos y guiones, y se normaliza NFKC) se compara por sus dígitos sin ceros
 * a la izquierda; uno de relleno (menos de {@link MIN_DNI_DIGITS} dígitos) no se compara. Cualquier otro (pasaporte,
 * CI con verificador) se compara completo, en mayúsculas y sin espacios, puntos ni guiones.
 */
function dniKey(value: string | null | undefined): string | null {
  const raw = (value ?? '').normalize('NFKC').replace(DNI_PREFIX, '').trim();
  if (isNumericDocument(raw)) return numericDniKey(raw.replace(/\D/g, ''));
  const full = raw.replace(/[\s.-]/g, '').toUpperCase();
  return full.length >= MIN_DOCUMENT_CHARS ? `${TEXT_KEY_PREFIX}${full}` : null;
}

/** `persons.dni` en NFKC y sin el prefijo «DNI» ni los blancos de los extremos (como en {@link dniKey}). */
const STORED_DNI_RAW = Prisma.sql`btrim(regexp_replace(normalize(coalesce(p.dni, ''), NFKC), '^[[:space:]]*[Dd][Nn][Ii][[:space:].:-]*', ''))`;

/** La misma clave que {@link dniKey}, calculada sobre `persons.dni` en la base. */
const STORED_DNI_KEY = Prisma.sql`(CASE
  WHEN ${STORED_DNI_RAW} ~ '^[0-9[:space:].-]*$' AND ${STORED_DNI_RAW} !~ '-[0-9A-Za-z]$'
    THEN ltrim(regexp_replace(${STORED_DNI_RAW}, '[^0-9]', '', 'g'), '0')
  ELSE ${TEXT_KEY_PREFIX}::text || upper(regexp_replace(${STORED_DNI_RAW}, '[[:space:].-]', '', 'g'))
END)`;

/**
 * Los DNI que identifican a una persona: el cargado y el que trae en el medio el CUIL de una persona física (prefijo
 * 20, 23, 24 o 27). Así se cruza a alguien cargado solo con DNI con otro cargado solo con CUIL. Una persona jurídica no
 * tiene DNI.
 */
export function identityDniKeys(input: { dni?: string | null; cuit?: string | null; personType?: string | null }): string[] {
  const keys: string[] = [];
  const own = dniKey(input.dni);
  if (own) keys.push(own);
  const cuit = (input.cuit ?? '').replace(/\D/g, '');
  if (input.personType !== 'Juridica' && cuit.length === 11 && PHYSICAL_CUIT_PREFIXES.includes(cuit.slice(0, 2))) {
    const fromCuit = numericDniKey(cuit.slice(2, 10));
    if (fromCuit && !keys.includes(fromCuit)) keys.push(fromCuit);
  }
  return keys;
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

/** Los 11 dígitos de un CUIT o CUIL, o `null` si no hay o están incompletos. */
const cuitDigits = (value: string | null | undefined): string | null => {
  const digits = (value ?? '').replace(/\D/g, '');
  return digits.length === 11 ? digits : null;
};

/**
 * Personas de la inmobiliaria con el mismo DNI (directo o el del CUIL), también entre las eliminadas (se ofrece
 * restaurarlas). Las unidas con otra no cuentan: no se restauran y la que queda tiene sus datos. La viva va primero.
 *
 * `blocking` son las que bloquean. Si las dos personas tienen CUIL/CUIT y son distintos, la coincidencia solo advierte
 * (`warnings`, solo entre las vivas): un varón y una mujer pueden repetir el número de libreta. `ownCuit` es el de
 * la persona que se carga. Quien no lee documentos (`canReadDocuments` falso) no recibe advertencias: todo bloquea, así
 * la advertencia, que se confirma por id, no sirve para probar de quién es un DNI.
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
  const rows = await db.$queryRaw<(MatchRow & { cuit: string | null })[]>(Prisma.sql`
    SELECT p.id, p."firstName", p."lastName", (p."deletedAt" IS NOT NULL) AS deleted, (p."erasedAt" IS NOT NULL) AS erased, p.cuit, ${ROLES_OF} AS roles
    FROM persons p
    WHERE p."tenantId" = ${tenantId}
      AND p."mergedIntoId" IS NULL
      ${exceptPersonId ? Prisma.sql`AND p.id <> ${exceptPersonId}` : Prisma.empty}
      AND (
        ${STORED_DNI_KEY} IN (${Prisma.join(keys)})
        OR (
          coalesce(p."personType"::text, 'Fisica') <> 'Juridica'
          AND length(regexp_replace(coalesce(p.cuit, ''), '[^0-9]', '', 'g')) = 11
          AND left(regexp_replace(p.cuit, '[^0-9]', '', 'g'), 2) IN ('20', '23', '24', '27')
          AND ltrim(substr(regexp_replace(p.cuit, '[^0-9]', '', 'g'), 3, 8), '0') IN (${Prisma.join(keys)})
        )
      )
    ORDER BY (p."deletedAt" IS NOT NULL), p."createdAt", p.id
    LIMIT 10`);
  const mine = canReadDocuments ? cuitDigits(ownCuit) : null;
  const blocking: PersonMatch[] = [];
  const warnings: PersonMatch[] = [];
  for (const row of rows) {
    const theirs = cuitDigits(row.cuit);
    if (mine && theirs && mine !== theirs) {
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
  const digits = (cuit ?? '').replace(/\D/g, '');
  if (digits.length !== 11) return [];
  const rows = await db.$queryRaw<MatchRow[]>(Prisma.sql`
    SELECT p.id, p."firstName", p."lastName", (p."deletedAt" IS NOT NULL) AS deleted, (p."erasedAt" IS NOT NULL) AS erased, ${ROLES_OF} AS roles
    FROM persons p
    WHERE p."tenantId" = ${tenantId}
      AND p."mergedIntoId" IS NULL
      AND p.cuit IS NOT NULL
      AND regexp_replace(p.cuit, '[^0-9]', '', 'g') = ${digits}
      ${exceptPersonId ? Prisma.sql`AND p.id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY (p."deletedAt" IS NOT NULL), p."createdAt", p.id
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
