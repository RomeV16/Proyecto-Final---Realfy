import { testPii } from '../../common/pii/pii.testing';
import { DEFAULT_READ_POLICY } from '@realfy/shared';
import { PersonBankAccountsService } from './person-bank-accounts.service';

type Account = {
  id: string;
  personId: string;
  currency: string;
  isDefault: boolean;
  [k: string]: unknown;
};

/**
 * Cuentas en memoria con la misma semántica de filtros que usa el servicio. Como la extensión de eliminación lógica
 * (ADR-0020), las lecturas y actualizaciones no ven las cuentas quitadas.
 */
function createFixture(initial: Account[] = [], payoutContracts: Array<{ id: string; property: { title: string } | null }> = []) {
  const accounts: Account[] = [...initial];
  let seq = 0;
  const pii = testPii();
  /** Lo que hace la lectura transparente de Prisma: el CBU, el alias y el titular salen descifrados de su `*Enc`. */
  const readThrough = (row: Account) => {
    for (const field of ['cbu', 'alias', 'holder'] as const) {
      const sealed = row[`${field}Enc`] as Uint8Array | null | undefined;
      if (sealed !== undefined) row[field] = sealed ? pii.open(field, row.tenantId as string, row.id, sealed) : null;
    }
    return row;
  };
  const matches = (a: Account, where: Record<string, any> = {}) =>
    !a.deletedAt &&
    Object.entries(where).every(([k, v]) =>
      v && typeof v === 'object' && 'not' in v ? a[k] !== v.not : a[k] === v,
    );

  // Como Prisma: la operación corre recién cuando se espera (o entra al $transaction).
  const lazy = <T>(fn: () => T) =>
    ({ then: (res: any, rej: any) => Promise.resolve().then(fn).then(res, rej) }) as PromiseLike<T>;

  const model = {
    findFirst: jest.fn(async ({ where }: any) => accounts.find((a) => matches(a, where)) ?? null),
    findMany: jest.fn(async ({ where }: any) => accounts.filter((a) => matches(a, where))),
    count: jest.fn(async ({ where }: any) => accounts.filter((a) => matches(a, where)).length),
    create: jest.fn(({ data }: any) =>
      lazy(() => {
        const row = { id: `acc-${++seq}`, ...data } as Account;
        accounts.push(readThrough(row));
        return row;
      }),
    ),
    update: jest.fn(({ where, data }: any) =>
      lazy(() => {
        const row = accounts.find((a) => a.id === where.id)!;
        Object.assign(row, data);
        return readThrough(row);
      }),
    ),
    updateMany: jest.fn(({ where, data }: any) =>
      lazy(() => {
        accounts.filter((a) => matches(a, where)).forEach((a) => Object.assign(a, data));
        return { count: 0 };
      }),
    ),
    delete: jest.fn(({ where }: any) => {
      accounts.splice(accounts.findIndex((a) => a.id === where.id), 1);
      return Promise.resolve({});
    }),
  };

  const prisma: any = {
    client: {
      person: {
        findFirst: jest.fn(async ({ where }: any) =>
          where.id === 'p1' ? { id: 'p1', firstName: 'Ana', lastName: 'Prueba' } : null,
        ),
      },
      personBankAccount: model,
      // Contratos abiertos con un locador vigente que cobra en la cuenta (el `where` lo arma el servicio).
      contract: { findMany: jest.fn(async () => payoutContracts) },
      $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma.client) : Promise.all(arg))),
      // El cerrojo de la cuenta (FOR UPDATE): devuelve la fila si está viva.
      $queryRaw: jest.fn(async (query: any) => {
        const id = query.values?.[0];
        return accounts.some((a) => a.id === id && !a.deletedAt) ? [{ id }] : [];
      }),
    },
  };
  const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u-1' };
  const service = new PersonBankAccountsService(prisma as any, tenantContext as any, pii);
  return { service, accounts, prisma };
}

const validCbu = '0000000000000000000001';

