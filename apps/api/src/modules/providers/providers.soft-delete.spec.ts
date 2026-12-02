import { ConflictException } from '@nestjs/common';
import { piiKeyRegistry } from '../../common/pii/pii-key-registry';
import { testKeyring } from '../../common/pii/pii.testing';
import { ProvidersService } from './providers.service';
import { removalMocks } from '../../common/errors/assert-person-removable.testing';

describe('ProvidersService.softDelete', () => {
  /** Cliente de Prisma mínimo: la transacción corre sobre el mismo objeto, así se ve todo lo que toca. */
  function build(
    contracts: any[] = [],
    opts: { tickets?: any[]; roles?: string[] } = {},
  ) {
    const roles = (opts.roles ?? ['Proveedor']).map((role) => ({ role }));
    const mocks = removalMocks({ contracts });
    const client: any = {
      ...mocks,
      person: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 'pv-1', roles, providerProfile: { id: 'prof-1', isActive: true } })
          .mockResolvedValue({ id: 'pv-1', roles }),
        update: jest.fn().mockResolvedValue({}),
      },
      lead: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      portalRefreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      providerProfile: {
        findFirst: jest.fn().mockResolvedValue({ id: 'prof-1', isActive: true }),
        update: jest.fn().mockResolvedValue({ id: 'prof-1' }),
      },
      portalCredential: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      portalInvitation: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      accessLink: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      messageOutbox: { updateMany: jest.fn() },
      personRoleAssignment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $transaction: jest.fn().mockImplementation((fn: any) => fn(client)),
    };
    client.ticket.findMany.mockResolvedValue(opts.tickets ?? []);
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u-1' };
    const service = new ProvidersService({ client } as any, tenantContext as any, audit as any);
    return { service, client, tx: client, audit };
  }

  const openContract = {
    id: 'c-1',
    status: 'Activo',
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2028-01-01T00:00:00Z'),
    property: { title: 'Depto Centro' },
  };

  it('CP-1735 — eliminar un proveedor que solo es proveedor es eliminar a su persona; el perfil cae con ella y conserva su pausa (DEF-524, CP-2848)', async () => {
    const { service, tx } = build();
    await expect(service.softDelete('pv-1')).resolves.toEqual({ deleted: true, scope: 'person' });
    const { where, data } = tx.person.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'pv-1' });
    expect(data).toMatchObject({ deletedById: 'u-1', isActive: false });
    expect(data.deletedAt).toBeInstanceOf(Date);
    expect(tx.lead.updateMany.mock.calls[0][0].data).toMatchObject({ deletedVia: 'pv-1', isActive: false });
    expect(tx.providerProfile.update).toHaveBeenCalledWith({
      where: { id: 'prof-1' },
      data: { deletedAt: data.deletedAt, deletedById: 'u-1' },
    });
  });

  it('CP-1487 — un proveedor parte de un contrato abierto no se elimina', async () => {
    const { service, tx } = build([openContract]);
    const err = await service.softDelete('pv-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_HAS_OPEN_CONTRACTS' });
    expect(tx.person.update).not.toHaveBeenCalled();
  });

  it('CP-2152 — un proveedor con trabajos abiertos no se elimina: PROVIDER_HAS_OPEN_WORK con los tickets', async () => {
    const { service, tx, audit } = build([], { tickets: [{ id: 't-1', title: 'Pérdida de agua' }] });
    const err = await service.softDelete('pv-1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({
      error: 'PROVIDER_HAS_OPEN_WORK',
      items: [{ entity: 'Ticket', id: 't-1', label: 'Pérdida de agua' }],
    });
    expect(tx.person.update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('CP-2453 — los controles de la baja corren dentro de la transacción, con la persona bloqueada', async () => {
    const { service, client } = build();
    const order: string[] = [];
    client.$transaction.mockImplementationOnce(async (fn: any) => {
      order.push('abre');
      const result = await fn(client);
      order.push('cierra');
      return result;
    });
    client.$queryRaw.mockImplementationOnce(async () => {
      order.push('bloquea');
      return [{ id: 'pv-1' }];
    });
    client.contract.findMany.mockImplementationOnce(async () => {
      order.push('contratos');
      return [];
    });
    await service.softDelete('pv-1');
    expect(order.slice(0, 3)).toEqual(['abre', 'bloquea', 'contratos']);
    expect(order.at(-1)).toBe('cierra');
  });

  it('CP-2153 — con otros roles el perfil recibe su baja y se quita el rol: sin bloqueo por sus contratos, persona activa y auditoría', async () => {
    // Un titular con contratos activos que además es plomero puede dejar de serlo.
    const { service, tx, audit } = build([openContract], { roles: ['Proveedor', 'Propietario'] });
    await expect(service.softDelete('pv-1')).resolves.toEqual({ deleted: true, scope: 'profile' });
    expect(tx.person.update).not.toHaveBeenCalled();
    const { where, data } = tx.providerProfile.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'prof-1' });
    expect(data).toMatchObject({ deletedById: 'u-1' });
    expect(data.deletedAt).toBeInstanceOf(Date);
    // El rol se quita en forma lógica (ADR-0020): darlo de alta otra vez lo reactiva.
    expect(tx.personRoleAssignment.updateMany).toHaveBeenCalledWith({
      where: { personId: 'pv-1', role: 'Proveedor' },
      data: { deletedAt: expect.any(Date), deletedById: expect.anything() },
    });
    expect(tx.contract.findMany).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'DELETE',
        entity: 'ProviderProfile',
        entityId: 'prof-1',
        before: expect.objectContaining({ roles: [{ role: 'Proveedor' }, { role: 'Propietario' }] }),
        after: expect.anything(),
        metadata: expect.objectContaining({ scope: 'profile' }),
      }),
    );
  });

  it('CP-2153 — con otros roles, el trabajo abierto también bloquea la baja del perfil', async () => {
    const { service, tx } = build([], { roles: ['Proveedor', 'Propietario'], tickets: [{ id: 't-1', title: 'Pérdida de agua' }] });
    const err = await service.softDelete('pv-1').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PROVIDER_HAS_OPEN_WORK' });
    expect(tx.providerProfile.update).not.toHaveBeenCalled();
    expect(tx.personRoleAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('CP-2153 — la baja de una persona que solo es proveedor queda en la auditoría', async () => {
    const { service, tx, audit } = build();
    await service.softDelete('pv-1');
    expect(audit.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'DELETE', entity: 'Person', entityId: 'pv-1', metadata: expect.objectContaining({ scope: 'person' }) }),
    );
  });

  it('CP-2154 — editar un proveedor con campos bancarios responde 400 BANK_FIELDS_NOT_ON_UPDATE', async () => {
    const { service } = build();
    const err = await service.update('pv-1', { phone: '1', cbu: '0000000000000000000001' }).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'BANK_FIELDS_NOT_ON_UPDATE' });
  });
});

