import * as shared from './index';
import { isValidCuit } from './cuit';
import { CreatePersonSchema } from './schemas/person.schema';
import { UpdateTenantSchema } from './schemas/tenant.schema';

/**
 * CP-2997: una sola regla del dígito verificador del CUIT/CUIL. Se pesan los diez primeros dígitos con 5, 4, 3, 2,
 * 7, 6, 5, 4, 3 y 2 y se toma el resto de dividir por 11: resto 0, verificador 0; resto 1, el número no es válido
 * (ARCA no emite ese número: cambia el prefijo, 20 o 27 a 23 y 30 a 33, y con el prefijo nuevo el resto ya no es 1);
 * cualquier otro resto, 11 menos el resto. Es la más estricta de las dos que había: la otra aceptaba 9 con resto 1.
 */
describe('CUIT/CUIL — una sola regla (CP-2997)', () => {
  it.each([
    ['20-12345678-6', true, 'resto 5'],
    ['20123456786', true, 'sin guiones'],
    ['20.12345678.6', true, 'con puntos'],
    ['20 12345678 6', true, 'con espacios'],
    ['23-00000000-0', true, 'resto 0: verificador 0'],
    ['30-00000000-7', true, 'resto 4'],
    ['33-69345023-9', true, 'prefijo 33 (el 30 con resto 1)'],
    ['20-12345678-7', false, 'verificador equivocado'],
    ['20-00000001-9', false, 'resto 1 con 9'],
    ['20-00000001-0', false, 'resto 1 con 0'],
    ['20-99999999-9', false, 'resto 1 con 9'],
    ['30-00000004-9', false, 'resto 1 con 9'],
    ['2012345678', false, 'diez dígitos'],
    ['201234567861', false, 'doce dígitos'],
    ['20-1234567a-6', false, 'una letra'],
    ['', false, 'vacío'],
  ])('%s → %s (%s)', (cuit, valid) => {
    expect(isValidCuit(cuit)).toBe(valid);
  });

  it('la persona, la inmobiliaria y el paquete usan la misma función: no queda otro validador', () => {
    expect((shared as Record<string, unknown>).validateCuit).toBeUndefined();
    expect(CreatePersonSchema.safeParse({ firstName: 'A', lastName: 'B', cuit: '20-00000001-9' }).success).toBe(false);
    expect(CreatePersonSchema.safeParse({ firstName: 'A', lastName: 'B', cuit: '20-12345678-6' }).success).toBe(true);
    expect(UpdateTenantSchema.safeParse({ cuit: '30-00000004-9' }).success).toBe(false);
    expect(UpdateTenantSchema.safeParse({ cuit: '30-00000000-7' }).success).toBe(true);
  });
});