describe('PersonBankAccountsService', () => {
  it('first account of a currency becomes the default even if not asked', async () => {
    const { service } = createFixture();
    const created = await service.create('p1', { currency: 'USD', cbu: validCbu, isDefault: false });
    expect(created.isDefault).toBe(true);
    expect(created.holder).toBe('Ana Prueba');
  });

  it('a second account of the same currency is not default unless requested', async () => {
    const { service } = createFixture();
    await service.create('p1', { currency: 'ARS', alias: 'uno' });
    const second = await service.create('p1', { currency: 'ARS', alias: 'dos' });
    expect(second.isDefault).toBe(false);
  });

  it('creating a default account demotes the previous default of that currency only', async () => {
    const { service, accounts } = createFixture();
    await service.create('p1', { currency: 'ARS', alias: 'ars-1' });
    await service.create('p1', { currency: 'USD', alias: 'usd-1' });
    await service.create('p1', { currency: 'ARS', alias: 'ars-2', isDefault: true });

    const ars = accounts.filter((a) => a.currency === 'ARS');
    expect(ars.filter((a) => a.isDefault).map((a) => a.alias)).toEqual(['ars-2']);
    expect(accounts.find((a) => a.alias === 'usd-1')!.isDefault).toBe(true);
  });

  it('promoting an account via update swaps the default', async () => {
    const { service, accounts } = createFixture();
    const first = await service.create('p1', { currency: 'ARS', alias: 'a' });
    const second = await service.create('p1', { currency: 'ARS', alias: 'b' });
    await service.update('p1', second.id, { isDefault: true });
    expect(accounts.find((a) => a.id === first.id)!.isDefault).toBe(false);
    expect(accounts.find((a) => a.id === second.id)!.isDefault).toBe(true);
  });

  it('refuses to unset the default directly (BANK_ACCOUNT_DEFAULT_REQUIRED)', async () => {
    const { service } = createFixture();
    const first = await service.create('p1', { currency: 'ARS', alias: 'a' });
    await expect(service.update('p1', first.id, { isDefault: false })).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_DEFAULT_REQUIRED' },
    });
  });

  it('refuses to delete the default while other accounts of the currency remain', async () => {
    const { service } = createFixture();
    const first = await service.create('p1', { currency: 'ARS', alias: 'a' });
    await service.create('p1', { currency: 'ARS', alias: 'b' });
    await expect(service.remove('p1', first.id)).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_DEFAULT_REQUIRED' },
    });
  });

  it('CP-3700 — allows removing the only account of a currency and non-default accounts: marked, never deleted', async () => {
    const { service, accounts } = createFixture();
    const first = await service.create('p1', { currency: 'ARS', alias: 'a' });
    const second = await service.create('p1', { currency: 'ARS', alias: 'b' });
    await service.remove('p1', second.id);
    await service.remove('p1', first.id);
    expect(accounts).toHaveLength(2);
    expect(accounts.every((a) => a.deletedAt instanceof Date && a.deletedById === 'u-1')).toBe(true);
    // CP-3829: la cuenta quitada deja de ser predeterminada.
    expect(accounts.some((a) => a.isDefault)).toBe(false);
    await expect(service.list('p1')).resolves.toEqual([]);
    // La próxima de la moneda es la predeterminada: las quitadas no cuentan.
    expect((await service.create('p1', { currency: 'ARS', alias: 'c' })).isDefault).toBe(true);
  });

  it('CP-3701 — refuses to remove the payout account of a current lessor of an open contract (BANK_ACCOUNT_IN_USE)', async () => {
    const { service, accounts, prisma } = createFixture([], [{ id: 'c-1', property: { title: 'Casa' } }]);
    const only = await service.create('p1', { currency: 'ARS', alias: 'a' });
    await expect(service.remove('p1', only.id)).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_IN_USE', items: [{ entity: 'Contract', id: 'c-1', label: 'Casa', href: '/contracts/c-1' }] },
    });
    expect(accounts[0].deletedAt).toBeUndefined();
    const where = (prisma.client.contract.findMany as jest.Mock).mock.calls[0][0].where;
    expect(where.lessors).toEqual({ some: { bankAccountId: only.id, OR: [{ validTo: null }, { validTo: { gt: expect.any(Date) } }] } });
  });

  it('rejects a malformed CBU and an unknown person or account', async () => {
    const { service } = createFixture();
    await expect(service.create('p1', { currency: 'ARS', cbu: '123' })).rejects.toMatchObject({
      response: { error: 'VALIDATION_ERROR' },
    });
    await expect(service.list('nope')).rejects.toMatchObject({
      response: { error: 'PERSON_NOT_FOUND' },
    });
    await expect(service.update('p1', 'missing', { alias: 'x' })).rejects.toMatchObject({
      response: { error: 'BANK_ACCOUNT_NOT_FOUND' },
    });
  });

  it('CP-3834 — quitar toma la cuenta con FOR UPDATE antes de mirar a los locadores; si ya está quitada, 404 sin escribir', async () => {
    const { service, accounts, prisma } = createFixture();
    const first = await service.create('p1', { currency: 'ARS', alias: 'a' });
    await service.remove('p1', first.id);
    const sql = (prisma.client.$queryRaw as jest.Mock).mock.calls[0][0] as { strings: string[] };
    expect(sql.strings.join('?')).toContain('FOR UPDATE');
    expect((prisma.client.$queryRaw as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (prisma.client.contract.findMany as jest.Mock).mock.invocationCallOrder[0],
    );
    const updates = (prisma.client.personBankAccount.update as jest.Mock).mock.calls.length;
    await expect(service.remove('p1', first.id)).rejects.toMatchObject({ response: { error: 'BANK_ACCOUNT_NOT_FOUND' } });
    expect((prisma.client.personBankAccount.update as jest.Mock).mock.calls.length).toBe(updates);
    expect(accounts[0].isDefault).toBe(false);
  });
});

