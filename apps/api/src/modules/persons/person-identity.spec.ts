import { ConflictException } from '@nestjs/common';
import { assertAcknowledged, contactKeys, identityDniKeys, type PersonMatch } from './person-identity';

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
