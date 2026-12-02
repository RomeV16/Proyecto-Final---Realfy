import { ConflictException, ForbiddenException } from '@nestjs/common';
import { NotFoundException } from '@nestjs/common';
import { piiKeyRegistry } from '../../common/pii/pii-key-registry';
import { fakeIndexDb, testIndex, testKeyring } from '../../common/pii/pii.testing';
import {
  assertCuitAvailable,
  dniTwinForReader,
  guardBlindDocumentWrites,
  hideDocumentOwnerUnlessReadable,
  isCuitConflict,
  pickPersonFields,
  PERSON_WRITABLE_FIELDS,
  rethrowPersonConflict,
} from './person-write';

describe('pickPersonFields (CP-1668)', () => {
  it('pasa solo las columnas permitidas y descarta relaciones y campos ajenos', () => {
    const out = pickPersonFields({
      firstName: 'Ana',
      lastName: 'Gómez',
      cuit: '20-12345678-6',
      notes: null,
      email: undefined,
      id: 'forzado',
      tenantId: 'otra',
      isActive: false,
      portalCredential: { create: { passwordHash: 'x' } },
      roles: { create: [{ role: 'Propietario' }] },
      bankAccounts: { create: [] },
      createdAt: new Date(),
    });
    expect(out).toEqual({ firstName: 'Ana', lastName: 'Gómez', cuit: '20-12345678-6', notes: null });
    expect(Object.keys(out).every((k) => (PERSON_WRITABLE_FIELDS as readonly string[]).includes(k))).toBe(true);
  });

  it('la lista no incluye identidad, inmobiliaria, estado ni relaciones', () => {
    for (const forbidden of ['id', 'tenantId', 'isActive', 'roles', 'bankAccounts', 'portalCredential', 'documents', 'createdAt']) {
      expect(PERSON_WRITABLE_FIELDS).not.toContain(forbidden);
    }
  });
});

describe('assertCuitAvailable (CP-1654)', () => {
  beforeAll(() => piiKeyRegistry.load(testKeyring()));
  afterAll(() => piiKeyRegistry.clear());
  const db = (rows: { id: string }[]) => fakeIndexDb(rows);
  const findQuery = (client: ReturnType<typeof db>) => client.$queryRaw.mock.calls.find((c: any[]) => c[0]?.sql)[0];

  it('no consulta nada si no hay CUIT', async () => {
    const client = db([]);
    await assertCuitAvailable(client, 't1', null);
    await assertCuitAvailable(client, 't1', undefined);
    await assertCuitAvailable(client, 't1', '');
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });

  it('compara el índice ciego de los 11 dígitos dentro de la inmobiliaria y excluye a la propia persona; el número no viaja', async () => {
    const client = db([]);
    await assertCuitAvailable(client, 't1', '20-12345678-6', 'p1');
    const query = findQuery(client);
    expect(query.values).toEqual(['t1', testIndex('t1', 'cuit', '20123456786'), 'p1']);
    expect(query.sql).toContain('"cuitBidx"');
    expect(query.sql).not.toMatch(/regexp_replace|\bcuit\b/);
  });

  it('409 PERSON_CUIT_EXISTS con el id de la persona que ya lo tiene', async () => {
    const err = await assertCuitAvailable(db([{ id: 'p9' }]), 't1', '20123456786').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_CUIT_EXISTS', personId: 'p9' });
  });

  it('CP-1751 — si el dueño del CUIT está eliminado, 409 PERSON_CUIT_BELONGS_TO_DELETED con su id; la consulta lo incluye', async () => {
    const client = db([{ id: 'p-baja', deletedAt: new Date('2026-11-01') } as any]);
    const err = await assertCuitAvailable(client, 't1', '20-12345678-6').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: 'p-baja' });
    expect(isCuitConflict(err)).toBe(true);
    const sql = findQuery(client).sql;
    expect(sql).toContain('-- incluye eliminados:');
    // Con un dueño vivo y otro eliminado del mismo número, gana el vivo.
    expect(sql).toContain('ORDER BY ("deletedAt" IS NOT NULL), "identityConflict", id');
  });
});

describe('rethrowPersonConflict', () => {
  it('traduce el índice único del CUIT y el de la referencia externa, y propaga lo demás', () => {
    const cuit = { code: 'P2002', meta: { target: ['tenantId', 'cuit'] } };
    // Los dos únicos parciales de identidad (índices que Prisma no modela) se reconocen por su nombre o por sus columnas.
    expect(() => rethrowPersonConflict({ code: 'P2002', meta: { target: 'persons_cuitBidx_unique' } }, 'person')).toThrow(ConflictException);
    expect(() => rethrowPersonConflict({ code: 'P2002', meta: { target: ['tenantId', 'dniBidx'] } }, 'person')).toThrow(ConflictException);
    expect(() => rethrowPersonConflict({ code: 'P2002', message: 'Unique constraint failed ... persons_dniBidx_unique' }, 'person')).toThrow(ConflictException);
    expect(() => rethrowPersonConflict(cuit, 'person')).toThrow(ConflictException);
    try {
      rethrowPersonConflict(cuit, 'person');
    } catch (e: any) {
      expect(e.getResponse().error).toBe('PERSON_CUIT_EXISTS');
    }
    try {
      rethrowPersonConflict({ code: 'P2002', meta: { target: ['tenantId', 'externalRef'] } }, 'person');
    } catch (e: any) {
      expect(e.getResponse().error).toBe('EXTERNAL_REF_TAKEN');
    }
    const other = new Error('otra cosa');
    expect(() => rethrowPersonConflict(other, 'person')).toThrow(other);
  });
});

