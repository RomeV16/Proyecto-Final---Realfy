import { ConflictException } from '@nestjs/common';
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

/** Igual que {@link assertPersonsActive}, para una propiedad eliminada. */
export async function assertPropertyActive(
  client: PropertyClient,
  propertyId: string | null | undefined,
): Promise<void> {
  if (!propertyId) return;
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