describe('ProvidersService.create: volver a dar de alta a quien ya existe', () => {
  const profile = { rubros: ['Gas'], coverageZones: ['Norte'] };
  // La persona se busca por el índice ciego del CUIT, con las claves del proceso.
  beforeAll(() => piiKeyRegistry.load(testKeyring()));
  afterAll(() => piiKeyRegistry.clear());

  function build(existing: any) {
    const client: any = {
      person: { findFirst: jest.fn().mockResolvedValue(existing), findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
      providerProfile: {
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'prof-1', ...data })),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'prof-2', ...data })),
      },
      personRoleAssignment: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([{ v: 1 }]),
      $transaction: jest.fn().mockImplementation((fn: any) => fn(client)),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new ProvidersService({ client } as any, { getTenantId: () => 't1' } as any, audit as any);
    return { service, client, audit };
  }

  it('CP-2454 — con el mismo CUIT reutiliza la persona, le suma el rol y reactiva el perfil en vez de duplicarla', async () => {
    const { service, client, audit } = build({
      id: 'a0000000-0000-4000-8000-000000000001',
      tenantId: 't1',
      isActive: true,
      cuit: '20-12345678-6',
      roles: [{ role: 'Propietario' }],
      providerProfile: { id: 'prof-1', isActive: false },
    });
    const result: any = await service.create({ firstName: 'Tito', lastName: 'P', cuit: '20123456786', ...profile });
    expect(client.person.create).not.toHaveBeenCalled();
    expect(client.personRoleAssignment.upsert).toHaveBeenCalled();
    expect(client.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'prof-1' }), data: expect.objectContaining({ isActive: true, rubros: ['Gas'], deletedAt: null, deletedById: null }) }),
    );
    expect(result).toMatchObject({ id: 'a0000000-0000-4000-8000-000000000001', reused: true });
    // Los datos recibidos no pisan los de la persona que ya existía, y la respuesta dice cuáles quedaron sin aplicar.
    expect(result.ignoredFields).toEqual(['firstName', 'lastName']);
    expect(audit.record).toHaveBeenCalled();
  });

  it('CP-2454 — un perfil dado de baja (la persona dejó de ser proveedor) se reactiva con las marcas de baja limpias', async () => {
    const { service, client } = build({
      id: 'pe-1',
      isActive: true,
      roles: [{ role: 'Propietario' }],
      providerProfile: { id: 'prof-1', isActive: true, deletedAt: new Date('2026-11-01T00:00:00Z') },
    });
    await service.create({ firstName: 'Tito', lastName: 'P', cuit: '20-12345678-6', ...profile });
    const arg = client.providerProfile.update.mock.calls[0][0];
    expect(arg.data).toMatchObject({ isActive: true, deletedAt: null, deletedById: null });
    expect(client.providerProfile.create).not.toHaveBeenCalled();
  });

  it('CP-2454 — si ya es proveedor vigente con ese CUIT responde 409 PROVIDER_ALREADY_EXISTS', async () => {
    const { service } = build({
      id: 'pe-1',
      isActive: true,
      roles: [{ role: 'Proveedor' }],
      providerProfile: { id: 'prof-1', isActive: true },
    });
    const err = await service.create({ firstName: 'Tito', lastName: 'P', cuit: '20-12345678-6', ...profile }).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PROVIDER_ALREADY_EXISTS' });
  });
});

