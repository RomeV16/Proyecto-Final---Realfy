import { AuditService, sanitizeChanges } from './audit.service';

function setup(ctx: { tenantId?: string; userId?: string; personId?: string } = {}) {
  const create = jest.fn().mockResolvedValue({});
  const tx = { auditLog: { create } } as any;
  const tenantContext = {
    getTenantId: () => ctx.tenantId,
    getUserId: () => ctx.userId,
    getPersonId: () => ctx.personId,
    noteServiceAudit: jest.fn(),
  } as any;
  return { service: new AuditService(tenantContext), tx, create };
}

describe('AuditService.record', () => {
  it('CP-4652 — dentro de una sesión del portal la fila lleva a la persona que actuó', async () => {
    const { service, tx, create } = setup({ tenantId: 't1', personId: 'p9' });
    await service.record(tx, { action: 'UPDATE', entity: 'Ticket', entityId: 'x', after: { a: 1 } });
    expect(create.mock.calls[0][0].data.changes).toEqual({ after: { a: 1 }, actorPersonId: 'p9' });
  });

  it('writes the row with before/after/metadata and the context tenant', async () => {
    const { service, tx, create } = setup({ tenantId: 't1', userId: 'u1' });

    await service.record(tx, {
      action: 'UPDATE',
      entity: 'Penalty',
      entityId: 'p1',
      before: { amount: 1 },
      after: { amount: 2 },
      metadata: { source: 'cron' },
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        tenantId: 't1',
        userId: 'u1',
        action: 'UPDATE',
        entity: 'Penalty',
        entityId: 'p1',
        changes: { source: 'cron', before: { amount: 1 }, after: { amount: 2 } },
        ipAddress: undefined,
        userAgent: undefined,
      },
    });
  });

  it('records no user when userId is null even if the context has one', async () => {
    const { service, tx, create } = setup({ tenantId: 't1', userId: 'u1' });
    await service.record(tx, { action: 'CREATE', entity: 'X', userId: null });
    expect(create.mock.calls[0][0].data.userId).toBeNull();
  });

  it('stores no changes when there is nothing to store', async () => {
    const { service, tx, create } = setup({ tenantId: 't1' });
    await service.record(tx, { action: 'DELETE', entity: 'X' });
    const { data } = create.mock.calls[0][0];
    expect(data.changes).toBeUndefined();
    expect(data.entityId).toBeNull();
    expect(data.userId).toBeNull();
  });

  it('prefers an explicit tenantId and refuses to write without any tenant', async () => {
    const withExplicit = setup();
    await withExplicit.service.record(withExplicit.tx, { action: 'CREATE', entity: 'X', tenantId: 't9' });
    expect(withExplicit.create.mock.calls[0][0].data.tenantId).toBe('t9');

    const none = setup();
    await expect(none.service.record(none.tx, { action: 'CREATE', entity: 'X' })).rejects.toThrow(/no tenant/);
    expect(none.create).not.toHaveBeenCalled();
  });

  it('redacts passwords and tokens, also nested', async () => {
    const { service, tx, create } = setup({ tenantId: 't1' });
    await service.record(tx, {
      action: 'CREATE',
      entity: 'User',
      metadata: { password: 'x', email: 'a@b.test' },
      after: { profile: { refreshToken: 'r', name: 'n' }, list: [{ secret: 's' }] },
    });
    expect(create.mock.calls[0][0].data.changes).toEqual({
      password: '[REDACTED]',
      email: 'a@b.test',
      after: { profile: { refreshToken: '[REDACTED]', name: 'n' }, list: [{ secret: '[REDACTED]' }] },
    });
  });
});

describe('CP-1931: la bitácora no guarda el certificado ni la clave privada', () => {
  it('tapa keyPem y certPem, también anidados', () => {
    const body = {
      certPem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
      keyPem: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      isProduction: false,
      nested: [{ keyPem: 'x' }],
    };
    const clean = sanitizeChanges(body);
    expect(clean).toEqual({ certPem: '[REDACTED]', keyPem: '[REDACTED]', isProduction: false, nested: [{ keyPem: '[REDACTED]' }] });
    expect(JSON.stringify(clean)).not.toContain('PRIVATE KEY');
  });
});

describe('sanitizeChanges', () => {
  it('CP-4033 — el enlace de acceso (lleva el token) y el token nunca quedan en la bitácora, tampoco anidados', () => {
    const clean = sanitizeChanges({ link: 'https://app/activar#t=abc', token: 'abc', roles: ['Ventas'], nested: [{ link: 'x' }] });
    expect(clean).toEqual({ link: '[REDACTED]', token: '[REDACTED]', roles: ['Ventas'], nested: [{ link: '[REDACTED]' }] });
    expect(JSON.stringify(clean)).not.toContain('abc');
  });


  it('leaves primitives, null and dates alone', () => {
    const d = new Date();
    expect(sanitizeChanges(null)).toBeNull();
    expect(sanitizeChanges('x')).toBe('x');
    expect(sanitizeChanges(d)).toBe(d);
  });
});
