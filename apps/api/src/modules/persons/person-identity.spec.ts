import { ConflictException } from '@nestjs/common';
import { cuitKey } from '../../common/pii/identity-keys';
import { piiKeyRegistry } from '../../common/pii/pii-key-registry';
import { fakeIndexDb, testIndex, testKeyring } from '../../common/pii/pii.testing';
import { assertAcknowledged, assertDniAvailable, contactKeys, findDniOwners, identityDniKeys, type PersonMatch } from './person-identity';

const match = (personId: string, field: PersonMatch['field'] = 'email'): PersonMatch => ({
  personId,
  displayName: 'Ana Prueba',
  field,
  roles: [],
  deleted: false,
});

describe('Claves de identidad de una persona (CP-3643)', () => {
  it('CP-3643 — el DNI se compara sin puntos ni ceros a la izquierda; el CUIL de una persona física aporta el suyo', () => {
    expect(identityDniKeys({ dni: '12.345.678' })).toEqual(['12345678']);
    expect(identityDniKeys({ dni: '012345678' })).toEqual(['12345678']);
    expect(identityDniKeys({ cuit: '27-12345678-0' })).toEqual(['12345678']);
    expect(identityDniKeys({ dni: '12345678', cuit: '20-12345678-6' })).toEqual(['12345678']);
    expect(identityDniKeys({ dni: '7654321', cuit: '20-12345678-6' })).toEqual(['7654321', '12345678']);
    // Una persona jurídica (30-, o tipo Juridica) no tiene DNI en el CUIT; un DNI de relleno no identifica a nadie.
    expect(identityDniKeys({ cuit: '30-34567890-1' })).toEqual([]);
    expect(identityDniKeys({ cuit: '20-12345678-6', personType: 'Juridica' })).toEqual([]);
    expect(identityDniKeys({ dni: '1' })).toEqual([]);
    expect(identityDniKeys({ dni: '00001' })).toEqual([]);
    expect(identityDniKeys({})).toEqual([]);
  });

  it('CP-3643 — correo en minúsculas y teléfonos a sus 10 dígitos; lo que no alcanza no se compara', () => {
    expect(contactKeys({ email: ' Casa@Ejemplo.TEST ', phone: '+54 9 11 1234-5678', phone2: '011 15 1234 5678' })).toEqual({
      emails: ['casa@ejemplo.test'],
      phones: ['1112345678'],
    });
    expect(contactKeys({ email: 'no-es-correo', phone: '1111' })).toEqual({ emails: [], phones: [] });
  });

  it('CP-3643 — para seguir hay que confirmar cada coincidencia por su id; si falta una, 409 PERSON_POSSIBLE_DUPLICATE con todas', () => {
    expect(() => assertAcknowledged([], undefined)).not.toThrow();
    expect(() => assertAcknowledged([match('a'), match('b', 'phone')], ['b', 'a'])).not.toThrow();
    let err: unknown;
    try {
      assertAcknowledged([match('a'), match('b', 'phone')], ['a']);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      error: 'PERSON_POSSIBLE_DUPLICATE',
      warnings: [match('a'), match('b', 'phone')],
    });
  });
});

beforeAll(() => piiKeyRegistry.load(testKeyring()));
afterAll(() => piiKeyRegistry.clear());

/** Cliente falso: devuelve las filas dadas a cualquier consulta (la versión del índice responde 1). */
const clientWith = (rows: Record<string, unknown>[]) => fakeIndexDb(rows);
/** La fila de una persona con ese CUIT, tal como la devuelve la consulta: con su índice ciego, no con el número. */
const row = (id: string, cuit: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  firstName: 'Ana',
  lastName: id,
  deleted: false,
  roles: [],
  cuitBidx: cuit ? testIndex('t', 'cuit', cuitKey(cuit)!) : null,
  ...extra,
});

describe('Consultas por índice ciego (CP-4510)', () => {
  it('CP-4510 — la consulta del DNI lleva los índices de las claves y nunca el número ni una expresión sobre el texto', async () => {
    const db = clientWith([]);
    await findDniOwners(db, 't', ['12345678'], 'excluida', null, true);
    const call = db.$queryRaw.mock.calls.find((c: any[]) => c[0]?.sql);
    const index = testIndex('t', 'dni', '12345678');
    expect(call[0].values).toEqual(expect.arrayContaining(['t', 'excluida', index]));
    expect(call[0].values).not.toContain('12345678');
    expect(call[0].sql).toContain('"dniBidx"');
    expect(call[0].sql).not.toMatch(/regexp_replace|\bp\.dni\b|\bp\.cuit\b/);
  });

  it('CP-4510 — sin la clave maestra cargada falla con 503 en lugar de decir que no hay coincidencias', async () => {
    piiKeyRegistry.clear();
    try {
      await expect(findDniOwners(clientWith([]), 't', ['12345678'])).rejects.toMatchObject({ status: 503 });
    } finally {
      piiKeyRegistry.load(testKeyring());
    }
  });
});

