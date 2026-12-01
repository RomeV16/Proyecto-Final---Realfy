import { DEFAULT_READ_POLICY, UserRole, type ReadPolicy } from '@realfy/shared';
import { byCode } from '../compare';
import { FILE_PURPOSES, type FilePurpose } from '../file-crypto/envelope';
import { checkPortal, checkStaff, type PortalAudience, type PortalFacts } from './file-access.policy';
import { MAX_UPLOAD_BYTES, PURPOSE_RULES, maxBytesFor } from './file-purposes';

const A = UserRole.Admin;
const G = UserRole.Gerente;
const ROLES = Object.values(UserRole);

/** Resultado esperado por propósito y rol con la política por defecto (plan, §4.1). */
const DEFAULT_MATRIX: Record<FilePurpose, UserRole[]> = {
  PersonDocument: [A, G],
  ContractDocument: [A, G],
  TicketPhoto: ROLES,
  PropertyPhoto: ROLES,
  // Los mismos roles que generan y bajan el libro (invoices.controller): el de solo lectura no lo abre.
  LibroIva: [A, G, UserRole.Liquidaciones],
  BillPdf: [A, G, UserRole.Liquidaciones, UserRole.Lectura],
};

const decide = (role: string | null, purpose: FilePurpose, policy: ReadPolicy | null = DEFAULT_READ_POLICY) =>
  checkStaff({ roles: role ? [role] : [], policy }, { purpose });

