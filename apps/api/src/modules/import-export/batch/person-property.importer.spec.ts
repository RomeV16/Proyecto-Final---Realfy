import { piiKeyRegistry } from '../../../common/pii/pii-key-registry';
import { testKeyring, testPii } from '../../../common/pii/pii.testing';
import { ImportPersonSchema, ImportPropertySchema } from '@realfy/shared';
import { accountKey, personFields, personImporter } from './person.importer';
import { propertyFields, propertyImporter, propertyTitle } from './property.importer';
import { ImportContext, ImportRowError } from './import-types';

const audit = { record: jest.fn().mockResolvedValue(undefined) };
const ctx = { tenantId: 't1', defaults: {}, batchId: 'b1', audit, pii: testPii() } as unknown as ImportContext;

// Los controles de DNI repetido consultan por índice ciego con el registro del proceso.
beforeAll(() => piiKeyRegistry.load(testKeyring()));
afterAll(() => piiKeyRegistry.clear());
const CBU = '0000000000000000000001';

const parsePerson = (raw: unknown) => ImportPersonSchema.parse(raw);
const parseProperty = (raw: unknown) => ImportPropertySchema.parse(raw);

describe('personFields', () => {
  it('una persona física toma nombre y apellido', () => {
    const f = personFields(parsePerson({ externalRef: 'P', firstName: 'Ana', lastName: 'Paz', dni: '1' }));
    expect(f).toMatchObject({ personType: 'Fisica', firstName: 'Ana', lastName: 'Paz', dni: '1' });
  });

  it('una razón social va en firstName y deja el apellido vacío', () => {
    const f = personFields(parsePerson({ externalRef: 'P', personType: 'Juridica', businessName: 'Ejemplo SA' }));
    expect(f).toMatchObject({ firstName: 'Ejemplo SA', lastName: '' });
  });

  it('lo que la fila no informa queda indefinido, para no pisarlo al actualizar', () => {
    const f = personFields(parsePerson({ externalRef: 'P', firstName: 'Ana' }));
    expect(f.email).toBeUndefined();
    expect(f.lastName).toBeUndefined();
  });
});

describe('ImportPersonSchema', () => {
  it.each([
    [{ externalRef: 'P' }, 'firstName'],
    [{ externalRef: 'P', personType: 'Juridica', firstName: 'x' }, 'businessName'],
    [{ firstName: 'Ana' }, 'externalRef'],
    [{ externalRef: 'P', firstName: 'Ana', bankAccounts: [{ currency: 'ARS' }] }, 'bankAccounts'],
    [{ externalRef: 'P', firstName: 'Ana', desconocido: 1 }, ''],
  ])('rechaza %j', (raw, field) => {
    const r = ImportPersonSchema.safeParse(raw);
    expect(r.success).toBe(false);
    if (!r.success && field) expect(r.error.issues[0].path[0]).toBe(field);
  });
});

describe('accountKey', () => {
  it('usa el CBU y, sin CBU, el alias', () => {
    expect(accountKey({ cbu: CBU, alias: 'a' })).toBe(`cbu:${CBU}`);
    expect(accountKey({ alias: 'mi.alias' })).toBe('alias:mi.alias');
    expect(accountKey({ cbu: null, alias: null })).toBe('alias:');
  });
});

