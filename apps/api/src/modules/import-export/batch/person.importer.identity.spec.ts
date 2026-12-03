import { ImportPersonSchema } from '@realfy/shared';
import { piiKeyRegistry } from '../../../common/pii/pii-key-registry';
import { testKeyring, testPii } from '../../../common/pii/pii.testing';
import { personImporter } from './person.importer';
import { ImportContext } from './import-types';

/**
 * CP-4713 a CP-4721: una fila de persona pasa por el mismo control de identidad que el alta (CUIT y DNI de otra
 * persona bloquean, correo y teléfono avisan) y por la misma escritura única.
 */
beforeAll(() => piiKeyRegistry.load(testKeyring()));
afterAll(() => piiKeyRegistry.clear());

const audit = { record: jest.fn().mockResolvedValue(undefined) };
const ctxOf = (extra: Record<string, unknown> = {}) => ({ tenantId: 't1', defaults: {}, batchId: 'b1', audit, pii: testPii(), ...extra }) as unknown as ImportContext;
const row = (extra: Record<string, unknown> = {}) => ImportPersonSchema.parse({ externalRef: 'P-1', firstName: 'Ana', lastName: 'Paz', ...extra });
const sqlText = (q: any): string => (Array.isArray(q) ? q.join('?') : String(q?.strings?.join('?') ?? q?.sql ?? ''));

type Owners = { cuit?: Array<{ id: string; deletedAt: Date | null }>; dni?: any[]; contact?: any[] };

