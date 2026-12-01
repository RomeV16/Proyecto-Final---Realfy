import { INCLUDE_DELETED, onlyDeleted } from '../../common/prisma/soft-delete';
import { assertLessorAccountsAlive, assertLessorRefs } from './lessor-rules';

const AT = new Date('2026-12-01T00:00:00Z');
const ctx = { propertyId: 'pr-1', at: AT };

function dbWith(account: { id: string; deletedAt: Date | null } | null) {
  return {
    person: { findFirst: jest.fn().mockResolvedValue({ id: 'p1', tenantId: 't1' }) },
    personBankAccount: { findFirst: jest.fn().mockResolvedValue(account), findMany: jest.fn().mockResolvedValue([]) },
    contractLessor: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'a1' }]),
  };
}

describe('assertLessorRefs — cuenta de cobro', () => {
  it('CP-3833 — elegir una cuenta quitada es BANK_ACCOUNT_DELETED; una ajena, BANK_ACCOUNT_NOT_OF_LESSOR', async () => {
    const quitada = dbWith({ id: 'a1', deletedAt: new Date() });
    await expect(assertLessorRefs(quitada, { personId: 'p1', bankAccountId: 'a1' }, ctx)).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_DELETED' },
    });
    expect(quitada.personBankAccount.findFirst).toHaveBeenCalledWith({
      where: { id: 'a1', personId: 'p1', deletedAt: INCLUDE_DELETED },
    });
    await expect(assertLessorRefs(dbWith(null), { personId: 'p1', bankAccountId: 'a1' }, ctx)).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_NOT_OF_LESSOR' },
    });
  });

  it('CP-3833 — la cuenta guardada que no cambia se acepta aunque esté quitada, sin cerrojo; una nueva viva se toma en compartido', async () => {
    const quitada = dbWith({ id: 'a1', deletedAt: new Date() });
    await expect(
      assertLessorRefs(quitada, { personId: 'p1', bankAccountId: 'a1' }, { ...ctx, savedBankAccountId: 'a1' }),
    ).resolves.toBeUndefined();
    expect(quitada.$queryRaw).not.toHaveBeenCalled();

    const viva = dbWith({ id: 'a1', deletedAt: null });
    await expect(assertLessorRefs(viva, { personId: 'p1', bankAccountId: 'a1' }, { ...ctx, savedBankAccountId: 'otra' })).resolves.toBeUndefined();
    expect(viva.$queryRaw).toHaveBeenCalledTimes(1);
    expect(JSON.stringify((viva.$queryRaw.mock.calls[0][0] as { strings: string[] }).strings)).toContain('FOR SHARE');
  });
});

describe('assertLessorRefs — cerrojo de la cuenta', () => {
  it('CP-3838 — si la cuenta se quitó entre la lectura y el cerrojo FOR SHARE (0 filas), 400 BANK_ACCOUNT_DELETED', async () => {
    const db = dbWith({ id: 'a1', deletedAt: null });
    db.$queryRaw.mockResolvedValue([]);
    await expect(assertLessorRefs(db, { personId: 'p1', bankAccountId: 'a1' }, ctx)).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_DELETED' },
    });
  });
});

describe('assertLessorAccountsAlive', () => {
  it('CP-3833 — 409 LESSOR_BANK_ACCOUNT_DELETED con los locadores vigentes que cobran en una cuenta quitada', async () => {
    const db = dbWith(null);
    db.contractLessor.findMany.mockResolvedValue([
      { id: 'l1', bankAccountId: 'a1', person: { firstName: 'Ana', lastName: 'Prueba' } },
      { id: 'l2', bankAccountId: 'a2', person: { firstName: 'Beto', lastName: 'Prueba' } },
    ]);
    db.personBankAccount.findMany.mockResolvedValue([{ id: 'a1' }]);
    await expect(assertLessorAccountsAlive(db, 'c1', AT)).rejects.toMatchObject({
      response: { error: 'LESSOR_BANK_ACCOUNT_DELETED', params: { count: 1 }, items: [{ id: 'l1', label: 'Ana Prueba', href: '/contracts/c1' }] },
    });
    expect(db.personBankAccount.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['a1', 'a2'] }, ...onlyDeleted() });
    db.personBankAccount.findMany.mockResolvedValue([]);
    await expect(assertLessorAccountsAlive(db, 'c1', AT)).resolves.toBeUndefined();
  });
});