describe('personImporter.upsert (reglas de idempotencia)', () => {
  function fakeDb(existing: any | null, deleted: { id: string } | null = null) {
    return {
      // La lectura bloqueada de la identidad (sin fila devuelve la ficha ya leída).
      $queryRaw: jest.fn().mockResolvedValue([]),
      person: {
        findFirst: jest.fn().mockImplementation(async (args: any) => {
          if (args.where?.deletedAt?.not === null) return deleted;
          if (args.select) return { tenantId: 't1' };
          return existing;
        }),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'new', ...data })),
        update: jest.fn().mockResolvedValue({}),
      },
      personRoleAssignment: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      personBankAccount: {
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ ...data, id: 'acc' })),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({}),
      },
    };
  }
  const stored = (extra: Record<string, unknown> = {}) => ({
    id: 'p1',
    firstName: 'Ana',
    lastName: 'Paz',
    personType: 'Fisica',
    email: 'ana@ejemplo.test',
    roles: [{ role: 'Propietario' }],
    bankAccounts: [{ id: 'a1', currency: 'ARS', cbu: CBU, alias: 'ana', bankName: null, holder: 'Ana Paz', isDefault: true }],
    ...extra,
  });
  const input = (extra: Record<string, unknown> = {}) =>
    parsePerson({ externalRef: 'P', firstName: 'Ana', lastName: 'Paz', email: 'ana@ejemplo.test', roles: ['Propietario'], ...extra });

  it('una persona nueva es Creado con su cuenta predeterminada y sus roles', async () => {
    const db = fakeDb(null);
    const out = await personImporter.upsert(db, ctx, input({ bankAccounts: [{ currency: 'ARS', cbu: CBU }] }));
    // El id se define antes de crear: va en los datos asociados del cifrado.
    expect(out).toEqual({ action: 'Creado', entityId: db.person.create.mock.calls[0][0].data.id });
    expect(db.person.create.mock.calls[0][0].data).toMatchObject({ tenantId: 't1', externalRef: 'P', lastName: 'Paz' });
    const account = db.personBankAccount.create.mock.calls[0][0].data;
    expect(account).toMatchObject({ isDefault: true });
    // El titular no se escribe en claro: sale cifrado con el id de la cuenta.
    expect(account).not.toHaveProperty('holder');
    expect(ctx.pii.open('holder', 't1', account.id, account.holderEnc)).toBe('Ana Paz');
    expect(db.personRoleAssignment.upsert).toHaveBeenCalledTimes(1);
  });

  it('CP-1738 — la referencia de una persona eliminada es EXTERNAL_REF_DELETED y no crea otra', async () => {
    const db = fakeDb(null, { id: 'p-baja' });
    const err = await personImporter.upsert(db, ctx, input()).catch((e) => e);
    expect(err.details[0]).toMatchObject({ code: 'EXTERNAL_REF_DELETED', field: 'externalRef' });
    expect(err.details[0].message).toContain('p-baja');
    expect(db.person.create).not.toHaveBeenCalled();
  });

  it('los mismos datos son SinCambios y no escriben', async () => {
    const db = fakeDb(stored());
    const out = await personImporter.upsert(db, ctx, input({ bankAccounts: [{ currency: 'ARS', cbu: CBU, alias: 'ana' }] }));
    expect(out.action).toBe('SinCambios');
    expect(db.person.update).not.toHaveBeenCalled();
    expect(db.personBankAccount.update).not.toHaveBeenCalled();
    expect(db.personBankAccount.create).not.toHaveBeenCalled();
    expect(db.personRoleAssignment.upsert).not.toHaveBeenCalled();
  });

  it('un campo distinto es Actualizado y sólo escribe ese campo', async () => {
    const db = fakeDb(stored());
    const out = await personImporter.upsert(db, ctx, input({ email: 'otra@ejemplo.test' }));
    expect(out.action).toBe('Actualizado');
    expect(db.person.update.mock.calls[0][0].data).toEqual({ email: 'otra@ejemplo.test' });
  });

  it('CP-4145 — la edición parcial lee la identidad vigente con la fila bloqueada antes de escribir', async () => {
    const db = fakeDb(stored());
    await personImporter.upsert(db, ctx, input({ email: 'otra@ejemplo.test' }));
    // Solo la búsqueda de coincidencias por correo: no hay identidad que leer con la fila bloqueada.
    expect(db.$queryRaw.mock.calls.some(([q]: any[]) => (Array.isArray(q) ? q.join('?') : '').includes('FOR NO KEY UPDATE'))).toBe(false);
    const withDni = fakeDb(stored({ cuit: '20123456786' }));
    const text = (q: any): string => (Array.isArray(q) ? q.join('?') : String(q?.sql ?? q?.strings?.join('?') ?? ''));
    const sealed = await ctx.pii.identityData({ $queryRaw: jest.fn().mockResolvedValue([{ v: 1 }]) }, 't1', 'p1', { cuit: '20123456786', dni: '30111222', personType: 'Fisica' });
    withDni.$queryRaw.mockImplementation(async (q: unknown) => {
      if (text(q).includes('FOR NO KEY UPDATE')) return [{ tenantId: 't1', cuitEnc: sealed.cuitEnc, dniEnc: sealed.dniEnc, personType: 'Fisica' }];
      return text(q).includes('piiIndexKeyVersion') ? [{ v: 1 }] : [];
    });
    await personImporter.upsert(withDni, ctx, input({ dni: '30111223' }));
    expect(withDni.$queryRaw.mock.calls.some(([q]) => text(q).includes('FOR NO KEY UPDATE'))).toBe(true);
    const written = withDni.person.update.mock.calls[0][0].data;
    expect(written).not.toHaveProperty('dni');
    expect(written).not.toHaveProperty('cuit');
    // La ficha vigente se leyó descifrada: el CUIT que no cambió vuelve a sellarse junto con el DNI nuevo.
    expect(ctx.pii.open('dni', 't1', 'p1', written.dniEnc)).toBe('30111223');
    expect(ctx.pii.open('cuit', 't1', 'p1', written.cuitEnc)).toBe('20123456786');
  });

  it('un campo ausente en la fila no se borra', async () => {
    const db = fakeDb(stored());
    const out = await personImporter.upsert(db, ctx, parsePerson({ externalRef: 'P', firstName: 'Ana' }));
    expect(out.action).toBe('SinCambios');
  });

  it('un rol que falta es Actualizado; los roles de más no se quitan', async () => {
    const db = fakeDb(stored());
    const out = await personImporter.upsert(db, ctx, input({ roles: ['Propietario', 'Inquilino'] }));
    expect(out.action).toBe('Actualizado');
    expect(db.personRoleAssignment.upsert).toHaveBeenCalledTimes(1);

    const db2 = fakeDb(stored({ roles: [{ role: 'Propietario' }, { role: 'Garante' }] }));
    expect((await personImporter.upsert(db2, ctx, input())).action).toBe('SinCambios');
  });

  it('CP-4764 — una cuenta nueva se agrega y la existente cambiada se corrige (solo con el cifrado del alias, nunca en claro), sin borrar otras', async () => {
    const db = fakeDb(stored());
    const out = await personImporter.upsert(
      db,
      ctx,
      input({
        bankAccounts: [
          { currency: 'ARS', cbu: CBU, alias: 'ana.nuevo' },
          { currency: 'USD', alias: 'ana.usd' },
        ],
      }),
    );
    expect(out.action).toBe('Actualizado');
    const update = db.personBankAccount.update.mock.calls[0][0].data;
    // Solo cambia el alias: se escribe con su cifrado (y no en claro) y nada más.
    expect(Object.keys(update).sort()).toEqual(['aliasEnc']);
    expect(ctx.pii.open('alias', 't1', 'a1', update.aliasEnc)).toBe('ana.nuevo');
    expect(db.personBankAccount.create.mock.calls[0][0].data).toMatchObject({ currency: 'USD', isDefault: true });
  });

  it('marcar una cuenta como predeterminada desmarca las otras de la moneda', async () => {
    const db = fakeDb(stored());
    await personImporter.upsert(db, ctx, input({ bankAccounts: [{ currency: 'ARS', alias: 'segunda', isDefault: true }] }));
    expect(db.personBankAccount.updateMany).toHaveBeenCalledWith({
      where: { personId: 'p1', currency: 'ARS', isDefault: true, id: { not: 'acc' } },
      data: { isDefault: false },
    });
  });
});

