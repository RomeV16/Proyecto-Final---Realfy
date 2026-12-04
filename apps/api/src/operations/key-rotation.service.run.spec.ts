import { MessageChannel } from '@realfy/shared';
import { optOutAddressHash } from '../common/messaging/opt-out-key';
import { piiKeyRegistry } from '../common/pii/pii-key-registry';
import { PiiService } from '../common/pii/pii.service';
import { sealField } from '../common/pii/field-cipher';
import { fieldRef } from '../common/pii/pii-columns';
import { sealAudit, type Json } from '../common/pii/audit-seal';
import { testKeyring, testRegistry } from '../common/pii/pii.testing';
import { KeyRotationService } from './key-rotation.service';

const T = 't-1';
const keys = testRegistry(1, 2);
const pii = new PiiService(keys);
const seal = (field: Parameters<typeof fieldRef>[0], row: string, value: string, version: number) =>
  Buffer.from(sealField(keys, fieldRef(field, T, row), value, { version }));
const sql = (strings: TemplateStringsArray) => strings.join('?');

interface PersonRow { id: string; personType: string; cuitEnc: Buffer | null; dniEnc: Buffer | null; cuitBidx: string | null; dniBidx: string | null; cuilDniBidx: string | null; email: string | null; phone: string | null }
interface Consent { id: string; channel: string; address: string }