describe('CP-3355 — FileAccessPolicy del personal: la tabla del §4.1 completa', () => {
  it('cada propósito tiene su regla y su clase la fija el código: A para documentos, B para el resto', () => {
    expect(Object.keys(PURPOSE_RULES).sort(byCode)).toEqual([...FILE_PURPOSES].sort(byCode));
    expect(PURPOSE_RULES.PersonDocument).toMatchObject({ dataClass: 'Sensible', ownerType: 'Person', thumbnail: false });
    expect(PURPOSE_RULES.ContractDocument).toMatchObject({ dataClass: 'Sensible', ownerType: 'Contract', thumbnail: false });
    expect(PURPOSE_RULES.TicketPhoto).toMatchObject({ dataClass: 'Interno', ownerType: 'Ticket', thumbnail: true });
    expect(PURPOSE_RULES.PropertyPhoto).toMatchObject({ dataClass: 'Interno', ownerType: 'Property', thumbnail: true });
    expect(PURPOSE_RULES.LibroIva).toMatchObject({ dataClass: 'Interno', ownerType: 'Tenant', thumbnail: false });
    expect(PURPOSE_RULES.BillPdf).toMatchObject({ dataClass: 'Interno', ownerType: 'BillDocument', kinds: ['pdf'] });
    // Ningún documento de clase A tiene miniatura.
    for (const rule of Object.values(PURPOSE_RULES)) if (rule.dataClass === 'Sensible') expect(rule.thumbnail).toBe(false);
  });

  it('CP-3411 — el tope de un PDF es por propósito (N3): 10 MB un documento de persona, 15 MB un contrato escaneado, 5 MB una boleta', () => {
    const MB = 1024 * 1024;
    expect(maxBytesFor(PURPOSE_RULES.PersonDocument, 'pdf')).toBe(10 * MB);
    expect(maxBytesFor(PURPOSE_RULES.ContractDocument, 'pdf')).toBe(15 * MB);
    expect(maxBytesFor(PURPOSE_RULES.BillPdf, 'pdf')).toBe(5 * MB);
    expect(maxBytesFor(PURPOSE_RULES.PersonDocument, 'jpeg')).toBe(10 * MB);
    // El tope previo, antes de mirar el contenido, es el mayor de todos.
    expect(MAX_UPLOAD_BYTES).toBe(15 * MB);
    // Un propósito sin PDF no tiene tope de PDF, y todos deciden explícitamente si admiten enlaces web.
    for (const rule of Object.values(PURPOSE_RULES)) {
      if (!rule.kinds.includes('pdf')) expect(rule.maxPdfBytes).toBe(0);
      expect(typeof rule.pdf.allowWebLinks).toBe('boolean');
    }
  });

  it('con la política por defecto, cada rol abre exactamente lo de la tabla', () => {
    const actual = Object.fromEntries(
      FILE_PURPOSES.map((purpose) => [purpose, ROLES.filter((role) => decide(role, purpose).allowed)]),
    );
    expect(actual).toEqual(DEFAULT_MATRIX);
  });

  it('el motivo del rechazo distingue el rol de la ruta (ROLE) de la política de la inmobiliaria (POLICY)', () => {
    expect(decide(UserRole.Ventas, 'PersonDocument')).toEqual({ allowed: false, reason: 'POLICY' });
    expect(decide(UserRole.Marketing, 'ContractDocument')).toEqual({ allowed: false, reason: 'POLICY' });
    expect(decide(UserRole.Ventas, 'BillPdf')).toEqual({ allowed: false, reason: 'ROLE' });
    expect(decide(UserRole.Soporte, 'LibroIva')).toEqual({ allowed: false, reason: 'ROLE' });
    expect(decide(null, 'PropertyPhoto')).toEqual({ allowed: false, reason: 'ROLE' });
    expect(decide('Inquilino', 'TicketPhoto')).toEqual({ allowed: false, reason: 'ROLE' });
  });

  it('la política decide los documentos: sumar Ventas lo deja abrir; sacar al Gerente lo deja afuera', () => {
    const withSales = { ...DEFAULT_READ_POLICY, 'persons.files': [A, G, UserRole.Ventas] };
    expect(decide(UserRole.Ventas, 'PersonDocument', withSales).allowed).toBe(true);
    const adminOnly = { ...DEFAULT_READ_POLICY, 'persons.files': [A] };
    expect(decide(G, 'PersonDocument', adminOnly)).toEqual({ allowed: false, reason: 'POLICY' });
    expect(decide(G, 'ContractDocument', adminOnly)).toEqual({ allowed: false, reason: 'POLICY' });
    // persons.document (los números de DNI y CUIT) no gobierna los archivos.
    const noDocNumbers = { ...DEFAULT_READ_POLICY, 'persons.document': [A] };
    expect(decide(G, 'PersonDocument', noDocNumbers).allowed).toBe(true);
  });

  it('CP-3973 — el Libro IVA lo abren Admin, Gerente y Liquidaciones; Lectura, Ventas, Soporte y Marketing, no (ROLE), y la boleta además Lectura', () => {
    for (const role of [UserRole.Lectura, UserRole.Ventas, UserRole.Soporte, UserRole.Marketing]) {
      expect(decide(role, 'LibroIva')).toEqual({ allowed: false, reason: 'ROLE' });
    }
    expect(decide(UserRole.Lectura, 'BillPdf').allowed).toBe(true);
    expect(PURPOSE_RULES.LibroIva.kinds).toEqual(['xlsx']);
    expect(PURPOSE_RULES.BillPdf.pdf.allowMailto).toBe(true);
    // El resto de los propósitos no admiten mailto.
    for (const purpose of FILE_PURPOSES.filter((p) => p !== 'BillPdf')) expect(PURPOSE_RULES[purpose].pdf.allowMailto).not.toBe(true);
  });

  it('el Libro IVA exige además el recurso invoices; la boleta no', () => {
    const noInvoices = { ...DEFAULT_READ_POLICY, invoices: [A] };
    expect(decide(UserRole.Liquidaciones, 'LibroIva', noInvoices)).toEqual({ allowed: false, reason: 'POLICY' });
    expect(decide(UserRole.Liquidaciones, 'BillPdf', noInvoices).allowed).toBe(true);
  });

  it('sin política cargada (null) falla cerrado salvo para el Admin, que lee todo por esquema', () => {
    expect(decide(G, 'PersonDocument', null)).toEqual({ allowed: false, reason: 'POLICY' });
    expect(decide(A, 'PersonDocument', null).allowed).toBe(true);
    expect(decide(UserRole.Lectura, 'TicketPhoto', null).allowed).toBe(true);
  });
});

