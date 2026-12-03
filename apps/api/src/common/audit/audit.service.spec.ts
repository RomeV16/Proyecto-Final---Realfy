import { DataKeyUnavailableError } from '../file-crypto/errors';
import { isUnreadable, openAudit } from '../pii/audit-seal';
import { PiiKeyRegistry } from '../pii/pii-key-registry';
import { testRegistry } from '../pii/pii.testing';
import { AuditService, sanitizeChanges, sealChanges } from './audit.service';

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
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        tenantId: 't1',
        userId: 'u1',
        action: 'UPDATE',
        entity: 'Penalty',
        entityId: 'p1',
        changes: { source: 'cron', before: { amount: 1 }, after: { amount: 2 } },
        piiKeyVersion: 0,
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

describe('AuditService.record: los datos personales se guardan sellados (ADR-0027)', () => {
  const tenant = { getTenantId: () => 't1', getUserId: () => 'u1', noteServiceAudit: jest.fn() } as any;
  const make = (keys: PiiKeyRegistry) => {
    const create = jest.fn().mockResolvedValue({});
    return { create, tx: { auditLog: { create } } as any, service: new AuditService(tenant, keys) };
  };
  const SENTINEL_CUIT = '20-99887766-5';
  const SENTINEL_CBU = '0170099220000067797370';

  it('CP-4760 — el CUIT, el DNI, el CBU, el alias y el titular del cuerpo y de before/after quedan sellados, no en claro', async () => {
    const keys = testRegistry();
    const { service, tx, create } = make(keys);
    await service.record(tx, {
      action: 'UPDATE',
      entity: 'Person',
      entityId: 'p1',
      before: { cuit: SENTINEL_CUIT, firstName: 'Ana' },
      after: { cuit: '20-11111111-2', dni: '11111111', bankAccounts: [{ cbu: SENTINEL_CBU, alias: 'ana.alias', holder: 'Ana Pérez' }] },
    });
    const { data } = create.mock.calls[0][0];
    const text = JSON.stringify(data.changes);
    for (const secret of [SENTINEL_CUIT, '11111111', SENTINEL_CBU, 'ana.alias', 'Ana Pérez']) expect(text).not.toContain(secret);
    expect(data.changes.before.firstName).toBe('Ana');
    expect(data.changes.before.cuit).toEqual({ $sealed: expect.any(String) });
    expect(data.piiKeyVersion).toBe(keys.activeVersion());
    // Se abre con la inmobiliaria y el id del registro, y solo con ellos.
    const opened = openAudit(keys, 't1', data.id, data.changes) as any;
    expect(opened.before.cuit).toBe(SENTINEL_CUIT);
    expect(opened.after.bankAccounts[0]).toEqual({ cbu: SENTINEL_CBU, alias: 'ana.alias', holder: 'Ana Pérez' });
    expect(isUnreadable((openAudit(keys, 't1', 'otro-registro', data.changes) as any).before.cuit)).toBe(true);
  });

  it('CP-4761 — un registro sin datos personales guarda piiKeyVersion 0 y no necesita la clave', async () => {
    const { service, tx, create } = make(new PiiKeyRegistry());
    await service.record(tx, { action: 'UPDATE', entity: 'Penalty', after: { amount: 2 } });
    expect(create.mock.calls[0][0].data.piiKeyVersion).toBe(0);
    expect(create.mock.calls[0][0].data.changes).toEqual({ after: { amount: 2 } });
    await service.record(tx, { action: 'DELETE', entity: 'X' });
    expect(create.mock.calls[1][0].data.piiKeyVersion).toBe(0);
    expect(create.mock.calls[1][0].data.changes).toBeUndefined();
  });

  it('CP-4762 — con datos personales y sin clave falla cerrado (503) y no escribe una fila con el valor en claro', async () => {
    const { service, tx, create } = make(new PiiKeyRegistry());
    await expect(service.record(tx, { action: 'CREATE', entity: 'Person', after: { cuit: SENTINEL_CUIT } })).rejects.toBeInstanceOf(DataKeyUnavailableError);
    expect(create).not.toHaveBeenCalled();
  });

  it('CP-4763 — las entidades donde la clave no es un dato personal (inmobiliaria, llaves) no se sellan y las contraseñas siguen tapadas', async () => {
    const keys = testRegistry();
    const sealed = await sealChanges(keys, 't1', 'a-1', 'Tenant', { cuit: '30-12345678-9', password: 'x', holder: 'y' });
    expect(sealed.changes).toEqual({ cuit: '30-12345678-9', password: '[REDACTED]', holder: { $sealed: expect.any(String) } });
    const keySet = await sealChanges(keys, 't1', 'a-2', 'KeySet', { holder: 'Juan' });
    expect(keySet).toEqual({ changes: { holder: 'Juan' }, piiKeyVersion: 0 });
  });
});
