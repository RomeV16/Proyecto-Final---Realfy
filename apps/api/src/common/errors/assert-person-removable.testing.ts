/**
 * Modelos que leen `assertPersonRemovable` y `assertPropertyRemovable`, vacíos: nada bloquea la
 * baja. Cada spec pisa el que quiere probar (por ejemplo `contract.findMany` con un contrato).
 */
export function removalMocks(over: { contracts?: unknown[]; sales?: number } = {}) {
  return {
    // El bloqueo de la fila al empezar la baja.
    $queryRaw: jest.fn().mockResolvedValue([]),
    contract: { findMany: jest.fn().mockResolvedValue(over.contracts ?? []) },
    salesOperation: {
      findMany: jest.fn().mockResolvedValue(Array.from({ length: over.sales ?? 0 }, (_, i) => ({ id: `s-${i + 1}`, property: { title: 'Casa' } }))),
    },
    liquidacion: { findMany: jest.fn().mockResolvedValue([]) },
    ownerLedgerEntry: { groupBy: jest.fn().mockResolvedValue([]) },
    financialAccount: { findMany: jest.fn().mockResolvedValue([]) },
    cashMovement: { groupBy: jest.fn().mockResolvedValue([]) },
    contractDeposit: { findMany: jest.fn().mockResolvedValue([]) },
    keySet: { findMany: jest.fn().mockResolvedValue([]) },
    ticket: { findMany: jest.fn().mockResolvedValue([]) },
    ticketQuote: { findMany: jest.fn().mockResolvedValue([]) },
    arcaIssuer: { findFirst: jest.fn().mockResolvedValue(null) },
    tenant: { findUnique: jest.fn().mockResolvedValue(null) },
    powerOfAttorney: { findMany: jest.fn().mockResolvedValue([]) },
  };
}