function fakeDb(owners: Owners = {}, byId: any = null, existing: any = null) {
  return {
    $queryRaw: jest.fn(async (q: unknown) => {
      const text = sqlText(q);
      if (text.includes('piiIndexKeyVersion')) return [{ v: 1 }];
      if (text.includes('FOR NO KEY UPDATE')) return [];
      if (text.includes('FROM persons p') && text.includes('"dniBidx" IN')) return owners.dni ?? [];
      if (text.includes('FROM persons p')) return owners.contact ?? [];
      return owners.cuit ?? [];
    }),
    person: {
      findFirst: jest.fn(async (args: any) => {
        if (args.where?.deletedAt?.not === null) return null;
        if (args.select) return { tenantId: 't1' };
        if (args.where?.externalRef) return existing;
        if (args.where?.id) return byId;
        return { tenantId: 't1' };
      }),
      create: jest.fn(async ({ data }: any) => ({ ...data })),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    personRoleAssignment: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
    personBankAccount: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  };
}

const dniOwner = (extra: Record<string, unknown> = {}) => ({ id: 'otra', firstName: 'Bea', lastName: 'Sosa', deleted: false, cuitBidx: null, roles: [], ...extra });
const errorOf = async (db: any, ctx: ImportContext, r: any) => (await personImporter.upsert(db, ctx, r).catch((e) => e)).details[0];

describe('personImporter: identidad de la fila', () => {
  it('CP-4713 — el CUIT de una persona viva sin referencia conocida es IDENTITY_MATCH con su id y no crea nada', async () => {
    const db = fakeDb({ cuit: [{ id: 'otra', deletedAt: null }] });
    expect(await errorOf(db, ctxOf(), row({ cuit: '20-12345678-6' }))).toMatchObject({ code: 'IDENTITY_MATCH', field: 'cuit', params: { kind: 'cuit', personId: 'otra' } });
    expect(db.person.create).not.toHaveBeenCalled();
  });

  it('CP-4714 — el DNI de otra persona viva (también el que trae su CUIL) es IDENTITY_MATCH; el de una eliminada, DUPLICATE_KEY para restaurarla', async () => {
    const live = fakeDb({ dni: [dniOwner()] });
    expect(await errorOf(live, ctxOf(), row({ dni: '30.111.222' }))).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni', params: { kind: 'dni', personId: 'otra' } });
    const deleted = fakeDb({ dni: [dniOwner({ deleted: true })] });
    expect(await errorOf(deleted, ctxOf(), row({ dni: '30111222' }))).toMatchObject({ code: 'DUPLICATE_KEY', field: 'dni', params: { kind: 'dniDeleted', personId: 'otra' } });
    expect(live.person.create).not.toHaveBeenCalled();
  });

  it('CP-4715 — a quien no lee documentos el choque no le dice de quién es: IDENTITY_MATCH oculto, también si la otra está eliminada', async () => {
    for (const owner of [dniOwner(), dniOwner({ deleted: true })]) {
      const err = await errorOf(fakeDb({ dni: [owner] }), ctxOf({ canReadDocuments: false }), row({ dni: '30111222' }));
      expect(err).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni', params: { kind: 'hiddenDni' } });
      expect(JSON.stringify(err)).not.toContain('otra');
    }
  });

  it('CP-4716 — con linkByIdentity adopta a la persona viva sin referencia externa: le pone la referencia y la actualiza', async () => {
    const found = { id: 'otra', firstName: 'Ana', lastName: 'Paz', personType: 'Fisica', dni: '30111222', externalRef: null, roles: [], bankAccounts: [] };
    const db = fakeDb({ dni: [dniOwner()] }, found);
    const out = await personImporter.upsert(db, ctxOf({ linkByIdentity: true }), row({ dni: '30111222', email: 'ana@ejemplo.test' }));
    expect(out).toMatchObject({ action: 'Actualizado', entityId: 'otra' });
    expect(db.person.create).not.toHaveBeenCalled();
    expect(db.person.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'otra', externalRef: null }), data: { externalRef: 'P-1' } }));
    expect(db.person.update.mock.calls[0][0].data).toMatchObject({ email: 'ana@ejemplo.test' });
  });

  it('CP-4717 — linkByIdentity no adopta a una persona que ya tiene otra referencia, ni a quien no lee documentos', async () => {
    const taken = { id: 'otra', externalRef: 'OTRA-REF', roles: [], bankAccounts: [] };
    expect(await errorOf(fakeDb({ dni: [dniOwner()] }, taken), ctxOf({ linkByIdentity: true }), row({ dni: '30111222' }))).toMatchObject({ code: 'IDENTITY_MATCH' });
    const free = { id: 'otra', externalRef: null, roles: [], bankAccounts: [] };
    const blind = fakeDb({ dni: [dniOwner()] }, free);
    expect(await errorOf(blind, ctxOf({ linkByIdentity: true, canReadDocuments: false }), row({ dni: '30111222' }))).toMatchObject({ params: { kind: 'hiddenDni' } });
    expect(blind.person.update).not.toHaveBeenCalled();

    // Otro lote reclamó a la persona entre la lectura y la escritura: la referencia solo se pone si sigue libre.
    const raced = fakeDb({ dni: [dniOwner()] }, free);
    raced.person.updateMany.mockResolvedValue({ count: 0 });
    expect(await errorOf(raced, ctxOf({ linkByIdentity: true }), row({ dni: '30111222' }))).toMatchObject({ code: 'IDENTITY_MATCH' });
    expect(raced.person.update).not.toHaveBeenCalled();
  });

  it('CP-4718 — el correo o el teléfono de otra persona no cortan la fila: se crea y queda un aviso', async () => {
    const db = fakeDb({ contact: [{ id: 'otra', firstName: 'Bea', lastName: 'Sosa', deleted: false, email: 'ana@ejemplo.test', phone: null, phone2: null, roles: [] }] });
    const out = await personImporter.upsert(db, ctxOf(), row({ email: 'ana@ejemplo.test' }));
    expect(out.action).toBe('Creado');
    expect(out.notices).toEqual([expect.objectContaining({ code: 'POSSIBLE_DUPLICATE', field: 'email', personIds: ['otra'] })]);
    expect(db.person.create).toHaveBeenCalledTimes(1);
  });

  it('CP-4719 — la persona nueva se crea con su identidad (CUIT y DNI) y sus roles por la escritura única', async () => {
    const db = fakeDb();
    const out = await personImporter.upsert(db, ctxOf(), row({ cuit: '20-12345678-6', dni: '12345678', roles: ['Propietario'] }));
    expect(out.action).toBe('Creado');
    const data = db.person.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ tenantId: 't1', externalRef: 'P-1' });
    expect(data).not.toHaveProperty('cuit');
    expect(data).not.toHaveProperty('dni');
    expect(data.dniEnc).toBeDefined();
    expect(data.cuitEnc).toBeDefined();
    expect(db.personRoleAssignment.upsert).toHaveBeenCalledTimes(1);
  });

  it('CP-4720 — quien no lee documentos no cambia el DNI de una ficha que ya lo tiene (DOCUMENT_READ_REQUIRED), aunque el valor sea el mismo', async () => {
    const existing = { id: 'p1', firstName: 'Ana', lastName: 'Paz', personType: 'Fisica', dni: '30111222', cuit: null, roles: [], bankAccounts: [] };
    for (const dni of ['30111222', '30111223']) {
      const db = fakeDb({}, null, existing);
      expect(await errorOf(db, ctxOf({ canReadDocuments: false }), row({ dni }))).toMatchObject({ code: 'DOCUMENT_READ_REQUIRED', field: 'dni' });
      expect(db.person.update).not.toHaveBeenCalled();
    }
    // Sin tocar el DNI, la fila sigue valiendo.
    const db = fakeDb({}, null, existing);
    expect((await personImporter.upsert(db, ctxOf({ canReadDocuments: false }), row({ email: 'nuevo@ejemplo.test' }))).action).toBe('Actualizado');
  });

  it('CP-4721 — cambiar el DNI de una persona existente al de otra viva da IDENTITY_MATCH; dejar el mismo no controla nada', async () => {
    const existing = { id: 'p1', firstName: 'Ana', lastName: 'Paz', personType: 'Fisica', dni: '30111222', cuit: null, roles: [], bankAccounts: [] };
    const clash = fakeDb({ dni: [dniOwner()] }, null, existing);
    expect(await errorOf(clash, ctxOf(), row({ dni: '30111999' }))).toMatchObject({ code: 'IDENTITY_MATCH', field: 'dni' });
    const same = fakeDb({ dni: [dniOwner()] }, null, existing);
    expect((await personImporter.upsert(same, ctxOf(), row({ dni: '30111222' }))).action).toBe('SinCambios');
  });
});
