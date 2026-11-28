import { ConflictException } from '@nestjs/common';

type Row = { id: string; isActive: boolean };

/** Cliente de Prisma (o transacción) con lo mínimo que necesita la verificación. */
interface PersonClient {
  person: { findMany(args: any): Promise<Row[]> };
}
interface PropertyClient {
  property: { findMany(args: any): Promise<Row[]> };
}

/**
 * Una persona dada de baja no se puede usar en contratos, ventas, tickets,
 * leads, cargos ni titularidades. Los ids que no existen se ignoran: de eso se
 * encarga la verificación de existencia de cada servicio.
 */
export async function assertPersonsActive(
  client: PersonClient,
  personIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(personIds.filter((id): id is string => !!id))];
  if (!ids.length) return;
  const inactive = await client.person.findMany({
    where: { id: { in: ids }, isActive: false },
    select: { id: true, isActive: true },
  });
  if (inactive.length) {
    throw new ConflictException({
      error: 'PERSON_INACTIVE',
      message: 'La persona está dada de baja y no se puede usar.',
      personIds: inactive.map((p) => p.id),
    });
  }
}

/** Igual que {@link assertPersonsActive}, para una propiedad dada de baja. */
export async function assertPropertyActive(
  client: PropertyClient,
  propertyId: string | null | undefined,
): Promise<void> {
  if (!propertyId) return;
  const inactive = await client.property.findMany({
    where: { id: propertyId, isActive: false },
    select: { id: true, isActive: true },
  });
  if (inactive.length) {
    throw new ConflictException({
      error: 'PROPERTY_INACTIVE',
      message: 'La propiedad está dada de baja y no se puede usar.',
      propertyId,
    });
  }
}