describe('Mismo DNI con CUIL distintos (CP-3665)', () => {
  it('CP-3665 — si las dos personas tienen CUIL y son distintos, la coincidencia por DNI solo advierte', async () => {
    const db = clientWith([row('otra', '27-12345678-0')]);
    const res = await findDniOwners(db, 't', ['12345678'], undefined, '20-12345678-6', true);
    expect(res.blocking).toEqual([]);
    expect(res.warnings).toEqual([expect.objectContaining({ personId: 'otra', field: 'dni', deleted: false })]);
  });

  it('CP-3665 — con el mismo CUIL, o si a alguna de las dos le falta, sigue bloqueando', async () => {
    const same = await findDniOwners(clientWith([row('a', '20123456786')]), 't', ['12345678'], undefined, '20-12345678-6', true);
    expect(same.blocking).toHaveLength(1);
    expect(same.warnings).toEqual([]);
    const noOwn = await findDniOwners(clientWith([row('a', '27123456780')]), 't', ['12345678'], undefined, null, true);
    expect(noOwn.blocking).toHaveLength(1);
    const noOther = await findDniOwners(clientWith([row('a', null)]), 't', ['12345678'], undefined, '20-12345678-6', true);
    expect(noOther.blocking).toHaveLength(1);
  });

  it('CP-3665 — al dar de alta, el DNI de otra con CUIL distinto no lanza 409 y devuelve la advertencia para confirmarla', async () => {
    const db = clientWith([row('otra', '27123456780')]);
    const warnings = await assertDniAvailable(db, 't', { dni: '12345678', cuit: '20-12345678-6' }, undefined, undefined, true);
    expect(warnings).toEqual([expect.objectContaining({ personId: 'otra', field: 'dni' })]);
    await expect(
      assertDniAvailable(clientWith([row('x', '20123456786')]), 't', { dni: '12345678', cuit: '20-12345678-6' }, undefined, undefined, true),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('CP-3668 — a quien no lee documentos el DNI repetido bloquea aunque los CUIL difieran: no hay advertencia que confirmar por id', async () => {
    const db = clientWith([row('otra', '27123456780')]);
    const res = await findDniOwners(db, 't', ['12345678'], undefined, '20-12345678-6', false);
    expect(res.warnings).toEqual([]);
    expect(res.blocking).toEqual([expect.objectContaining({ personId: 'otra' })]);
    await expect(assertDniAvailable(db, 't', { dni: '12345678', cuit: '20-12345678-6' })).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('DNI escrito de otra forma (CP-3940)', () => {
  it('CP-3940 — guiones, puntos, espacios y el prefijo «DNI» dan la misma clave que el número solo', () => {
    const plain = identityDniKeys({ dni: '12345678' });
    for (const v of ['12-345-678', '12.345.678', ' 12 345 678 ', 'DNI 12.345.678', 'dni: 12345678', 'DNI-12-345-678', '１２３４５６７８']) {
      expect(identityDniKeys({ dni: v })).toEqual(plain);
    }
  });

  it('CP-3940 — un guion con un solo carácter al final es el verificador de un documento extranjero, no un DNI', () => {
    expect(identityDniKeys({ dni: '1234567-8' })).toEqual(['T:12345678']);
    expect(identityDniKeys({ dni: '1234567-8' })).not.toEqual(identityDniKeys({ dni: '12345678' }));
  });
});

describe('Documentos con letras y umbral del DNI (CP-3666, CP-3667)', () => {
  it('CP-3666 — un documento con letras se compara completo, sin espacios, puntos ni guiones', () => {
    expect(identityDniKeys({ dni: 'AAB123456' })).not.toEqual(identityDniKeys({ dni: 'AAC123456' }));
    expect(identityDniKeys({ dni: 'AAB 123.456' })).toEqual(identityDniKeys({ dni: 'aab-123456' }));
    expect(identityDniKeys({ dni: 'AAB123456' })).toHaveLength(1);
    // El número de un pasaporte no se confunde con un DNI.
    expect(identityDniKeys({ dni: 'AAB1234567' })).not.toEqual(identityDniKeys({ dni: '1234567' }));
  });

  it('CP-3666 — una CI uruguaya con verificador (1.234.567-8) no choca con el DNI argentino 12345678', () => {
    expect(identityDniKeys({ dni: '1.234.567-8' })).not.toEqual(identityDniKeys({ dni: '12345678' }));
    expect(identityDniKeys({ dni: '1.234.567-8' })).toEqual(identityDniKeys({ dni: '1234567-8' }));
  });

  it('CP-3667 — el DNI numérico cuenta con 7 u 8 dígitos, igual que la calidad de datos; con 6 no se compara', () => {
    expect(identityDniKeys({ dni: '123456' })).toEqual([]);
    expect(identityDniKeys({ dni: '1.234.567' })).toEqual(['1234567']);
    expect(identityDniKeys({ dni: '123456789' })).toEqual([]);
  });
});