describe('ProvidersService: el perfil de una persona eliminada cae con ella y no oculta al proveedor eliminado', () => {
  function build() {
    const client: any = {
      person: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue({ id: 'pv-1', deletedAt: new Date(), roles: [], providerProfile: { id: 'prof-1' } }),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u-1', getUserRoles: () => ['Admin'] };
    const service = new ProvidersService({ client } as any, tenantContext as any, { record: jest.fn() } as any);
    return { service, client };
  }

  it('CP-2848 — la lista de eliminados no exige el perfil vivo; la vigente sí', async () => {
    const { service, client } = build();
    await service.findAll({ deleted: 'only' });
    expect(client.person.findMany.mock.calls[0][0].where.providerProfile).toEqual({ is: {} });
    await service.findAll({});
    expect(client.person.findMany.mock.calls[1][0].where.providerProfile).toEqual({ is: { deletedAt: null } });
  });

  it('CP-2848 — la ficha del proveedor eliminado se busca por el rol y el perfil, vivo o no', async () => {
    const { service, client } = build();
    await service.findOne('pv-1');
    const where = client.person.findFirst.mock.calls[0][0].where;
    expect(where.roles).toEqual({ some: { role: 'Proveedor' } });
    expect(where.OR).toEqual([
      { providerProfile: { is: { deletedAt: null } } },
      { deletedAt: { not: null }, providerProfile: { isNot: null } },
    ]);
  });

  it('CP-2851 — la lista con `include` suma al perfil vivo la persona eliminada con su perfil', async () => {
    const { service, client } = build();
    await service.findAll({ deleted: 'include' });
    expect(client.person.findMany.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ providerProfile: { is: { deletedAt: null } } }, { deletedAt: { not: null }, providerProfile: { is: {} } }] },
    ]);
  });

  it('CP-2851 — editar con el perfil dado de baja responde 409 PROVIDER_PROFILE_DELETED y no escribe', async () => {
    const { service, client } = build();
    client.person.findFirst.mockResolvedValue({ id: 'pv-1', deletedAt: null, providerProfile: { id: 'prof-1', deletedAt: new Date() } });
    client.person.update = jest.fn();
    const err = await service.update('pv-1', { notes: 'x' }).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PROVIDER_PROFILE_DELETED' });
    expect(client.person.update).not.toHaveBeenCalled();
  });
});
