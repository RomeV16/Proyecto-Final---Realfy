import { assertDeletedRefsKept, DeletedRefs, ImportRowError, resolveRef } from './import-types';

describe('resolveRef', () => {
  const ctx: any = { tenantId: 't-1' };
  const db = (row: any) => ({
    person: { findFirst: jest.fn().mockResolvedValue(row) },
    property: { findFirst: jest.fn().mockResolvedValue(row) },
    service: { findFirst: jest.fn().mockResolvedValue(row) },
  });

  it('CP-1488 — devuelve el id de una persona o propiedad activa', async () => {
    const d = db({ id: 'x-1', deletedAt: null });
    await expect(resolveRef(d, 'person', ctx, 'EXT-1', 'f')).resolves.toBe('x-1');
    await expect(resolveRef(d, 'property', ctx, 'EXT-1', 'f')).resolves.toBe('x-1');
    expect(d.person.findFirst.mock.calls[0][0].select).toEqual({ id: true, deletedAt: true });
    // Busca también entre lo eliminado: el centinela de includeDeleted() en el where.
    expect(typeof d.person.findFirst.mock.calls[0][0].where.deletedAt).toBe('symbol');
  });

  it('CP-1488 — rechaza con REFERENCE_INACTIVE una persona o propiedad eliminada', async () => {
    const d = db({ id: 'x-1', deletedAt: new Date('2026-11-01') });
    for (const model of ['person', 'property'] as const) {
      const err = await resolveRef(d, model, ctx, 'EXT-9', 'owners[0]').catch((e) => e);
      expect(err).toBeInstanceOf(ImportRowError);
      expect(err.details[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'owners[0]' });
    }
  });

  it('CP-3620 — un servicio también se busca entre lo eliminado: vivo devuelve su id, eliminado es REFERENCE_INACTIVE; una referencia inexistente da REFERENCE_NOT_FOUND', async () => {
    const d = db({ id: 's-1', deletedAt: null });
    await expect(resolveRef(d, 'service', ctx, 'EXT-2', 'f')).resolves.toBe('s-1');
    expect(d.service.findFirst.mock.calls[0][0].select).toEqual({ id: true, deletedAt: true });
    expect(typeof d.service.findFirst.mock.calls[0][0].where.deletedAt).toBe('symbol');
    const gone = await resolveRef(db({ id: 's-1', deletedAt: new Date('2026-11-30') }), 'service', ctx, 'EXT-2', 'serviceRef').catch((e) => e);
    expect(gone.details[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'serviceRef' });
    const err = await resolveRef(db(null), 'person', ctx, 'EXT-3', 'f').catch((e) => e);
    expect(err.details[0].code).toBe('REFERENCE_NOT_FOUND');
  });

  it('CP-1770 — anota lo eliminado con su papel y lo devuelve; assertDeletedRefsKept deja lo guardado en el mismo papel y rechaza un vínculo nuevo o en otro papel', async () => {
    const deleted: DeletedRefs = new Map();
    const d = db({ id: 'x-1', deletedAt: new Date('2026-11-01') });
    await expect(resolveRef(d, 'person', ctx, 'EXT-9', 'tenants[0]', { refs: deleted, role: 'Inquilino' })).resolves.toBe('x-1');
    expect([...deleted.values()]).toEqual([{ id: 'x-1', role: 'Inquilino', field: 'tenants[0]' }]);
    expect(() => assertDeletedRefsKept(deleted, [['x-1', 'Inquilino'], [null, 'Garante']])).not.toThrow();
    // Guardada como garante, no como inquilina: es un vínculo nuevo.
    expect(() => assertDeletedRefsKept(deleted, [['x-1', 'Garante']])).toThrow(ImportRowError);
    const err = (() => {
      try {
        assertDeletedRefsKept(deleted, []);
      } catch (e) {
        return e as ImportRowError;
      }
    })();
    expect(err).toBeInstanceOf(ImportRowError);
    expect(err!.details[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'tenants[0]' });
  });
});

describe('datos del error de una fila (CP-3499)', () => {
  it('el error lleva la situación y sus datos, y se conservan al armarlo desde sus detalles', () => {
    const err = new ImportRowError('REFERENCE_NOT_FOUND', 'Person with externalRef "P-9" not found', 'owners[0]', { kind: 'externalRef', ref: 'P-9' });
    expect(err.details).toEqual([
      { code: 'REFERENCE_NOT_FOUND', message: 'Person with externalRef "P-9" not found', field: 'owners[0]', params: { kind: 'externalRef', ref: 'P-9' } },
    ]);
    expect(ImportRowError.fromDetails(err.details).details[0].params).toEqual({ kind: 'externalRef', ref: 'P-9' });
  });

  it('sin datos el detalle queda como antes', () => {
    expect(new ImportRowError('MISSING_INQUILINO', 'x', 'tenants').details).toEqual([{ code: 'MISSING_INQUILINO', message: 'x', field: 'tenants' }]);
  });

  it('una referencia que no existe manda la referencia aparte', async () => {
    const db: any = { person: { findFirst: jest.fn().mockResolvedValue(null) } };
    await expect(resolveRef(db, 'person', { tenantId: 't-1' } as any, 'P-9', 'owners[0]')).rejects.toMatchObject({
      details: [{ code: 'REFERENCE_NOT_FOUND', params: { kind: 'externalRef', ref: 'P-9' } }],
    });
  });
});

