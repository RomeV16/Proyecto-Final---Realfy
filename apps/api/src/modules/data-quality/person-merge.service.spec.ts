import { piiKeyRegistry } from '../../common/pii/pii-key-registry';
import { testKeyring, testPii } from '../../common/pii/pii.testing';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DIA_BUENOS_AIRES, NOCHE_BUENOS_AIRES, relojFijoEnCadaPrueba } from '../../common/reloj-fijo.testing';
import { MERGE_RULES } from './person-merge.config';
import { PersonMergeService } from './person-merge.service';

// Los controles de documento repetido consultan por índice ciego con el registro del proceso.
beforeAll(() => piiKeyRegistry.load(testKeyring()));
afterAll(() => piiKeyRegistry.clear());

const KEEP = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

type Row = Record<string, any>;

// El centinela de includeDeleted() no filtra: la extensión lo quita antes del motor.
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) =>
    typeof v === 'symbol'
      ? true
      : v && typeof v === 'object' && 'in' in v
        ? (v.in as unknown[]).includes(row[k])
        : v && typeof v === 'object' && 'notIn' in v
          ? !(v.notIn as unknown[]).includes(row[k])
        : v && typeof v === 'object' && 'not' in v
          ? (row[k] ?? null) !== v.not
        : v && typeof v === 'object' && 'hasSome' in v
          ? ((row[k] ?? []) as unknown[]).some((x) => (v.hasSome as unknown[]).includes(x))
          : row[k] === v,
  );

