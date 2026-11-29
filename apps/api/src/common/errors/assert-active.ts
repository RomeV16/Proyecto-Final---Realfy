import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { onlyDeleted } from '../prisma/soft-delete';

type Row = { id: string };

/** Cliente de Prisma (o transacción) con lo mínimo que necesita la verificación. */
interface PersonClient {
  person: { findMany(args: any): Promise<Row[]> };
}
interface PropertyClient {
  property: { findMany(args: any): Promise<Row[]> };
}

/**
 * Dentro de una transacción (el cliente de una transacción interactiva no tiene `$transaction`)
 * bloquea las filas con FOR SHARE antes de mirarlas: una baja simultánea, que empieza con FOR
 * UPDATE sobre la misma fila, espera a que este vínculo nuevo se confirme y lo ve, o este espera
 * a la baja y ve la fila eliminada. Fuera de una transacción no bloquea nada.
 */
async function lockForShare(client: unknown, table: 'persons' | 'properties', ids: string[]): Promise<void> {
  const c = client as { $queryRaw?: (q: Prisma.Sql) => Promise<unknown>; $transaction?: unknown };
  if (!ids.length || typeof c.$queryRaw !== 'function' || typeof c.$transaction === 'function') return;
  await c.$queryRaw(
    table === 'persons'
      ? Prisma.sql`-- incluye eliminados: solo bloquea las filas por id; si están eliminadas lo decide la consulta siguiente.
          SELECT id FROM persons WHERE id IN (${Prisma.join(ids)}) FOR SHARE`
      : Prisma.sql`-- incluye eliminados: solo bloquea las filas por id; si están eliminadas lo decide la consulta siguiente.
          SELECT id FROM properties WHERE id IN (${Prisma.join(ids)}) FOR SHARE`,
  );
}

/**
 * Una persona eliminada no se puede usar en contratos, ventas, tickets,
 * interesados, cargos ni titularidades. Los ids que no existen se ignoran: de eso se
 * encarga la verificación de existencia de cada servicio, que mira también lo
 * eliminado (`includeDeleted()`) para que este error, y no un 404, sea el que llegue.
 */
export async function assertPersonsActive(
  client: PersonClient,
  personIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(personIds.filter((id): id is string => !!id))];
  if (!ids.length) return;
  await lockForShare(client, 'persons', ids);
  const deleted = await client.person.findMany({
    where: { id: { in: ids }, ...onlyDeleted() },
    select: { id: true },
  });
  if (deleted.length) {
    throw new ConflictException({
      error: 'PERSON_INACTIVE',
      message: 'La persona está eliminada y no se puede usar.',
      personIds: deleted.map((p) => p.id),
    });
  }
}

type MaybeId = string | null | undefined;

/**
 * Ids de `next` que no figuran en `saved`. En un reemplazo de conjunto (locadores, partes,
 * pagadores) o en una fila cuyo `personId` cambia, esos son los vínculos nuevos: solo ellos
 * tienen que estar vivos. Lo ya guardado se conserva aunque se haya eliminado después
 * (ADR-0020).
 */
export function changedIds(saved: Iterable<MaybeId>, next: Iterable<MaybeId>): string[] {
  const had = new Set([...saved].filter((id): id is string => !!id));
  return [...new Set([...next].filter((id): id is string => !!id && !had.has(id)))];
}

/**
 * {@link assertPersonsActive} solo sobre los ids que cambian respecto de lo guardado: un
 * vínculo que ya existía con una persona eliminada después sigue valiendo; uno nuevo con
 * ella da 409 `PERSON_INACTIVE`.
 */
export async function assertChangedPersonsActive(
  client: PersonClient,
  saved: Iterable<MaybeId>,
  next: Iterable<MaybeId>,
): Promise<void> {
  await assertPersonsActive(client, changedIds(saved, next));
}

const DELETED_ERRORS = {
  person: { error: 'PERSON_INACTIVE', message: 'La persona está eliminada y no se puede usar.', key: 'personId' },
  property: { error: 'PROPERTY_INACTIVE', message: 'La propiedad está eliminada y no se puede usar.', key: 'propertyId' },
  lead: { error: 'LEAD_INACTIVE', message: 'El interesado está eliminado y no se puede modificar.', key: 'leadId' },
} as const;

/**
 * Para una fila ya leída con `includeDeleted()`: si está eliminada, 409 con el código de
 * su tipo. Va en las escrituras sobre la propia persona, propiedad o interesado (editar,
 * sumarle una cuenta, una visita, una foto) y en los vínculos nuevos; las lecturas y las
 * operaciones sobre registros que ya existen no la llaman.
 */
export function assertNotDeleted(
  row: { id: string; deletedAt?: Date | null } | null | undefined,
  kind: keyof typeof DELETED_ERRORS,
): void {
  if (!row?.deletedAt) return;
  const e = DELETED_ERRORS[kind];
  throw new ConflictException({ error: e.error, message: e.message, [e.key]: row.id });
}

/** Igual que {@link assertPersonsActive}, para una propiedad eliminada. */
export async function assertPropertyActive(
  client: PropertyClient,
  propertyId: string | null | undefined,
): Promise<void> {
  if (!propertyId) return;
  await lockForShare(client, 'properties', [propertyId]);
  const deleted = await client.property.findMany({
    where: { id: propertyId, ...onlyDeleted() },
    select: { id: true },
  });
  if (deleted.length) {
    throw new ConflictException({
      error: 'PROPERTY_INACTIVE',
      message: 'La propiedad está eliminada y no se puede usar.',
      propertyId,
    });
  }
}