/** Una base en memoria que contesta las consultas de la rotación según su texto y aplica sus escrituras. */
function fakeDatabase() {
  const state = {
    persons: [] as PersonRow[],
    accounts: [] as Array<{ id: string; cbuEnc: Buffer | null; aliasEnc: Buffer | null; holderEnc: Buffer | null }>,
    audits: [] as Array<{ id: string; entity: string; changes: unknown; piiKeyVersion: number }>,
    tenantVersion: 1,
    consents: [] as Consent[],
  };
  const version = (b: Buffer | null) => (b ? b.readUInt16BE(5) : null);
  const stale = (b: Buffer | null, to: number) => b !== null && version(b) !== to;
  const after = <R extends { id: string }>(rows: R[], cursor: unknown, take: unknown): R[] => rows.filter((r) => r.id > String(cursor)).sort((a, b) => a.id.localeCompare(b.id)).slice(0, Number(take));
  const oldHash = /^hmac:(\d{1,5}):[0-9a-f]{32}$/;
  const failures: { persons?: string } = {};

  const queryRaw = jest.fn(async (strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> => {
    const q = sql(strings);
    if (q.includes('UNION SELECT')) {
      const found = new Set<number>();
      for (const p of state.persons) for (const b of [p.cuitEnc, p.dniEnc]) if (b) found.add(version(b)!);
      for (const c of state.consents) { const m = oldHash.exec(c.address); if (m) found.add(Number(m[1])); }
      return [...found].map((n) => ({ v: n }));
    }
    if (q.includes('count(*)::int AS n FROM "persons"')) return [{ n: state.persons.filter((p) => stale(p.cuitEnc, Number(v[0])) || stale(p.dniEnc, Number(v[1]))).length }];
    if (q.includes('count(*)::int AS n FROM "person_bank_accounts"')) {
      const to = Number(v[0]);
      return [{ n: state.accounts.filter((a) => stale(a.cbuEnc, to) || stale(a.aliasEnc, to) || stale(a.holderEnc, to)).length }];
    }
    if (q.includes('count(*)::int AS n FROM "audit_logs"')) return [{ n: state.audits.filter((a) => a.piiKeyVersion > 0 && a.piiKeyVersion !== Number(v[0])).length }];
    if (q.includes('count(*)::int AS n FROM "tenants"')) return [{ n: state.tenantVersion !== Number(v[0]) ? 1 : 0 }];
    if (q.includes('CASE WHEN address')) {
      return [{ n: state.consents.filter((c) => oldHash.test(c.address) && Number(oldHash.exec(c.address)![1]) !== Number(v[1])).length }];
    }
    if (q.includes("address LIKE 'hmac:%'")) return [{ n: state.consents.filter((c) => c.address.startsWith('hmac:') && !oldHash.test(c.address)).length }];
    if (q.includes('SELECT p.id, p."tenantId"')) {
      const to = Number(v[0]);
      return after(state.persons.filter((p) => stale(p.cuitEnc, to) || stale(p.dniEnc, to)), v[2], v[3]).map((p) => ({ id: p.id, tenantId: T, cuitEnc: p.cuitEnc, dniEnc: p.dniEnc }));
    }
    if (q.includes('SELECT a.id, a."tenantId"')) {
      const to = Number(v[0]);
      return after(state.accounts.filter((a) => stale(a.cbuEnc, to) || stale(a.aliasEnc, to) || stale(a.holderEnc, to)), v[3], v[4]).map((a) => ({ ...a, tenantId: T }));
    }
    if (q.includes('SELECT id, "tenantId", entity, changes')) {
      return after(state.audits.filter((a) => a.piiKeyVersion > 0 && a.piiKeyVersion !== Number(v[0])), v[1], v[2]).map((a) => ({ ...a, tenantId: T }));
    }
    if (q.includes('SELECT id FROM "tenants" WHERE "piiIndexKeyVersion" <>')) return state.tenantVersion !== Number(v[0]) ? [{ id: T }] : [];
    if (q.includes('SELECT id FROM "tenants" WHERE "piiIndexKeyVersion" =')) return state.tenantVersion === Number(v[0]) ? [{ id: T }] : [];
    if (q.includes('"piiIndexKeyVersion"::int AS v FROM "tenants"')) return [{ v: state.tenantVersion }];
    if (q.includes('"tenantId" = ?') && q.includes('AND id >') && q.includes('"cuilDniBidx" FROM "persons"')) {
      return after(state.persons.filter((p) => p.cuitEnc || p.dniEnc || p.cuitBidx || p.dniBidx || p.cuilDniBidx), v[1], v[2]);
    }
    if (q.includes('"cuilDniBidx" FROM "persons"') && q.includes('WHERE id =')) return state.persons.filter((p) => p.id === v[0]);
    if (q.includes('address ~')) return state.consents.filter((c) => oldHash.test(c.address));
    if (q.includes('SELECT email, phone, phone2')) return state.persons.map((p) => ({ email: p.email, phone: p.phone, phone2: null }));
    if (q.includes('SELECT DISTINCT channel')) return state.consents.filter((c) => !c.address.startsWith('hmac:')).map(({ channel, address }) => ({ channel, address }));
    throw new Error(`consulta no prevista: ${q.slice(0, 80)}`);
  });

  const executeRaw = jest.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const q = sql(strings);
    if (q.includes('UPDATE "persons" SET "cuitEnc"')) {
      if (failures.persons === v[2]) throw new Error('disco lleno');
      const p = state.persons.find((x) => x.id === v[2])!;
      p.cuitEnc = v[0] as Buffer | null;
      p.dniEnc = v[1] as Buffer | null;
    } else if (q.includes('UPDATE "person_bank_accounts"')) {
      const a = state.accounts.find((x) => x.id === v[3])!;
      [a.cbuEnc, a.aliasEnc, a.holderEnc] = [v[0] as Buffer | null, v[1] as Buffer | null, v[2] as Buffer | null];
    } else if (q.includes('UPDATE "audit_logs"')) {
      const a = state.audits.find((x) => x.id === v[2])!;
      a.changes = JSON.parse(String(v[0]));
      a.piiKeyVersion = Number(v[1]);
    } else if (q.includes('"cuitBidx" =')) {
      const p = state.persons.find((x) => x.id === v[3])!;
      [p.cuitBidx, p.dniBidx, p.cuilDniBidx] = [v[0] as string | null, v[1] as string | null, v[2] as string | null];
    } else if (q.includes('UPDATE "contact_consents"')) {
      state.consents.find((c) => c.id === v[1])!.address = String(v[0]);
    } else if (q.includes('UPDATE "tenants"')) {
      state.tenantVersion = Number(v[0]);
    } else throw new Error(`escritura no prevista: ${q.slice(0, 80)}`);
    return 1;
  });

  const client = { $queryRaw: queryRaw, $executeRaw: executeRaw, $transaction: async (fn: (tx: unknown) => unknown) => fn(client) };
  return { state, client, executeRaw, failures };
}