describe('hideDocumentOwnerUnlessReadable (CP-3255)', () => {
  const failWith = (err: Error) => async () => {
    throw err;
  };
  const responseOf = async (err: Error, readable: boolean) =>
    hideDocumentOwnerUnlessReadable(failWith(err), async () => readable).catch((e) => (e as ConflictException).getResponse());

  it('CP-3255 — el 409 por el CUIT de otra persona viva o de un proveedor pierde el id para quien no lee documentos', async () => {
    const taken = new ConflictException({ error: 'PERSON_CUIT_EXISTS', message: 'Another person in your organization already has that CUIT/CUIL', personId: 'p9' });
    const hidden = await responseOf(taken, false);
    expect(hidden).toEqual({ error: 'PERSON_CUIT_EXISTS', message: expect.stringContaining('Admin o a un Gerente') });
    expect(JSON.stringify(hidden)).not.toContain('p9');
    expect(await responseOf(taken, true)).toMatchObject({ personId: 'p9' });

    const provider = new ConflictException({ error: 'PROVIDER_ALREADY_EXISTS', message: 'Ya hay un proveedor con ese CUIT.', providerId: 'p9' });
    expect(await responseOf(provider, false)).toEqual({ error: 'PROVIDER_ALREADY_EXISTS', message: expect.stringContaining('lo busque') });

    const deleted = new ConflictException({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', message: 'x', personId: 'p9' });
    expect(await responseOf(deleted, false)).toEqual({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', message: expect.stringContaining('restaure') });

    const restore = new ConflictException({ error: 'PERSON_RESTORE_CONFLICT', message: 'Ana Viva ya tiene ese CUIT.', field: 'cuit', conflictingPerson: { id: 'p9', name: 'Ana Viva' } });
    const restoreHidden = await responseOf(restore, false);
    expect(restoreHidden).toEqual({ error: 'PERSON_RESTORE_CONFLICT', message: expect.stringContaining('lo resuelva') });
    expect(JSON.stringify(restoreHidden)).not.toMatch(/p9|Ana Viva/);
    expect(await responseOf(restore, true)).toMatchObject({ conflictingPerson: { id: 'p9' } });

    const other = new NotFoundException({ error: 'PERSON_NOT_FOUND', personId: 'p9' });
    await expect(hideDocumentOwnerUnlessReadable(failWith(other), async () => false)).rejects.toBe(other);
    await expect(hideDocumentOwnerUnlessReadable(async () => 'ok', async () => false)).resolves.toBe('ok');
  });
});

describe('dniTwinForReader (CP-3276)', () => {
  it('CP-3276 — el aviso del DNI repetido al restaurar no dice quién es a quien no lee documentos', () => {
    const summary = { personId: 'p1', dniTwin: { id: 'p9', name: 'Ana Viva' } };
    expect(dniTwinForReader(summary, true)).toBe(summary);
    expect(dniTwinForReader(summary, false)).toEqual({ personId: 'p1', dniTwin: { id: null, name: null } });
    expect(dniTwinForReader({ personId: 'p1', dniTwin: null }, false)).toEqual({ personId: 'p1', dniTwin: null });
  });
});

describe('guardBlindDocumentWrites (CP-4309)', () => {
  const stored = { dni: '30.111.222', cuit: '20-12345678-6' };

  it('CP-4309 — quien lee documentos no pasa por la regla y el pedido queda como vino', () => {
    const data: Record<string, unknown> = { dni: null, cuit: '27-11111111-4' };
    expect(guardBlindDocumentWrites(data, stored, true)).toEqual([]);
    expect(data).toEqual({ dni: null, cuit: '27-11111111-4' });
  });

  it('CP-4309 — quien no los lee y no manda el campo: el dato se conserva', () => {
    const data: Record<string, unknown> = { address: 'X' };
    expect(guardBlindDocumentWrites(data, stored, false)).toEqual([]);
    expect(data).toEqual({ address: 'X' });
  });

  it('CP-4309 — quien no los lee no puede vaciar, cambiar ni repetir el que ya está (CP-4313, sin comparar con el guardado): 403 DOCUMENT_READ_REQUIRED', () => {
    for (const bad of [{ dni: null }, { dni: '  ' }, { dni: '30111223' }, { cuit: null }, { cuit: '27-11111111-4' }, { dni: '30111222' }, { dni: 'dni 30.111.222' }, { cuit: '20123456786' }]) {
      try {
        guardBlindDocumentWrites({ ...bad }, stored, false);
        throw new Error('no lanzó');
      } catch (err) {
        expect(err).toBeInstanceOf(ForbiddenException);
        expect((err as ForbiddenException).getResponse()).toMatchObject({ error: 'DOCUMENT_READ_REQUIRED' });
      }
    }
  });

  it('CP-4309 — en una ficha sin documento puede cargarlo; vacío o nulo se ignora', () => {
    const data: Record<string, unknown> = { dni: '30111222', cuit: null };
    expect(guardBlindDocumentWrites(data, { dni: null, cuit: null }, false)).toEqual(['cuit']);
    expect(data).toEqual({ dni: '30111222' });
  });
});
