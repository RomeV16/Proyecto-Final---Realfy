import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ContractStatus, OPEN_SALES_STATUSES, resolveInvoicingSettings, resolveOperationalDefaults } from '@realfy/shared';

/** Lo que impide una baja, con el enlace a la pantalla donde se resuelve (la web lo muestra tal cual). */
export interface RemovalBlocker {
  entity: string;
  id: string;
  label: string;
  href: string;
}

/**
 * Un contrato abierto: Activo, en Borrador, Vencido sin cerrar («sin decisión»: sigue activo o sin fecha de
 * cierre) o Rescindido pendiente de entrega. Uno Vencido ya cerrado por la entrega, Rescindido con la entrega,
 * Renovado o Archivado es historia: lo que queda
 * pendiente de él (liquidaciones impagas, saldo, depósito, llaves) se controla aparte.
 */
/** Rescindido con las llaves sin devolver (el mismo criterio que `PENDING_HANDOVER` de `contracts/contract-end.ts`). */
export const PENDING_HANDOVER_CONTRACT = {
  status: ContractStatus.Rescindido,
  deliveredAt: null,
  terminationDate: { not: null },
};

export const OPEN_CONTRACT = {
  OR: [
    { status: { in: [ContractStatus.Activo, ContractStatus.Borrador] } },
    { status: ContractStatus.Vencido, OR: [{ isActive: true }, { closedAt: null }] },
    // Rescindido con las llaves sin devolver: sigue ocupando la propiedad hasta «Registrar entrega».
    PENDING_HANDOVER_CONTRACT,
  ],
};
/** Estados en que un ticket ya no necesita a nadie. */
export const CLOSED_TICKET_STATUSES = ['Resuelto', 'Cerrado', 'Cancelado'];
const UNPAID_LIQUIDACION_STATUSES = ['Enviada', 'Vencida'];
const AUTO_INVOICING = ['AlPagar', 'AlEmitirEstado'];
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * La baja empieza bloqueando su fila (FOR UPDATE, con la inmobiliaria): un vínculo nuevo
 * simultáneo, que lee la misma fila con FOR SHARE, espera o la ve eliminada, y la comprobación de
 * la baja ve lo que ese vínculo confirmó. Va dentro de la transacción de la baja.
 */
export async function lockForRemoval(tx: any, table: 'persons' | 'properties', tenantId: string, id: string): Promise<void> {
  await tx.$queryRaw(
    table === 'persons'
      ? Prisma.sql`-- incluye eliminados: bloqueo por id de la fila que se elimina; si ya estaba eliminada lo decide quien llama.
          SELECT id FROM persons WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`
      : Prisma.sql`-- incluye eliminados: bloqueo por id de la fila que se elimina; si ya estaba eliminada lo decide quien llama.
          SELECT id FROM properties WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`,
  );
}

function blocked(error: string, message: string, items: RemovalBlocker[], extra: Record<string, unknown> = {}): never {
  throw new ConflictException({ error, message, items, ...extra });
}

/**
 * Un proveedor con tickets abiertos o presupuestos pendientes no se da de baja. Es parte de la baja
 * de la persona y también de la baja de su perfil de proveedor cuando la persona sigue activa con
 * otros roles.
 */
export async function assertProviderHasNoOpenWork(client: any, personId: string): Promise<void> {
  const [tickets, quotes] = await Promise.all([
    client.ticket.findMany({
      where: { providerId: personId, status: { notIn: CLOSED_TICKET_STATUSES } },
      select: { id: true, title: true },
      take: 5,
    }),
    client.ticketQuote.findMany({
      where: { providerId: personId, status: 'Pendiente' },
      select: { id: true, ticketId: true },
      take: 5,
    }),
  ]);
  if (tickets.length > 0 || quotes.length > 0) {
    blocked(
      'PROVIDER_HAS_OPEN_WORK',
      'No se puede eliminar: el proveedor tiene tickets abiertos o presupuestos pendientes. Cerralos o reasignalos primero.',
      [
        ...tickets.map((t: any) => ({ entity: 'Ticket', id: t.id, label: t.title ?? t.id, href: `/tickets/${t.id}` })),
        ...quotes.map((q: any) => ({ entity: 'TicketQuote', id: q.id, label: q.ticketId, href: `/tickets/${q.ticketId}` })),
      ],
    );
  }
}