describe('CP-4900 — KeyRotationService: rotación completa sobre una base simulada', () => {
  let db: ReturnType<typeof fakeDatabase>;
  let files: { versionCounts: jest.Mock; rewrap: jest.Mock };
  let service: KeyRotationService;
  const ana = 'ana@test.com';

  beforeEach(() => {
    piiKeyRegistry.load(testKeyring(1, 2));
    db = fakeDatabase();
    db.state.persons.push(
      { id: 'p-1', personType: 'Fisica', cuitEnc: seal('cuit', 'p-1', '20-12345678-6', 1), dniEnc: seal('dni', 'p-1', '12345678', 1), cuitBidx: null, dniBidx: null, cuilDniBidx: null, email: ana, phone: null },
      { id: 'p-2', personType: 'Juridica', cuitEnc: seal('cuit', 'p-2', '30-70123456-9', 2), dniEnc: null, cuitBidx: null, dniBidx: null, cuilDniBidx: null, email: null, phone: null },
    );
    db.state.accounts.push({ id: 'a-1', cbuEnc: seal('cbu', 'a-1', '0170099220000067797370', 1), aliasEnc: null, holderEnc: seal('holder', 'a-1', 'Ana Pérez', 1) });
    db.state.audits.push({ id: 'au-1', entity: 'Person', piiKeyVersion: 1, changes: sealAudit(keys, T, 'au-1', { after: { cuit: '20-12345678-6' } } as Json, { entityType: 'Person', version: 1 }) });
    db.state.consents.push(
      { id: 'c-1', channel: MessageChannel.Email, address: optOutAddressHash(T, 1, MessageChannel.Email, ana)! },
      { id: 'c-2', channel: MessageChannel.Email, address: optOutAddressHash(T, 1, MessageChannel.Email, 'desconocido@test.com')! },
      { id: 'c-3', channel: MessageChannel.Email, address: 'hmac:1:corto' },
    );
    files = { versionCounts: jest.fn().mockResolvedValue([{ version: 1, archivos: 2 }, { version: 2, archivos: 5 }]), rewrap: jest.fn().mockResolvedValue({ reenvueltos: 2, conflictos: 1, detalle: [{ id: 'f9', codigo: 'FILE_NOT_FOUND' }] }) };
    service = new KeyRotationService({ baseClient: db.client } as never, pii, { activeVersion: () => 2 } as never, files as never, {} as never);
  });
  afterEach(() => piiKeyRegistry.clear());

  it('vuelve a sellar todo con la versión 2, reindexa la inmobiliaria y reescribe la baja cuya dirección conoce', async () => {
    const report = await service.rotate({ toVersion: 2, batch: 1, operator: 'diego' });
    expect(report.encontrado).toMatchObject({ personas: 1, cuentas: 1, auditoria: 1, inmobiliarias: 1, bajas: 2 });
    expect(report.rotado).toEqual({ personas: 1, cuentas: 1, auditoria: 1, inmobiliarias: 1, bajas: 1, archivos: 2 });
    expect(report.errores).toEqual([{ tabla: 'stored_files', id: 'f9', campo: 'FILE_NOT_FOUND' }]);
    expect(report.restante).toMatchObject({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 1 });
    expect(report.bajasSinDireccion).toBe(1);
    expect(report.bajasMalformadas).toBe(1);
    expect(report.versionesEnUso).toEqual([1, 2]);

    const [p1] = db.state.persons;
    expect(pii.versionOf(p1.cuitEnc!)).toBe(2);
    expect(pii.open('cuit', T, 'p-1', p1.cuitEnc!)).toBe('20-12345678-6');
    expect(pii.open('dni', T, 'p-1', p1.dniEnc!)).toBe('12345678');
    expect(p1.cuitBidx).toBe(pii.index(T, 2, 'cuit', '20123456786'));
    expect(p1.dniBidx).toBe(pii.index(T, 2, 'dni', '12345678'));
    expect(db.state.persons[1].cuitBidx).toBe(pii.index(T, 2, 'cuit', '30701234569'));
    expect(pii.versionOf(db.state.accounts[0].cbuEnc!)).toBe(2);
    expect(db.state.accounts[0].aliasEnc).toBeNull();
    expect(db.state.audits[0].piiKeyVersion).toBe(2);
    expect(db.state.tenantVersion).toBe(2);
    expect(db.state.consents[0].address).toBe(optOutAddressHash(T, 2, MessageChannel.Email, ana));
    expect(db.state.consents[1].address).toMatch(/^hmac:1:/);
    expect(files.rewrap).toHaveBeenCalledWith({ fromVersion: 1, toVersion: 2, batch: 1, operator: 'diego' });
  });

  it('la corrida siguiente no encuentra nada que rotar ni fichas con el índice de otra versión', async () => {
    await service.rotate({ toVersion: 2 });
    db.executeRaw.mockClear();
    files.rewrap.mockResolvedValue({ reenvueltos: 0, conflictos: 0, detalle: [] });
    const again = await service.rotate({ toVersion: 2 });
    expect(again.encontrado).toMatchObject({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0 });
    expect(again.indicesCorregidos).toBe(0);
    expect(db.executeRaw).not.toHaveBeenCalled();
  });

  it('corrige el índice de una ficha de una inmobiliaria ya rotada (un escritor que leyó la versión vieja)', async () => {
    await service.rotate({ toVersion: 2 });
    db.state.persons[0].cuitBidx = pii.index(T, 1, 'cuit', '20123456786');
    const again = await service.rotate({ toVersion: 2 });
    expect(again.indicesCorregidos).toBe(1);
    expect(db.state.persons[0].cuitBidx).toBe(pii.index(T, 2, 'cuit', '20123456786'));
  });

  it('un campo que no se puede escribir queda informado con tabla, id y campo, sin su valor, y la corrida sigue', async () => {
    db.failures.persons = 'p-1';
    const report = await service.rotate({ toVersion: 2 });
    expect(report.errores).toContainEqual({ tabla: 'persons', id: 'p-1', campo: 'cifrado' });
    expect(JSON.stringify(report)).not.toContain('20-12345678-6');
    expect(report.rotado.cuentas).toBe(1);
    expect(report.restante.personas).toBe(1);
  });

  it('un registro de auditoría ilegible no se toca y se informa', async () => {
    db.state.audits[0].changes = { after: { cuit: '20123456786' } };
    const report = await service.rotate({ toVersion: 2 });
    expect(report.errores).toContainEqual({ tabla: 'audit_logs', id: 'au-1', campo: 'changes' });
    expect(db.state.audits[0].piiKeyVersion).toBe(1);
  });

  it('si falla la nueva envoltura de archivos informa la versión con su código y las demás clases se rotan', async () => {
    files.rewrap.mockRejectedValue(new Error('almacén caído'));
    const report = await service.rotate({ toVersion: 2 });
    expect(report.errores).toEqual([{ tabla: 'stored_files', id: 'V1', campo: expect.any(String) }]);
    expect(report.rotado.personas).toBe(1);
  });

  it('si falla el reindexado de una ficha la inmobiliaria queda en la versión vieja y se nombra la ficha', async () => {
    db.state.persons[0].cuitEnc = Buffer.from('basura-que-no-abre');
    db.state.persons[0].dniEnc = null;
    db.state.persons[0].cuitEnc = seal('cuit', 'otra-fila', '20-12345678-6', 2);
    const report = await service.rotate({ toVersion: 2 });
    expect(report.errores).toContainEqual({ tabla: 'persons', id: 'p-1', campo: 'indice' });
    expect(report.errores).toContainEqual({ tabla: 'tenants', id: T, campo: 'piiIndexKeyVersion' });
    expect(db.state.tenantVersion).toBe(1);
  });

  it('verify junta lo pendiente con la verificación del relleno', async () => {
    const backfill = { verify: jest.fn().mockResolvedValue({ ok: true }) };
    const s = new KeyRotationService({ baseClient: db.client } as never, pii, { activeVersion: () => 2 } as never, files as never, backfill as never);
    const result = await s.verify(2);
    expect(result.restante).toMatchObject({ personas: 1, archivos: 2 });
    expect(result.verificacion).toEqual({ ok: true });
  });
});