describe('PersonBankAccountsService: lectura registrada (CP-4414)', () => {
  const build = (canRead: boolean, accounts: Array<Record<string, unknown>>) => {
    const prisma: any = {
      client: {
        person: { findFirst: jest.fn(async () => ({ id: 'p1' })) },
        personBankAccount: { findMany: jest.fn(async () => accounts) },
      },
    };
    const tenantContext: any = {
      getTenantId: () => 't1',
      getUserId: () => 'u1',
      getUserRoles: () => ['Liquidaciones'],
      getIpAddress: () => '10.0.0.2',
    };
    const policy: any = { ...DEFAULT_READ_POLICY, 'persons.bankAccounts': canRead ? ['Liquidaciones'] : ['Admin'] };
    const readPolicy: any = { getPolicy: jest.fn(async () => policy) };
    const accessLog: any = { record: jest.fn().mockResolvedValue(undefined) };
    return { service: new PersonBankAccountsService(prisma, tenantContext, testPii(), readPolicy, accessLog), accessLog };
  };

  it('quien puede leer las cuentas deja una fila View con la persona como sujeto', async () => {
    const { service, accessLog } = build(true, [{ id: 'a1' }]);
    await service.list('p1');
    expect(accessLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        resource: 'persons.bankAccounts',
        subjectId: 'p1',
        actor: { type: 'Staff', id: 'u1', role: 'Liquidaciones' },
        action: 'View',
        outcome: 'Granted',
      }),
    );
  });

  it('quien no las puede leer (la respuesta sale tapada) o una persona sin cuentas no dejan fila', async () => {
    const hidden = build(false, [{ id: 'a1' }]);
    await hidden.service.list('p1');
    expect(hidden.accessLog.record).not.toHaveBeenCalled();
    const empty = build(true, []);
    await empty.service.list('p1');
    expect(empty.accessLog.record).not.toHaveBeenCalled();
  });
});