describe('CP-3356 — FileAccessPolicy del portal: matriz de actor, tipo de dueño y compartido', () => {
  const file = (purpose: FilePurpose, ownerId: string, sharedWith: PortalAudience[] = []) => ({
    purpose,
    ownerType: PURPOSE_RULES[purpose].ownerType,
    ownerId,
    sharedWith,
  });
  const tenantA = { personId: 'inquilino-a', audience: 'Inquilino' as const };
  const tenantB = { personId: 'inquilino-b', audience: 'Inquilino' as const };
  const owner = { personId: 'locador', audience: 'Propietario' as const };
  const contract: PortalFacts = { contract: { tenants: ['inquilino-a', 'inquilino-b'], lessors: ['locador'] } };

  it('documento de persona: solo su titular y solo si está compartido con su audiencia', () => {
    expect(checkPortal(tenantA, file('PersonDocument', 'inquilino-a', ['Inquilino']), {})).toEqual({ allowed: true });
    expect(checkPortal(tenantA, file('PersonDocument', 'inquilino-a'), {})).toEqual({ allowed: false, reason: 'NOT_SHARED' });
    expect(checkPortal(tenantB, file('PersonDocument', 'inquilino-a', ['Inquilino']), {})).toEqual({
      allowed: false,
      reason: 'NOT_OWNER',
    });
    // Compartido con el inquilino no es compartido con el propietario, aunque sea la misma persona.
    expect(checkPortal({ personId: 'inquilino-a', audience: 'Propietario' }, file('PersonDocument', 'inquilino-a', ['Inquilino']), {})).toEqual({
      allowed: false,
      reason: 'NOT_SHARED',
    });
  });

  it('documento del contrato: las partes de su lado, compartido con esa audiencia; un co-inquilino lo ve si es del contrato', () => {
    const shared = file('ContractDocument', 'contrato', ['Inquilino']);
    expect(checkPortal(tenantA, shared, contract).allowed).toBe(true);
    expect(checkPortal(tenantB, shared, contract).allowed).toBe(true);
    expect(checkPortal(owner, shared, contract)).toEqual({ allowed: false, reason: 'NOT_SHARED' });
    expect(checkPortal(owner, file('ContractDocument', 'contrato', ['Propietario']), contract).allowed).toBe(true);
    expect(checkPortal({ personId: 'otro', audience: 'Inquilino' }, shared, contract)).toEqual({
      allowed: false,
      reason: 'NOT_OWNER',
    });
    expect(checkPortal(tenantA, shared, {})).toEqual({ allowed: false, reason: 'NOT_OWNER' });
  });

  it('foto de reclamo: si el reclamo le es visible y el comentario no es nota interna', () => {
    const photo = file('TicketPhoto', 'ticket');
    expect(checkPortal(tenantA, photo, { ticket: { visible: true, internalNote: false } }).allowed).toBe(true);
    expect(checkPortal(tenantA, photo, { ticket: { visible: true, internalNote: true } })).toEqual({
      allowed: false,
      reason: 'NOT_OWNER',
    });
    expect(checkPortal(tenantA, photo, { ticket: { visible: false, internalNote: false } })).toEqual({
      allowed: false,
      reason: 'NOT_OWNER',
    });
    expect(checkPortal(owner, photo, { ticket: { visible: true, internalNote: false } })).toEqual({
      allowed: false,
      reason: 'NOT_OWNER',
    });
  });

  it('fotos de propiedades, Libro IVA y boletas no se abren nunca desde el portal', () => {
    for (const purpose of ['PropertyPhoto', 'LibroIva', 'BillPdf'] as const) {
      expect(checkPortal(tenantA, file(purpose, 'x', ['Inquilino', 'Propietario']), contract)).toEqual({
        allowed: false,
        reason: 'NOT_OWNER',
      });
    }
  });
});

describe('CP-3533 — FileAccessPolicy con varios roles: vale la unión, como en el resto de la API (ADR-0025)', () => {
  const both = (roles: string[], purpose: FilePurpose, policy: ReadPolicy | null = DEFAULT_READ_POLICY) =>
    checkStaff({ roles, policy }, { purpose });

  it('CP-3533 — alcanza con que uno de los roles pase la regla del propósito y uno esté en la política', () => {
    // La boleta es de facturación (sin Ventas): Ventas con Liquidaciones la abre.
    expect(both([UserRole.Ventas, UserRole.Liquidaciones], 'BillPdf').allowed).toBe(true);
    expect(both([UserRole.Ventas, UserRole.Marketing], 'BillPdf')).toEqual({ allowed: false, reason: 'ROLE' });
    // Los documentos de personas los decide la política: con Gerente entre los roles alcanza.
    expect(both([UserRole.Lectura, G], 'PersonDocument').allowed).toBe(true);
    expect(both([UserRole.Lectura, UserRole.Ventas], 'PersonDocument')).toEqual({ allowed: false, reason: 'POLICY' });
    const withBilling = { ...DEFAULT_READ_POLICY, 'persons.files': [A, UserRole.Liquidaciones] };
    expect(both([UserRole.Ventas, UserRole.Liquidaciones], 'PersonDocument', withBilling).allowed).toBe(true);
  });

  it('CP-3533 — con Admin entre otros roles abre todo sin mirar la política, aunque no cargue', () => {
    for (const purpose of FILE_PURPOSES) expect(both([UserRole.Lectura, A], purpose, null).allowed).toBe(true);
  });

  it('CP-3533 — sin roles o con valores que no son del equipo, ROLE', () => {
    expect(both([], 'PropertyPhoto')).toEqual({ allowed: false, reason: 'ROLE' });
    expect(both(['Inquilino'], 'TicketPhoto')).toEqual({ allowed: false, reason: 'ROLE' });
  });
});
