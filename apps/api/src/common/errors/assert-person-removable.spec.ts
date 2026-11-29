import { ConflictException } from '@nestjs/common';
import { assertPersonRemovable, assertPropertyRemovable } from './assert-person-removable';
import { removalMocks } from './assert-person-removable.testing';

const blockOf = async (p: Promise<void>) => {
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(ConflictException);
  return err.getResponse();
};

describe('assertPersonRemovable (CP-1773)', () => {
  it('sin nada en curso deja eliminar, y mira cada cosa de la persona', async () => {
    const db = removalMocks();
    await expect(assertPersonRemovable(db, 'p-1')).resolves.toBeUndefined();
    expect(db.liquidacion.findMany.mock.calls[0][0].where).toEqual({
      status: { in: ['Enviada', 'Vencida'] },
      contract: { persons: { some: { personId: 'p-1', role: 'Inquilino' } } },
    });
    expect(db.contractDeposit.findMany.mock.calls[0][0].where).toEqual({ heldByPersonId: 'p-1', status: { in: ['Parcial', 'Cobrado'] } });
    expect(db.keySet.findMany.mock.calls[0][0].where).toMatchObject({ holderPersonId: 'p-1', holder: { not: 'Oficina' } });
    expect(db.ticketQuote.findMany.mock.calls[0][0].where).toEqual({ providerId: 'p-1', status: 'Pendiente' });
    expect(db.powerOfAttorney.findMany.mock.calls[0][0].where.agentId).toBe('p-1');
  });

  it('liquidaciones impagas como inquilina, con el enlace a cada una', async () => {
    const db = removalMocks();
    db.liquidacion.findMany.mockResolvedValue([{ id: 'l-1', period: new Date('2026-03-01T00:00:00Z'), status: 'Vencida' }]);
    expect(await blockOf(assertPersonRemovable(db, 'p-1'))).toMatchObject({
      error: 'PERSON_HAS_UNPAID_LIQUIDACIONES',
      items: [{ id: 'l-1', label: '2026-03 (Vencida)', href: '/liquidaciones/l-1' }],
    });
  });

  it('saldo en la cuenta corriente o en una custodia; en cero no bloquea', async () => {
    const db = removalMocks();
    db.ownerLedgerEntry.groupBy.mockResolvedValue([{ currency: 'ARS', _sum: { amount: '0' } }]);
    db.financialAccount.findMany.mockResolvedValue([{ id: 'f-1', currency: 'USD', name: 'Custodia' }]);
    db.cashMovement.groupBy.mockResolvedValue([
      { accountId: 'f-1', direction: 'In', _sum: { amount: '100' } },
      { accountId: 'f-1', direction: 'Out', _sum: { amount: '100' } },
    ]);
    await expect(assertPersonRemovable(db, 'p-1')).resolves.toBeUndefined();

    db.cashMovement.groupBy.mockResolvedValue([{ accountId: 'f-1', direction: 'In', _sum: { amount: '40' } }]);
    expect(await blockOf(assertPersonRemovable(db, 'p-1'))).toMatchObject({
      error: 'PERSON_HAS_BALANCE',
      items: [{ entity: 'FinancialAccount', href: '/caja' }],
    });
    db.ownerLedgerEntry.groupBy.mockResolvedValue([{ currency: 'ARS', _sum: { amount: '-15.50' } }]);
    expect((await blockOf(assertPersonRemovable(db, 'p-1'))).items[0]).toMatchObject({ entity: 'OwnerLedger', href: '/locadores/p-1' });
  });

  it('depósito sin devolver, llaves, trabajo de proveedor y poder vigente', async () => {
    const cases: Array<[keyof ReturnType<typeof removalMocks>, unknown[], string, string]> = [
      ['contractDeposit', [{ id: 'd-1', contractId: 'c-9', currency: 'ARS', amount: '10' }], 'PERSON_HOLDS_DEPOSIT', '/contracts/c-9'],
      ['keySet', [{ id: 'k-1', propertyId: 'pr-1', property: { title: 'Casa' } }], 'PERSON_HOLDS_KEYS', '/properties/pr-1'],
      ['ticket', [{ id: 't-1', title: 'Pérdida' }], 'PROVIDER_HAS_OPEN_WORK', '/tickets/t-1'],
      ['ticketQuote', [{ id: 'q-1', ticketId: 't-2' }], 'PROVIDER_HAS_OPEN_WORK', '/tickets/t-2'],
      ['powerOfAttorney', [{ id: 'po-1', principalId: 'p-9' }], 'PERSON_HAS_ACTIVE_POWERS', '/persons/p-9'],
    ];
    for (const [model, rows, error, href] of cases) {
      const db: any = removalMocks();
      db[model].findMany.mockResolvedValue(rows);
      expect(await blockOf(assertPersonRemovable(db, 'p-1'))).toMatchObject({ error, items: [{ href }] });
    }
  });

  it('emisor fiscal: bloquea con la facturación automática propia o de la inmobiliaria, no a pedido', async () => {
    const db = removalMocks();
    db.arcaIssuer.findFirst.mockResolvedValue({ id: 'i-1', tenantId: 't-1', invoicingSettings: { when: 'AlPagar' } });
    expect(await blockOf(assertPersonRemovable(db, 'p-1'))).toMatchObject({ error: 'PERSON_HAS_AUTO_INVOICING', items: [{ href: '/persons/p-1' }] });

    db.arcaIssuer.findFirst.mockResolvedValue({ id: 'i-1', tenantId: 't-1', invoicingSettings: null });
    db.tenant.findUnique.mockResolvedValue({ operationalDefaults: { invoicing: { scope: 'Alquiler', when: 'AlEmitirEstado', vatPct: 0 } } });
    expect((await blockOf(assertPersonRemovable(db, 'p-1'))).error).toBe('PERSON_HAS_AUTO_INVOICING');

    db.arcaIssuer.findFirst.mockResolvedValue({ id: 'i-1', tenantId: 't-1', invoicingSettings: { when: 'Manual' } });
    await expect(assertPersonRemovable(db, 'p-1')).resolves.toBeUndefined();
  });

  it('una venta abierta bloquea con el enlace a la operación', async () => {
    expect(await blockOf(assertPersonRemovable(removalMocks({ sales: 1 }), 'p-1'))).toMatchObject({
      error: 'PERSON_HAS_OPEN_SALES',
      items: [{ href: '/ventas/s-1' }],
    });
  });
});

describe('assertPropertyRemovable (CP-1775)', () => {
  it('reclamos abiertos y llaves fuera de la oficina bloquean; sin nada, deja eliminar', async () => {
    const db = removalMocks();
    await expect(assertPropertyRemovable(db, 'pr-1')).resolves.toBeUndefined();
    expect(db.ticket.findMany.mock.calls[0][0].where).toEqual({ propertyId: 'pr-1', status: { notIn: ['Resuelto', 'Cerrado', 'Cancelado'] } });

    db.ticket.findMany.mockResolvedValue([{ id: 't-1', title: 'Gotera' }]);
    expect(await blockOf(assertPropertyRemovable(db, 'pr-1'))).toMatchObject({ error: 'PROPERTY_HAS_OPEN_TICKETS', items: [{ href: '/tickets/t-1' }] });

    db.ticket.findMany.mockResolvedValue([]);
    db.keySet.findMany.mockResolvedValue([{ id: 'k-1', label: 'Juego 1', holderName: null }]);
    expect(await blockOf(assertPropertyRemovable(db, 'pr-1'))).toMatchObject({ error: 'PROPERTY_KEYS_OUT', items: [{ label: 'Juego 1', href: '/properties/pr-1' }] });
  });
});