/**
 * Una persona no se puede eliminar mientras algo en curso depende de ella; primero hay que
 * resolverlo (ADR-0020). Corre dentro de la transacción de la baja (`client` es la
 * transacción). Rige para las bajas nuevas: la migración y la reparación al arrancar
 * convierten lo histórico tal cual.
 *
 * - Parte (locador vigente, cobrador vigente, inquilino o garante, también el garante de una
 *   renovación vigente) de un contrato Activo, en Borrador o Vencido sin cerrar, o de una venta abierta.
 *   Un contrato cerrado (Vencido con la entrega, Rescindido, Renovado o Archivado) no bloquea por sí solo.
 * - Inquilino con liquidaciones impagas (Enviada o Vencida), aunque el contrato esté cerrado.
 * - Locador con saldo distinto de cero en su cuenta corriente o en una custodia.
 * - Tenedor de un depósito sin devolver, inquilino de un contrato con el depósito sin devolver, o quien tiene
 *   un juego de llaves.
 * - Proveedor con tickets abiertos o presupuestos pendientes.
 * - Emisor fiscal activo con la facturación automática encendida.
 * - Apoderado con un poder vigente.
 */
export async function assertPersonRemovable(client: any, personId: string): Promise<void> {
  const now = new Date();
  const current = { OR: [{ validTo: null }, { validTo: { gt: now } }] };
  const contracts = await client.contract.findMany({
    where: {
      ...OPEN_CONTRACT,
      AND: [
        {
          OR: [
            { persons: { some: { personId } } },
            // Garante que reafirmó la garantía en una renovación todavía vigente.
            { periods: { some: { guarantorPersonIds: { has: personId }, endDate: { gt: now } } } },
            { lessors: { some: { personId, ...current } } },
            // Cobrador de un locador vigente.
            { lessors: { some: { payeePersonId: personId, ...current } } },
          ],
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
      .map((c: any) => `«${c.property?.title ?? c.id}» (${c.status}, ${day(c.startDate)} a ${day(c.endDate)})`)
      .join('; ');
    blocked(
      'PERSON_HAS_OPEN_CONTRACTS',
      `No se puede eliminar: la persona es parte o cobradora de ${contracts.length === 1 ? 'un contrato' : 'contratos'} Activo, Vencido sin cerrar o en Borrador: ${named}. Resolvé o cambiá ${contracts.length === 1 ? 'ese contrato' : 'esos contratos'} primero.`,
      contracts.map((c: any) => ({ entity: 'Contract', id: c.id, label: c.property?.title ?? c.id, href: `/contracts/${c.id}` })),
      {
        contracts: contracts.map((c: any) => ({
          id: c.id,
          status: c.status,
          property: c.property?.title ?? null,
          startDate: day(c.startDate),
          endDate: day(c.endDate),
        })),
      },
    );
  }

  const openSales = await client.salesOperation.findMany({
    where: { status: { in: [...OPEN_SALES_STATUSES] }, parties: { some: { personId } } },
    select: { id: true, property: { select: { title: true } } },
    take: 5,
  });
  if (openSales.length > 0) {
    blocked(
      'PERSON_HAS_OPEN_SALES',
      'No se puede eliminar: la persona es parte de una operación de venta abierta. Cerrala o cancelala primero.',
      openSales.map((s: any) => ({ entity: 'SalesOperation', id: s.id, label: s.property?.title ?? s.id, href: `/ventas/${s.id}` })),
    );
  }

  const unpaid = await client.liquidacion.findMany({
    where: {
      status: { in: UNPAID_LIQUIDACION_STATUSES },
      contract: { persons: { some: { personId, role: 'Inquilino' } } },
    },
    select: { id: true, period: true, status: true },
    orderBy: { period: 'asc' },
    take: 5,
  });
  if (unpaid.length > 0) {
    blocked(
      'PERSON_HAS_UNPAID_LIQUIDACIONES',
      'No se puede eliminar: la persona tiene liquidaciones impagas como inquilina. Cobralas o anulalas primero.',
      unpaid.map((l: any) => ({ entity: 'Liquidacion', id: l.id, label: `${day(l.period).slice(0, 7)} (${l.status})`, href: `/liquidaciones/${l.id}` })),
    );
  }

  const ledger: any[] = await client.ownerLedgerEntry.groupBy({
    by: ['currency'],
    where: { personId },
    _sum: { amount: true },
  });
  const custodies: any[] = await client.financialAccount.findMany({
    where: { kind: 'Custodia', ownerPersonId: personId, isActive: true },
    select: { id: true, currency: true, name: true },
  });
  const custodyBalance = new Map<string, number>();
  if (custodies.length > 0) {
    const moves: any[] = await client.cashMovement.groupBy({
      by: ['accountId', 'direction'],
      where: { accountId: { in: custodies.map((c) => c.id) } },
      _sum: { amount: true },
    });
    for (const m of moves) {
      const value = Number(m._sum.amount ?? 0) * (m.direction === 'Out' ? -1 : 1);
      custodyBalance.set(m.accountId, (custodyBalance.get(m.accountId) ?? 0) + value);
    }
  }
  const balanceItems: RemovalBlocker[] = [
    ...ledger
      .filter((r) => Number(r._sum.amount ?? 0) !== 0)
      .map((r) => ({ entity: 'OwnerLedger', id: `${personId}:${r.currency}`, label: `${r.currency} ${String(r._sum.amount)}`, href: `/locadores/${personId}` })),
    ...custodies
      .filter((c) => Math.abs(custodyBalance.get(c.id) ?? 0) >= 0.005)
      .map((c) => ({ entity: 'FinancialAccount', id: c.id, label: `${c.name} (${c.currency})`, href: '/caja' })),
  ];
  if (balanceItems.length > 0) {
    blocked(
      'PERSON_HAS_BALANCE',
      'No se puede eliminar: la persona tiene saldo en su cuenta corriente o en una custodia. Liquidalo o pagalo primero.',
      balanceItems,
    );
  }

  const deposits = await client.contractDeposit.findMany({
    // Solo con dinero recibido: un depósito Pendiente nunca llegó a manos de nadie.
    where: { heldByPersonId: personId, status: { in: ['Parcial', 'Cobrado'] } },
    select: { id: true, contractId: true, currency: true, amount: true },
    take: 5,
  });
  if (deposits.length > 0) {
    blocked(
      'PERSON_HOLDS_DEPOSIT',
      'No se puede eliminar: la persona tiene en su poder un depósito sin devolver. Registrá la devolución o cambiá el tenedor primero.',
      deposits.map((d: any) => ({ entity: 'ContractDeposit', id: d.id, label: `${d.currency} ${String(d.amount)}`, href: `/contracts/${d.contractId}` })),
    );
  }

  // El depósito de un contrato ya cerrado que todavía no se le devolvió al inquilino: la devolución es a él.
  const owed = await client.contractDeposit.findMany({
    where: { status: { in: ['Parcial', 'Cobrado'] }, contract: { persons: { some: { personId, role: 'Inquilino' } } } },
    select: { id: true, contractId: true, currency: true, amount: true },
    take: 5,
  });
  if (owed.length > 0) {
    blocked(
      'PERSON_HAS_PENDING_DEPOSIT',
      'No se puede eliminar: la persona es inquilina de un contrato con el depósito sin devolver. Registrá la devolución primero.',
      owed.map((d: any) => ({ entity: 'ContractDeposit', id: d.id, label: `${d.currency} ${String(d.amount)}`, href: `/contracts/${d.contractId}` })),
    );
  }

  const keys = await client.keySet.findMany({
    where: { holderPersonId: personId, holder: { not: 'Oficina' }, isActive: true },
    select: { id: true, propertyId: true, property: { select: { title: true } } },
    take: 5,
  });
  if (keys.length > 0) {
    blocked(
      'PERSON_HOLDS_KEYS',
      'No se puede eliminar: la persona tiene un juego de llaves. Registrá la devolución a la oficina primero.',
      keys.map((k: any) => ({ entity: 'KeySet', id: k.id, label: k.property?.title ?? k.propertyId, href: `/properties/${k.propertyId}` })),
    );
  }

  await assertProviderHasNoOpenWork(client, personId);

  const issuer = await client.arcaIssuer.findFirst({
    where: { personId, deletedAt: null },
    select: { id: true, tenantId: true, invoicingSettings: true },
  });
  if (issuer) {
    const tenant = await client.tenant.findUnique({ where: { id: issuer.tenantId }, select: { operationalDefaults: true } });
    const agency = resolveOperationalDefaults(tenant?.operationalDefaults).invoicing;
    const own = issuer.invoicingSettings && typeof issuer.invoicingSettings === 'object' ? (issuer.invoicingSettings as any) : null;
    if (AUTO_INVOICING.includes(resolveInvoicingSettings(agency, own).when)) {
      blocked(
        'PERSON_HAS_AUTO_INVOICING',
        'No se puede eliminar: la persona es un emisor fiscal con la facturación automática encendida. Apagala primero.',
        [{ entity: 'ArcaIssuer', id: issuer.id, label: issuer.id, href: `/persons/${personId}` }],
      );
    }
  }

  const powers = await client.powerOfAttorney.findMany({
    where: { agentId: personId, ...current },
    select: { id: true, principalId: true },
    take: 5,
  });
  if (powers.length > 0) {
    blocked(
      'PERSON_HAS_ACTIVE_POWERS',
      'No se puede eliminar: la persona es apoderada en un poder vigente. Cerrá su vigencia primero.',
      powers.map((p: any) => ({ entity: 'PowerOfAttorney', id: p.id, label: p.principalId, href: `/persons/${p.principalId}` })),
    );
  }
}

/**
 * Una propiedad no se puede eliminar con contratos Activo, Vencido sin cerrar o en Borrador, una venta
 * abierta, tickets abiertos o llaves fuera de la oficina. Corre dentro de la transacción de
 * la baja y rige para las bajas nuevas, como {@link assertPersonRemovable}.
 */
export async function assertPropertyRemovable(client: any, propertyId: string): Promise<void> {
  const openContracts = await client.contract.findMany({
    where: { propertyId, ...OPEN_CONTRACT },
    select: { id: true, status: true, startDate: true, endDate: true },
    orderBy: { startDate: 'asc' },
    take: 5,
  });
  if (openContracts.length > 0) {
    const named = openContracts.map((c: any) => `${c.status}, ${day(c.startDate)} a ${day(c.endDate)}`).join('; ');
    blocked(
      'PROPERTY_HAS_ACTIVE_CONTRACTS',
      `No se puede eliminar: la propiedad tiene contratos Activos, Vencidos sin cerrar o en Borrador (${named}). Resolvelos primero.`,
      openContracts.map((c: any) => ({ entity: 'Contract', id: c.id, label: `${c.status} ${day(c.startDate)}`, href: `/contracts/${c.id}` })),
      {
        activeContracts: openContracts.length,
        contracts: openContracts.map((c: any) => ({ id: c.id, status: c.status, startDate: day(c.startDate), endDate: day(c.endDate) })),
      },
    );
  }

  const openSales = await client.salesOperation.findMany({
    where: { propertyId, status: { in: [...OPEN_SALES_STATUSES] } },
    select: { id: true },
    take: 5,
  });
  if (openSales.length > 0) {
    blocked(
      'PROPERTY_HAS_OPEN_SALES',
      'No se puede eliminar: la propiedad tiene una operación de venta abierta. Cerrala o cancelala primero.',
      openSales.map((s: any) => ({ entity: 'SalesOperation', id: s.id, label: s.id, href: `/ventas/${s.id}` })),
    );
  }

  const tickets = await client.ticket.findMany({
    where: { propertyId, status: { notIn: CLOSED_TICKET_STATUSES } },
    select: { id: true, title: true },
    take: 5,
  });
  if (tickets.length > 0) {
    blocked(
      'PROPERTY_HAS_OPEN_TICKETS',
      'No se puede eliminar: la propiedad tiene tickets abiertos. Cerralos primero.',
      tickets.map((t: any) => ({ entity: 'Ticket', id: t.id, label: t.title ?? t.id, href: `/tickets/${t.id}` })),
    );
  }

  const keys = await client.keySet.findMany({
    where: { propertyId, holder: { not: 'Oficina' }, isActive: true },
    select: { id: true, label: true, holderName: true },
    take: 5,
  });
  if (keys.length > 0) {
    blocked(
      'PROPERTY_KEYS_OUT',
      'No se puede eliminar: hay llaves de la propiedad fuera de la oficina. Registrá su devolución primero.',
      keys.map((k: any) => ({ entity: 'KeySet', id: k.id, label: k.label ?? k.holderName ?? k.id, href: `/properties/${propertyId}` })),
    );
  }
}
