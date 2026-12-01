import { UserRole } from '../enums';
import {
  DEFAULT_READ_POLICY,
  READ_RESOURCES,
  ReadPolicySchema,
  canReadResource,
  resolveReadPolicy,
} from './read-policy.schema';

describe('política de lectura', () => {
  it('sin configurar, todos los roles leen todos los recursos salvo el DNI y el CUIT, los archivos de documentos de personas y las cuentas bancarias', () => {
    const policy = resolveReadPolicy(null);
    for (const resource of READ_RESOURCES.filter((r) => r !== 'persons.files' && r !== 'persons.document' && r !== 'persons.bankAccounts')) {
      for (const role of Object.values(UserRole)) {
        expect(canReadResource(policy, resource, role)).toBe(true);
      }
    }
    expect(resolveReadPolicy(undefined)).toBe(DEFAULT_READ_POLICY);
  });

  it('CP-3350 — los archivos de documentos de personas los leen por defecto solo el Admin y el Gerente', () => {
    expect(READ_RESOURCES).toContain('persons.files');
    expect(DEFAULT_READ_POLICY['persons.files']).toEqual([UserRole.Admin, UserRole.Gerente]);
    const policy = resolveReadPolicy(null);
    for (const role of Object.values(UserRole)) {
      expect([role, canReadResource(policy, 'persons.files', role)]).toEqual([
        role,
        role === UserRole.Admin || role === UserRole.Gerente,
      ]);
    }
    // Las cuentas bancarias las leen Admin, Gerente y Liquidaciones (D2); el resto conserva su valor de siempre.
    expect(DEFAULT_READ_POLICY['persons.bankAccounts']).toEqual([UserRole.Admin, UserRole.Gerente, UserRole.Liquidaciones]);
    expect(DEFAULT_READ_POLICY.invoices).toEqual(Object.values(UserRole));
  });

  it('CP-4300 — el DNI y el CUIT los leen por defecto solo el Admin y el Gerente', () => {
    expect(DEFAULT_READ_POLICY['persons.document']).toEqual([UserRole.Admin, UserRole.Gerente]);
    const policy = resolveReadPolicy(null);
    for (const role of Object.values(UserRole)) {
      expect([role, canReadResource(policy, 'persons.document', role)]).toEqual([
        role,
        role === UserRole.Admin || role === UserRole.Gerente,
      ]);
    }
  });

  it('CP-4301 — una política guardada que ya listaba a Ventas se respeta, y la que no traía persons.document recibe el nuevo valor', () => {
    const open = { ...DEFAULT_READ_POLICY, 'persons.document': Object.values(UserRole) };
    expect(canReadResource(resolveReadPolicy(open), 'persons.document', UserRole.Ventas)).toBe(true);
    const { 'persons.document': _falta, ...sinDocumento } = open;
    expect(canReadResource(resolveReadPolicy(sinDocumento), 'persons.document', UserRole.Ventas)).toBe(false);
    expect(canReadResource(resolveReadPolicy(sinDocumento), 'persons.document', UserRole.Gerente)).toBe(true);
  });

  it('CP-3351 — una política guardada antes de que existiera persons.files sigue rigiendo y ese recurso queda en Admin y Gerente', () => {
    const { 'persons.files': _nuevo, ...saved } = {
      ...DEFAULT_READ_POLICY,
      'persons.document': [UserRole.Admin, UserRole.Gerente],
      audit: [UserRole.Admin, UserRole.Lectura],
    };
    // Lo guardado no conoce el recurso nuevo: así quedó en la base de una inmobiliaria con política propia.
    expect(Object.keys(saved)).not.toContain('persons.files');
    const policy = resolveReadPolicy(JSON.parse(JSON.stringify(saved)));
    expect(policy['persons.files']).toEqual([UserRole.Admin, UserRole.Gerente]);
    expect(policy.audit).toEqual([UserRole.Admin, UserRole.Lectura]);
    expect(canReadResource(policy, 'persons.document', UserRole.Ventas)).toBe(false);
    expect(canReadResource(policy, 'persons.files', UserRole.Ventas)).toBe(false);
    // Lo que resuelve se puede volver a guardar tal cual: el esquema estricto lo acepta.
    expect(ReadPolicySchema.safeParse(policy).success).toBe(true);
  });

  it('CP-3351 — una política que abre los archivos a Ventas lo respeta, y sin el Admin no se puede guardar', () => {
    const open = { ...DEFAULT_READ_POLICY, 'persons.files': [UserRole.Admin, UserRole.Gerente, UserRole.Ventas] };
    expect(canReadResource(resolveReadPolicy(open), 'persons.files', UserRole.Ventas)).toBe(true);
    expect(ReadPolicySchema.safeParse(open).success).toBe(true);
    expect(ReadPolicySchema.safeParse({ ...DEFAULT_READ_POLICY, 'persons.files': [UserRole.Gerente] }).success).toBe(false);
  });

  it('una política guardada restringe solo lo configurado', () => {
    const stored = {
      ...DEFAULT_READ_POLICY,
      'persons.bankAccounts': [UserRole.Admin, UserRole.Liquidaciones],
    };
    const policy = resolveReadPolicy(stored);
    expect(canReadResource(policy, 'persons.bankAccounts', UserRole.Ventas)).toBe(false);
    expect(canReadResource(policy, 'persons.bankAccounts', UserRole.Liquidaciones)).toBe(true);
    expect(canReadResource(policy, 'persons.document', UserRole.Ventas)).toBe(false);
  });

  it('exige que Admin siempre pueda leer', () => {
    const res = ReadPolicySchema.safeParse({
      ...DEFAULT_READ_POLICY,
      audit: [UserRole.Gerente],
    });
    expect(res.success).toBe(false);
  });

  it('rechaza recursos desconocidos y roles inválidos', () => {
    expect(ReadPolicySchema.safeParse({ ...DEFAULT_READ_POLICY, otro: [] }).success).toBe(false);
    expect(
      ReadPolicySchema.safeParse({ ...DEFAULT_READ_POLICY, audit: ['Admin', 'Dios'] }).success,
    ).toBe(false);
  });

  it('un valor guardado inválido lanza, no cae al valor por defecto', () => {
    expect(() => resolveReadPolicy({ audit: 'x' })).toThrow();
  });

  it('CP-3281 — una política guardada a la que le falta un recurso se completa con el valor por defecto; una clave que ya no existe se ignora', () => {
    const { invoices: _missing, ...withoutInvoices } = {
      ...DEFAULT_READ_POLICY,
      'persons.document': [UserRole.Admin, UserRole.Gerente],
    };
    const policy = resolveReadPolicy({ ...withoutInvoices, recursoViejo: [UserRole.Admin] });
    expect(policy.invoices).toEqual(DEFAULT_READ_POLICY.invoices);
    expect(canReadResource(policy, 'persons.document', UserRole.Ventas)).toBe(false);
    expect(canReadResource(policy, 'invoices', UserRole.Ventas)).toBe(true);
    expect(Object.keys(policy)).toEqual([...READ_RESOURCES]);
  });

  it('CP-3281 — un rol que ya no existe se ignora y el Admin siempre lee; solo una forma imposible lanza', () => {
    const policy = resolveReadPolicy({ ...DEFAULT_READ_POLICY, audit: ['Gerente', 'RolViejo'] });
    expect(policy.audit).toEqual([UserRole.Admin, UserRole.Gerente]);
    expect(() => resolveReadPolicy({ audit: 'x' })).toThrow();
    expect(() => resolveReadPolicy({ audit: [1, 2] })).toThrow();
    expect(() => resolveReadPolicy(['Admin'])).toThrow();
    expect(() => resolveReadPolicy('todos')).toThrow();
    // Al guardar sigue siendo estricta: un recurso faltante no valida.
    expect(ReadPolicySchema.safeParse(withoutAudit()).success).toBe(false);
  });

  it('CP-3521 — con varios roles vale la unión: lee si alguno de sus roles está en la política', () => {
    const policy = resolveReadPolicy({
      ...DEFAULT_READ_POLICY,
      renditions: [UserRole.Admin, UserRole.Liquidaciones],
    });
    expect(canReadResource(policy, 'renditions', [UserRole.Ventas, UserRole.Liquidaciones])).toBe(true);
    expect(canReadResource(policy, 'renditions', [UserRole.Ventas])).toBe(false);
    expect(canReadResource(policy, 'renditions', [UserRole.Lectura, UserRole.Ventas])).toBe(false);
    expect(canReadResource(policy, 'renditions', [])).toBe(false);
    // Un rol suelto sigue valiendo como lista de uno.
    expect(canReadResource(policy, 'renditions', UserRole.Liquidaciones)).toBe(true);
  });

  it('sin rol no se puede leer', () => {
    expect(canReadResource(DEFAULT_READ_POLICY, 'audit', null)).toBe(false);
  });
});

function withoutAudit() {
  const { audit: _audit, ...rest } = DEFAULT_READ_POLICY;
  return rest;
}
