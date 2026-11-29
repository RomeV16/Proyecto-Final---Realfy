import { ConflictException } from '@nestjs/common';
import { ContractStatus, OPEN_SALES_STATUSES } from '@realfy/shared';

/**
 * Una persona que es parte (locador, inquilino o garante, también el garante de una
 * renovación vigente) de un contrato Activo, Vencido o en Borrador, o de una venta abierta,
 * no se puede eliminar: primero hay que resolverlos.
 */
export async function assertPersonRemovable(client: any, personId: string): Promise<void> {
  const now = new Date();
  const open = [ContractStatus.Activo, ContractStatus.Borrador, ContractStatus.Vencido];
  const contracts = await client.contract.findMany({
    where: {
      status: { in: open },
      OR: [
        { persons: { some: { personId } } },
        // Garante que reafirmó la garantía en una renovación todavía vigente.
        { periods: { some: { guarantorPersonIds: { has: personId }, endDate: { gt: now } } } },
        {
          lessors: {
            some: { personId, OR: [{ validTo: null }, { validTo: { gt: now } }] },
          },
        },
      ],
    },
    select: {
      id: true,
      status: true,
      startDate: true,
      endDate: true,
      property: { select: { title: true } },
    },
    orderBy: { startDate: 'asc' },
    take: 5,
  });
  if (contracts.length > 0) {
    const named = contracts
      .map(
        (c: any) =>
          `«${c.property?.title ?? c.id}» (${c.status}, ${c.startDate.toISOString().slice(0, 10)} a ${c.endDate.toISOString().slice(0, 10)})`,
      )
      .join('; ');
    throw new ConflictException({
      error: 'PERSON_HAS_OPEN_CONTRACTS',
      message: `No se puede eliminar: la persona es parte de ${contracts.length === 1 ? 'un contrato' : 'contratos'} Activo, Vencido o en Borrador: ${named}. Resolvé o cambiá ${contracts.length === 1 ? 'ese contrato' : 'esos contratos'} primero.`,
      contracts: contracts.map((c: any) => ({
        id: c.id,
        status: c.status,
        property: c.property?.title ?? null,
        startDate: c.startDate.toISOString().slice(0, 10),
        endDate: c.endDate.toISOString().slice(0, 10),
      })),
    });
  }

  const openSales = await client.salesOperation.count({
    where: { status: { in: [...OPEN_SALES_STATUSES] }, parties: { some: { personId } } },
  });
  if (openSales > 0) {
    throw new ConflictException({
      error: 'PERSON_HAS_OPEN_SALES',
      message: 'No se puede eliminar: la persona es parte de una operación de venta abierta. Cerrala o cancelala primero.',
    });
  }
}