describe('propertyTitle y propertyFields', () => {
  it('arma el título con la dirección y la unidad', () => {
    expect(propertyTitle(parseProperty({ externalRef: 'U', type: 'Departamento', street: 'Calle', number: '1', floor: '2', unit: 'B' }))).toBe(
      'Calle 1, Piso 2 Depto B',
    );
  });

  it('un título explícito manda y sin dirección no hay título', () => {
    expect(propertyTitle(parseProperty({ externalRef: 'U', type: 'Casa', title: 'La casa', street: 'x' }))).toBe('La casa');
    expect(propertyTitle(parseProperty({ externalRef: 'U', type: 'Casa' }))).toBeUndefined();
  });

  it('unit se guarda como apartment', () => {
    expect(propertyFields(parseProperty({ externalRef: 'U', type: 'Casa', unit: '3' })).apartment).toBe('3');
  });
});

describe('propertyImporter.upsert', () => {
  const stored = (extra: Record<string, unknown> = {}) => ({
    id: 'u1',
    title: 'Calle 1',
    type: 'Casa',
    street: 'Calle',
    number: '1',
    city: null,
    parentPropertyId: null,
    ownerships: [{ personId: 'own1', sharePct: '100' }],
    ...extra,
  });
  function fakeDb(existing: any | null, people: Record<string, string> = { O1: 'own1' }, deleted: { id: string } | null = null) {
    return {
      property: {
        findFirst: jest.fn().mockImplementation(async (args: any) =>
          args.where?.deletedAt?.not === null ? deleted : args.include ? existing : { id: 'parent' },
        ),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'new', ...data })),
        update: jest.fn().mockResolvedValue({}),
      },
      person: {
        findFirst: jest.fn().mockImplementation(async ({ where }: any) =>
          people[where.externalRef] ? { id: people[where.externalRef] } : null,
        ),
      },
      propertyOwnership: { updateMany: jest.fn().mockResolvedValue({}), create: jest.fn().mockResolvedValue({}) },
    };
  }
  const input = (extra: Record<string, unknown> = {}) =>
    parseProperty({ externalRef: 'U', type: 'Casa', street: 'Calle', number: '1', ...extra });

  it('nueva: Creado con el título derivado o, sin dirección, la referencia', async () => {
    const db = fakeDb(null);
    expect((await propertyImporter.upsert(db, ctx, input())).action).toBe('Creado');
    expect(db.property.create.mock.calls[0][0].data.title).toBe('Calle 1');
    await propertyImporter.upsert(db, ctx, parseProperty({ externalRef: 'SIN-DIR', type: 'Lote' }));
    expect(db.property.create.mock.calls[1][0].data.title).toBe('SIN-DIR');
  });

  it('CP-1738 — la referencia de una propiedad eliminada es EXTERNAL_REF_DELETED y no crea otra', async () => {
    const db = fakeDb(null, undefined, { id: 'pr-baja' });
    const err = await propertyImporter.upsert(db, ctx, input()).catch((e) => e);
    expect(err.details[0]).toMatchObject({ code: 'EXTERNAL_REF_DELETED', field: 'externalRef' });
    expect(db.property.create).not.toHaveBeenCalled();
  });

  it('igual: SinCambios', async () => {
    const db = fakeDb(stored());
    const out = await propertyImporter.upsert(db, ctx, input({ owners: [{ personExternalRef: 'O1', sharePct: 100 }] }));
    expect(out.action).toBe('SinCambios');
    expect(db.propertyOwnership.updateMany).not.toHaveBeenCalled();
  });

  it('un dato o la titularidad distinta: Actualizado', async () => {
    const db = fakeDb(stored());
    expect((await propertyImporter.upsert(db, ctx, input({ city: 'Cordoba' }))).action).toBe('Actualizado');
    expect(db.property.update.mock.calls[0][0].data).toEqual({ city: 'Cordoba' });

    const db2 = fakeDb(stored());
    const out = await propertyImporter.upsert(db2, ctx, input({ owners: [{ personExternalRef: 'O1', sharePct: 50 }] }));
    expect(out.action).toBe('Actualizado');
    expect(db2.propertyOwnership.create).toHaveBeenCalledTimes(1);
    // CP-3847: la titularidad reemplazada se marca como eliminada, no se borra, y queda en el rastro del lote.
    expect(db2.propertyOwnership.updateMany).toHaveBeenCalledWith({
      where: { propertyId: 'u1' },
      data: { deletedAt: expect.any(Date), deletedById: null },
    });
    expect(audit.record).toHaveBeenCalledWith(
      db2,
      expect.objectContaining({ action: 'UPDATE', entity: 'Property', entityId: 'u1', metadata: expect.objectContaining({ operation: 'import.property.ownerships.replace', batchId: 'b1' }) }),
    );
  });

  it('un titular que no existe es REFERENCE_NOT_FOUND con el campo', async () => {
    const db = fakeDb(stored());
    const err = await propertyImporter
      .upsert(db, ctx, input({ owners: [{ personExternalRef: 'NADIE' }] }))
      .catch((e) => e as ImportRowError);
    expect(err).toBeInstanceOf(ImportRowError);
    expect((err as ImportRowError).details[0]).toMatchObject({ code: 'REFERENCE_NOT_FOUND', field: 'owners[0].personExternalRef' });
  });

  it('un titular repetido es error de la fila', async () => {
    const db = fakeDb(stored());
    const err = await propertyImporter
      .upsert(db, ctx, input({ owners: [{ personExternalRef: 'O1' }, { personExternalRef: 'O1' }] }))
      .catch((e) => e as ImportRowError);
    expect((err as ImportRowError).details[0].code).toBe('VALIDATION_ERROR');
  });
});