/** Base en memoria con las operaciones que usa la unión. */
function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  const db: Record<string, any> = { tables, audit: [] as Row[] };
  const names = new Set([...Object.keys(seed), ...MERGE_RULES.map((r) => r.delegate), 'person', 'personBankAccount', 'contractLessor', 'powerOfAttorney', 'contractPeriod']);
  for (const name of names) {
    tables[name] = (seed[name] ?? []).map((r) => ({ ...r }));
    db[name] = {
      findMany: async ({ where }: Row = {}) => tables[name].filter((r) => matches(r, where)).map((r) => ({ ...r })),
      findFirst: async ({ where }: Row = {}) => {
        const row = tables[name].find((r) => matches(r, where));
        return row ? { ...row } : null;
      },
      count: async ({ where }: Row = {}) => tables[name].filter((r) => matches(r, where)).length,
      updateMany: async ({ where, data }: Row) => {
        const rows = tables[name].filter((r) => matches(r, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
      deleteMany: async ({ where }: Row) => {
        const before = tables[name].length;
        tables[name] = tables[name].filter((r) => !matches(r, where));
        return { count: before - tables[name].length };
      },
      update: async ({ where, data }: Row) => {
        const row = tables[name].find((r) => matches(r, where))!;
        Object.assign(row, data);
        return { ...row };
      },
    };
  }
  // El control de que un CUIT o DNI copiado no sea de otra persona es SQL directo: acá nadie más lo tiene.
  // El cerrojo de las cuentas de la unión devuelve las filas vivas que nombra; el resto no devuelve nada.
  db.$queryRaw = async (q: any = {}): Promise<any> =>
    Array.isArray(q) && q.join('').includes('piiIndexKeyVersion')
      ? [{ v: 1 }]
      : q.sql?.includes('person_bank_accounts')
      ? (q.values ?? [])
          .filter((v: unknown) => typeof v === 'string' && tables.personBankAccount.some((a) => a.id === v && !a.deletedAt))
          .map((id: unknown) => ({ id }))
      : [];
  db.$transaction = async (fn: (tx: any) => Promise<any>) => {
    const snapshot = JSON.stringify(tables);
    try {
      return await fn(db);
    } catch (e) {
      for (const k of Object.keys(tables)) tables[k] = JSON.parse(snapshot)[k];
      throw e;
    }
  };
  return db;
}

const person = (id: string, extra: Row = {}): Row => ({
  id,
  firstName: 'Ana',
  lastName: 'Sintética',
  isActive: true,
  deletedAt: null,
  tenantId: 't1',
  cuit: null,
  email: null,
  phone: null,
  notes: null,
  ...extra,
});

function setup(seed: Record<string, Row[]>, files: Record<string, unknown> = {}) {
  const db = fakeDb({ person: [person(KEEP), person(A), person(B)], ...seed });
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  // La versión de índice de la inmobiliaria la lee `PiiService`; el control de CUIT repetido sigue sin encontrar dueño.
  const raw = db.$queryRaw;
  db.$queryRaw = async (q: any, ...rest: any[]) => ((Array.isArray(q) ? q.join('') : '').includes('piiIndexKeyVersion') ? [{ v: 1 }] : raw(q, ...rest));
  const service = new PersonMergeService({ client: db } as any, audit as any, { getUserId: () => 'u-1', getTenantId: () => 't-1' } as any, files as any, testPii());
  return { db, audit, service, files };
}

describe('PersonMergeService', () => {
  it('rechaza un pedido inválido', async () => {
    const { service } = setup({});
    await expect(service.merge({ keepId: KEEP, mergeIds: [KEEP] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.preview({ keepId: 'x', mergeIds: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CP-1736 — 404 si falta alguna persona y 409 si alguna está eliminada', async () => {
    const missing = setup({ person: [person(KEEP)] });
    await expect(missing.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(NotFoundException);

    const inactive = setup({ person: [person(KEEP), person(A, { isActive: false, deletedAt: new Date('2026-11-01') })] });
    await expect(inactive.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);
  });

  it('mueve lo que apunta a las unidas, descarta lo repetido y da de baja a las unidas', async () => {
    const { db, audit, service } = setup({
      person: [
        person(KEEP, { email: null }),
        person(A, { email: 'a@ejemplo.com', cuit: '20123456786', dni: '30111222', notes: 'nota previa' }),
        person(B),
      ],
      personRoleAssignment: [
        { id: 'r1', personId: KEEP, role: 'Propietario', guarantorForPersonId: null },
        { id: 'r2', personId: A, role: 'Propietario', guarantorForPersonId: null },
        { id: 'r3', personId: A, role: 'Inquilino', guarantorForPersonId: null },
        { id: 'r4', personId: B, role: 'Garante', guarantorForPersonId: A },
      ],
      contractPerson: [
        { id: 'cp1', personId: KEEP, contractId: 'c1', role: 'Inquilino' },
        { id: 'cp2', personId: A, contractId: 'c1', role: 'Inquilino' },
        { id: 'cp3', personId: A, contractId: 'c2', role: 'Inquilino' },
      ],
      propertyOwnership: [{ id: 'o1', personId: A }, { id: 'o2', personId: B }],
      contractLessor: [
        { id: 'l1', personId: A, payeePersonId: B, bankAccountId: 'acc-a' },
        { id: 'l2', personId: 'otro', payeePersonId: A, bankAccountId: null },
      ],
      personBankAccount: [
        { id: 'acc-k', personId: KEEP, currency: 'ARS', cbu: '0170000040000000123456', isDefault: true, createdAt: 1 },
        { id: 'acc-a', personId: A, currency: 'ARS', cbu: '0170 0000 4000 0000 1234 56', isDefault: true, createdAt: 2 },
        { id: 'acc-b', personId: B, currency: 'ARS', cbu: '0170000040000000999999', isDefault: true, createdAt: 3 },
      ],
    });

    const result = await service.merge({ keepId: KEEP, mergeIds: [A, B] });

    expect(result.merged).toBe(2);
    const t = db.tables;
    const alive = (rows: Row[]) => rows.filter((r) => !r.deletedAt);
    expect(alive(t.personRoleAssignment).map((r: Row) => `${r.personId === KEEP ? 'K' : r.personId}:${r.role}`).sort()).toEqual([
      'K:Garante',
      'K:Inquilino',
      'K:Propietario',
    ]);
    // El rol repetido no se borra: queda marcado con la unida (eliminación lógica, ADR-0020).
    expect(t.personRoleAssignment.find((r: Row) => r.id === 'r2')).toMatchObject({ personId: A, deletedById: 'u-1' });
    expect(t.personRoleAssignment.find((r: Row) => r.id === 'r2')!.deletedAt).toBeInstanceOf(Date);
    expect(t.personRoleAssignment.find((r: Row) => r.id === 'r4')!.guarantorForPersonId).toBe(KEEP);
    expect(t.contractPerson.map((r: Row) => `${r.id}:${r.personId === KEEP ? 'K' : r.personId}`).sort()).toEqual(['cp1:K', 'cp3:K']);
    expect(t.propertyOwnership.every((r: Row) => r.personId === KEEP)).toBe(true);
    expect(t.contractLessor.find((r: Row) => r.id === 'l1')).toMatchObject({ personId: KEEP, payeePersonId: KEEP, bankAccountId: 'acc-k' });
    expect(t.contractLessor.find((r: Row) => r.id === 'l2')!.payeePersonId).toBe(KEEP);
    // La cuenta repetida se descarta (queda marcada con la unida); la otra pasa a la conservada sin volverse la predeterminada.
    expect(alive(t.personBankAccount).map((r: Row) => r.id).sort()).toEqual(['acc-b', 'acc-k']);
    expect(t.personBankAccount.find((r: Row) => r.id === 'acc-a')).toMatchObject({ personId: A, deletedById: 'u-1' });
    expect(t.personBankAccount.find((r: Row) => r.id === 'acc-b')).toMatchObject({ personId: KEEP, isDefault: false });

    const keep = t.person.find((r: Row) => r.id === KEEP);
    expect(keep).toMatchObject({ email: 'a@ejemplo.com', isActive: true });
    // El CUIT pasa a la conservada solo cifrado (no se escribe en claro) y abre con el id de esa fila.
    expect(keep).not.toHaveProperty('cuit', '20123456786');
    expect(testPii().open('cuit', 't1', KEEP, keep.cuitEnc)).toBe('20123456786');
    const merged = t.person.find((r: Row) => r.id === A);
    expect(merged.isActive).toBe(false);
    expect(merged).toMatchObject({ mergedIntoId: KEEP, deletedById: 'u-1' });
    expect(merged.deletedAt).toBeInstanceOf(Date);
    expect(merged.cuitEnc).toBeNull();
    // CP-4724: la unión libera el DNI de la unida (cifrado e índices) y se lo pasa a la conservada.
    expect([merged.dniEnc, merged.dniBidx, merged.cuilDniBidx]).toEqual([null, null, null]);
    expect(testPii().open('dni', 't1', KEEP, keep.dniEnc)).toBe('30111222');
    expect(merged.notes).toContain('nota previa');
    expect(merged.notes).toContain(`Unida con Sintética, Ana (${KEEP})`);

    expect(result.discarded).toEqual(
      expect.arrayContaining([
        { entity: 'personRoleAssignment', field: 'personId', count: 1 },
        { entity: 'contractPerson', field: 'personId', count: 1 },
        { entity: 'personBankAccount', field: 'cbu', count: 1 },
      ]),
    );
    expect(result.items).toEqual(expect.arrayContaining([{ entity: 'propertyOwnership', field: 'personId', count: 2 }]));

    // Auditoría: una fila para la conservada con antes y después, y una por cada unida.
    expect(audit.record).toHaveBeenCalledTimes(3);
    const first = audit.record.mock.calls[0];
    expect(first[0]).toBe(db);
    expect(first[1]).toMatchObject({
      action: 'UPDATE',
      entity: 'Person',
      entityId: KEEP,
      before: expect.objectContaining({ email: null }),
      after: expect.objectContaining({ email: 'a@ejemplo.com' }),
      metadata: expect.objectContaining({ operation: 'persons.merge', mergedIds: [A, B] }),
    });
    expect(audit.record.mock.calls[1][1]).toMatchObject({
      entityId: A,
      after: { isActive: false, cuit: null, dni: null, mergedInto: KEEP, mergedIntoId: KEEP, deletedAt: merged.deletedAt },
    });
  });

  it('CP-3707 — un rol quitado de la conservada vuelve con el vivo repetido de una unida; uno quitado de la unida pasa como historia si la clave está libre', async () => {
    const gone = new Date('2026-11-01T00:00:00Z');
    const { db, service } = setup({
      personRoleAssignment: [
        { id: 'k-gar', personId: KEEP, role: 'Garante', deletedAt: gone, deletedById: 'u-9', guarantorForPersonId: null },
        { id: 'a-gar', personId: A, role: 'Garante', deletedAt: null, guarantorForPersonId: 'p-otra' },
        { id: 'a-com', personId: A, role: 'Comprador', deletedAt: gone, guarantorForPersonId: null },
        { id: 'b-com', personId: B, role: 'Comprador', deletedAt: gone, guarantorForPersonId: null },
      ],
    });
    const plan = await service.preview({ keepId: KEEP, mergeIds: [A, B] });
    expect(plan.discarded).toEqual([{ entity: 'personRoleAssignment', field: 'personId', count: 1 }]);
    expect(plan.items).toEqual([{ entity: 'personRoleAssignment', field: 'personId', count: 1 }]);

    await service.merge({ keepId: KEEP, mergeIds: [A, B] });
    const rows = new Map<string, Row>(db.tables.personRoleAssignment.map((r: Row) => [r.id, r]));
    expect(rows.get('k-gar')).toMatchObject({ personId: KEEP, deletedAt: null, deletedById: null, guarantorForPersonId: 'p-otra' });
    expect(rows.get('a-gar')).toMatchObject({ personId: A, deletedById: 'u-1' });
    expect(rows.get('a-gar')!.deletedAt).toBeInstanceOf(Date);
    // Solo un Comprador quitado puede pasar (el único es completo); el otro queda con su unida.
    expect(rows.get('a-com')).toMatchObject({ personId: KEEP, deletedAt: gone });
    expect(rows.get('b-com')).toMatchObject({ personId: B, deletedAt: gone });
  });

  it('CP-4348 — los documentos con archivo cifrado vuelven a envolver su clave para la conservada antes de repuntarse', async () => {
    const reassignOwner = jest.fn().mockResolvedValue(undefined);
    const { service, db } = setup(
      {
        personDocument: [
          { id: 'd-1', personId: A, fileId: 'f-1' },
          { id: 'd-2', personId: B, fileId: 'f-2' },
          { id: 'd-4', personId: KEEP, fileId: 'f-4' },
        ],
      },
      { reassignOwner },
    );
    await service.merge({ keepId: KEEP, mergeIds: [A, B] });
    expect(reassignOwner.mock.calls.map((c) => [c[1], c[2]]).sort()).toEqual([['f-1', KEEP], ['f-2', KEEP]]);
    expect(db.tables.personDocument.map((d: Row) => d.personId)).toEqual([KEEP, KEEP, KEEP]);
  });

  it('CP-4348 — si no se puede volver a envolver (clave ausente o sobre que no abre), la unión falla entera y no mueve nada', async () => {
    const reassignOwner = jest.fn().mockRejectedValue(new Error('FILES_KEY_UNAVAILABLE'));
    const { service, db } = setup({ personDocument: [{ id: 'd-1', personId: A, fileId: 'f-1' }] }, { reassignOwner });
    await expect(service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toThrow('FILES_KEY_UNAVAILABLE');
    expect(db.tables.personDocument[0].personId).toBe(A);
    expect(db.tables.person.find((p: Row) => p.id === A).deletedAt).toBeNull();
  });

  it('la vista previa cuenta sin cambiar nada', async () => {
    const { db, service } = setup({ propertyOwnership: [{ id: 'o1', personId: A }] });
    const plan = await service.preview({ keepId: KEEP, mergeIds: [A] });
    expect(plan.items).toEqual([{ entity: 'propertyOwnership', field: 'personId', count: 1 }]);
    expect(db.tables.propertyOwnership[0].personId).toBe(A);
    expect(db.tables.person.every((p: Row) => p.isActive)).toBe(true);
  });

  it('409 y sin cambios si las dos personas tienen perfil de proveedor', async () => {
    const { db, audit, service } = setup({
      providerProfile: [{ id: 'pp1', personId: KEEP }, { id: 'pp2', personId: A }],
      propertyOwnership: [{ id: 'o1', personId: A }],
    });
    const err = await service.merge({ keepId: KEEP, mergeIds: [A] }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({
      error: 'MERGE_CONFLICT',
      conflicts: [{ entity: 'providerProfile', field: 'personId', count: 1 }],
    });
    expect(db.tables.propertyOwnership[0].personId).toBe(A);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('mueve el perfil de proveedor si sólo lo tiene la unida; dos unidas con perfil chocan entre sí', async () => {
    const one = setup({ providerProfile: [{ id: 'pp2', personId: A }] });
    await one.service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(one.db.tables.providerProfile[0].personId).toBe(KEEP);

    const two = setup({ providerProfile: [{ id: 'pp1', personId: A }, { id: 'pp2', personId: B }] });
    await expect(two.service.merge({ keepId: KEEP, mergeIds: [A, B] })).rejects.toBeInstanceOf(ConflictException);
  });

  it('CP-2471, CP-2868 — un perfil de proveedor eliminado no choca: se reactiva con los datos del vivo, el del vivo cae con la unida, y dos eliminados se dejan', async () => {
    const gone = new Date('2026-11-01T00:00:00Z');
    const revive = setup({
      providerProfile: [
        { id: 'pp1', personId: KEEP, deletedAt: gone, deletedById: 'u-9', rubros: ['Viejo'], coverageZones: ['Sur'], notes: null, isActive: true },
        { id: 'pp2', personId: A, deletedAt: null, rubros: ['Gas'], coverageZones: ['Norte'], notes: 'nota', isActive: false },
      ],
    });
    await revive.service.merge({ keepId: KEEP, mergeIds: [A] });
    const kept = revive.db.tables.providerProfile.find((r: Row) => r.id === 'pp1')!;
    expect(kept).toMatchObject({ deletedAt: null, deletedById: null, rubros: ['Gas'], coverageZones: ['Norte'], notes: 'nota', isActive: false });
    // El perfil vivo que dejó la unida no queda colgando de una persona eliminada: cae con ella (CP-2868).
    const left = revive.db.tables.providerProfile.find((r: Row) => r.id === 'pp2')!;
    expect(left.personId).toBe(A);
    const absorbed = revive.db.tables.person.find((r: Row) => r.id === A)!;
    expect(left.deletedAt).toEqual(absorbed.deletedAt);
    expect(left.deletedById).toBe('u-1');
    expect(revive.audit.record.mock.calls.some(([, i]: any[]) => i.entity === 'ProviderProfile' && i.entityId === 'pp2' && i.metadata.operation === 'person-delete-cascade')).toBe(true);

    const bothGone = setup({
      providerProfile: [
        { id: 'pp1', personId: KEEP, deletedAt: gone },
        { id: 'pp2', personId: A, deletedAt: gone },
      ],
    });
    await bothGone.service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(bothGone.db.tables.providerProfile.map((r: Row) => r.personId).sort()).toEqual([A, KEEP].sort());
  });

  it('CP-2868 (DEF-525) — la credencial del portal de la unida pasa a la conservada (no queda activa en la eliminada); con dos credenciales la unión no se hace', async () => {
    const moved = setup({ portalCredential: [{ id: 'cr-a', personId: A, isActive: true, passwordHash: 'h' }] });
    await moved.service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(moved.db.tables.portalCredential.find((r: Row) => r.id === 'cr-a')!).toMatchObject({ personId: KEEP, isActive: true });

    const both = setup({
      portalCredential: [
        { id: 'cr-k', personId: KEEP, isActive: true },
        { id: 'cr-a', personId: A, isActive: true },
      ],
    });
    await expect(both.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);
  });

  it('CP-2471 — el perfil eliminado de la unida no se lleva ni choca; con la conservada viva y la unida eliminada la unión sigue', async () => {
    const gone = new Date('2026-11-01T00:00:00Z');
    const { db, service } = setup({
      providerProfile: [
        { id: 'pp1', personId: KEEP, deletedAt: null },
        { id: 'pp2', personId: A, deletedAt: gone },
      ],
    });
    await service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(db.tables.providerProfile.find((r: Row) => r.id === 'pp2')!.personId).toBe(A);
  });

  it('CP-2900 — dos accesos activos al portal: 409 MERGE_PORTAL_CREDENTIALS con qué hacer; desactivado el de la unida, se une y su acceso queda con ella', async () => {
    const both = setup({
      portalCredential: [
        { id: 'ic1', personId: KEEP, isActive: true },
        { id: 'ic2', personId: A, isActive: true },
      ],
      propertyOwnership: [{ id: 'o1', personId: A }],
    });
    const err = await both.service.merge({ keepId: KEEP, mergeIds: [A] }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({
      error: 'MERGE_PORTAL_CREDENTIALS',
      message: expect.stringContaining('desactivá el acceso al portal'),
      conflicts: [{ entity: 'portalCredential', field: 'personId', count: 1 }],
    });
    expect(both.db.tables.propertyOwnership[0].personId).toBe(A);

    both.db.tables.portalCredential[1].isActive = false;
    await both.service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(both.db.tables.portalCredential.map((r: Row) => [r.id, r.personId, r.isActive])).toEqual([
      ['ic1', KEEP, true],
      ['ic2', A, false],
    ]);
    expect(both.db.tables.propertyOwnership[0].personId).toBe(KEEP);
  });

  it('CP-2900 — sin acceso en la conservada pasa el activo de la unida; con otros choques el código sigue siendo MERGE_CONFLICT', async () => {
    const move = setup({ portalCredential: [{ id: 'ic2', personId: A, isActive: true }] });
    await move.service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(move.db.tables.portalCredential[0].personId).toBe(KEEP);

    const mixed = setup({
      portalCredential: [
        { id: 'ic1', personId: KEEP, isActive: true },
        { id: 'ic2', personId: A, isActive: true },
      ],
      providerProfile: [{ id: 'pp1', personId: KEEP }, { id: 'pp2', personId: A }],
    });
    const err = await mixed.service.merge({ keepId: KEEP, mergeIds: [A] }).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'MERGE_CONFLICT' });
  });

  it('CP-2905 — la conservada con acceso DESACTIVADO y la unida con el único activo: no choca, el activo pasa a la conservada', async () => {
    const lastLoginAt = new Date('2026-11-20T10:00:00Z');
    const { db, service, audit } = setup({
      portalCredential: [
        { id: 'ic1', personId: KEEP, isActive: false, passwordHash: 'vieja', lastLoginAt: null },
        { id: 'ic2', personId: A, isActive: true, passwordHash: 'vigente', lastLoginAt },
      ],
    });
    const plan = await service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(plan.items).toEqual(expect.arrayContaining([{ entity: 'portalCredential', field: 'personId', count: 1 }]));
    expect(db.tables.portalCredential).toEqual([
      expect.objectContaining({ id: 'ic1', personId: KEEP, isActive: true, passwordHash: 'vigente', lastLoginAt }),
      expect.objectContaining({ id: 'ic2', personId: A, isActive: false }),
    ]);
    // La auditoría guarda cómo estaba el acceso de la conservada, sin la contraseña.
    const row = audit.record.mock.calls.find(([, input]: any[]) => input.entityId === KEEP)?.[1];
    expect(JSON.stringify(row?.metadata?.discardedRows)).toContain('ic1');
    expect(JSON.stringify(row?.metadata?.discardedRows)).not.toContain('vieja');

    // Con dos unidas activas, una sola pasa: la otra es un choque.
    const two = setup({
      portalCredential: [
        { id: 'ic1', personId: KEEP, isActive: false },
        { id: 'ic2', personId: A, isActive: true },
        { id: 'ic3', personId: B, isActive: true },
      ],
    });
    expect((await two.service.merge({ keepId: KEEP, mergeIds: [A, B] }).catch((e) => e)).getResponse()).toMatchObject({ error: 'MERGE_PORTAL_CREDENTIALS' });
  });

  it('409 si las dos tienen una rendición del mismo contrato y período', async () => {
    const { service } = setup({
      ownerRendicion: [
        { id: 'x1', ownerId: KEEP, contractId: 'c1', period: '2026-05' },
        { id: 'x2', ownerId: A, contractId: 'c1', period: '2026-05' },
        { id: 'x3', ownerId: A, contractId: 'c1', period: '2026-06' },
      ],
    });
    await expect(service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);
  });

  it('cuenta corriente: repunta asientos y estados; choca con el mismo origen y concepto o el mismo mes y moneda', async () => {
    const entry = (id: string, personId: string, sourceId: string) => ({
      id,
      personId,
      sourceType: 'OpeningBalance',
      sourceId,
      type: 'SaldoInicial',
    });
    const sameOpening = setup({ ownerLedgerEntry: [entry('e1', KEEP, 'ARS'), entry('e2', A, 'ARS')] });
    await expect(sameOpening.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);
    const statement = (id: string, personId: string, currency: string) => ({ id, personId, period: '2026-10', currency });
    const sameMonth = setup({ ownerStatement: [statement('s1', KEEP, 'ARS'), statement('s2', A, 'ARS')] });
    await expect(sameMonth.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);

    const { db, service } = setup({
      ownerLedgerEntry: [entry('e1', KEEP, 'ARS'), entry('e2', A, 'USD')],
      ownerStatement: [statement('s1', KEEP, 'ARS'), statement('s2', A, 'USD')],
    });
    await service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(db.tables.ownerLedgerEntry.map((r: Row) => r.personId)).toEqual([KEEP, KEEP]);
    expect(db.tables.ownerStatement.map((r: Row) => r.personId)).toEqual([KEEP, KEEP]);
  });

  it('custodias: mueve la de otra moneda, choca si las dos tienen custodia en la misma; repunta libro y compensaciones', async () => {
    const custody = (id: string, ownerPersonId: string, currency: string) => ({ id, kind: 'Custodia', ownerPersonId, currency });
    const clash = setup({ financialAccount: [custody('f1', KEEP, 'USD'), custody('f2', A, 'USD')] });
    await expect(clash.service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toBeInstanceOf(ConflictException);

    const { db, service } = setup({
      financialAccount: [custody('f1', KEEP, 'USD'), custody('f2', A, 'EUR')],
      cashMovement: [{ id: 'm1', counterpartyId: A }],
      compensation: [{ id: 'c1', fromLessorId: A, toLessorId: B }],
    });
    await service.merge({ keepId: KEEP, mergeIds: [A] });
    expect(db.tables.financialAccount.find((r: Row) => r.id === 'f2').ownerPersonId).toBe(KEEP);
    expect(db.tables.cashMovement[0].counterpartyId).toBe(KEEP);
    expect(db.tables.compensation[0]).toMatchObject({ fromLessorId: KEEP, toLessorId: B });
  });

  it('409 si un poder queda de una persona hacia sí misma', async () => {
    const { service } = setup({ powerOfAttorney: [{ id: 'w1', principalId: A, agentId: KEEP }] });
    const err = await service.preview({ keepId: KEEP, mergeIds: [A] }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse().conflicts).toEqual([{ entity: 'powerOfAttorney', field: 'principalId', count: 1 }]);
  });

  it('CP-1772 — reemplaza a las unidas en los garantes de los períodos, sin repetir a la conservada, y lo cuenta en la vista previa', async () => {
    const { db, service } = setup({
      contractPeriod: [
        { id: 'pe1', guarantorPersonIds: [A, 'otro'] },
        { id: 'pe2', guarantorPersonIds: [KEEP, A, B] },
        { id: 'pe3', guarantorPersonIds: ['otro'] },
      ],
    });
    const preview = await service.preview({ keepId: KEEP, mergeIds: [A, B] });
    expect(preview.items).toContainEqual({ entity: 'contractPeriod', field: 'guarantorPersonIds', count: 2 });
    await service.merge({ keepId: KEEP, mergeIds: [A, B] });
    expect(db.tables.contractPeriod.map((p: Row) => p.guarantorPersonIds)).toEqual([[KEEP, 'otro'], [KEEP], ['otro']]);
  });
});

describe('PersonMergeService: la fecha de la nota es la de Buenos Aires (DEF-561, CP-3082)', () => {
  relojFijoEnCadaPrueba(NOCHE_BUENOS_AIRES);

  it('CP-3082: a las 22:30 de Buenos Aires la nota dice «el 2026-11-30»', async () => {
    const { db, service } = setup({ person: [person(KEEP), person(A)] });
    await service.merge({ keepId: KEEP, mergeIds: [A] });
    const merged = db.tables.person.find((r: Row) => r.id === A);
    expect(merged.notes).toContain(`(${KEEP}) el ${DIA_BUENOS_AIRES}`);
    expect(merged.notes).not.toContain('2026-12-01');
  });

  it('CP-3835 — la vista previa no cuenta las cuentas quitadas, que pasan como historia sin ser predeterminadas; las repetidas se toman con cerrojo', async () => {
    const gone = new Date('2026-11-01T00:00:00Z');
    const { db, service } = setup({
      personBankAccount: [
        { id: 'viva', personId: A, currency: 'ARS', cbu: '0000000000000000000009', isDefault: false, deletedAt: null },
        { id: 'quitada', personId: A, currency: 'USD', cbu: null, isDefault: true, deletedAt: gone },
      ],
    });
    const plan = await service.preview({ keepId: KEEP, mergeIds: [A] });
    expect(plan.items.find((i) => i.entity === 'personBankAccount')).toEqual({ entity: 'personBankAccount', field: 'personId', count: 1 });
    await service.merge({ keepId: KEEP, mergeIds: [A] });
    const quitada = db.tables.personBankAccount.find((r: Row) => r.id === 'quitada');
    expect([quitada.personId, quitada.isDefault]).toEqual([KEEP, false]);
  });

  it('CP-3835 — si una cuenta que la unión conserva se quitó mientras tanto, la unión responde 409 BANK_ACCOUNT_DELETED y no cambia nada', async () => {
    const { db, service } = setup({
      personBankAccount: [
        { id: 'k', personId: KEEP, currency: 'ARS', cbu: '0000000000000000000009', isDefault: true, deletedAt: null },
        { id: 'd', personId: A, currency: 'ARS', cbu: '0000000000000000000009', isDefault: true, deletedAt: null },
      ],
      contractLessor: [{ id: 'l1', personId: 'x', bankAccountId: 'd' }],
    });
    // La cuenta que queda se quita después de planear la unión: el cerrojo ya no la encuentra viva.
    const original = db.$queryRaw;
    db.$queryRaw = async (q: any) => {
      if (q.sql?.includes('person_bank_accounts')) {
        db.tables.personBankAccount.find((r: Row) => r.id === 'k').deletedAt = new Date();
      }
      return original(q);
    };
    await expect(service.merge({ keepId: KEEP, mergeIds: [A] })).rejects.toMatchObject({ response: { error: 'BANK_ACCOUNT_DELETED' } });
    expect(db.tables.contractLessor[0].bankAccountId).toBe('d');
  });
});
