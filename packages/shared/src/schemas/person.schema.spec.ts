import { canonicalCuit, cuitDigits, CreatePersonSchema, PERSON_CREATE_ROLES, UpdatePersonSchema } from './person.schema';
import { PersonRole } from '../enums';
import { isValidCuit as validateCuit } from '../cuit';
import { CreateProviderSchema, UpdateProviderSchema } from './provider.schema';
import { PersonImportRowSchema } from './import-row.schema';

const CUIT = '20-12345678-6';
const base = { firstName: 'Ana', lastName: 'Gómez' };

/** Todas las escrituras que el esquema admite de un número: sin guiones, con uno o con dos (13 caracteres como máximo). */
function everyWriting(digits: string): Set<string> {
  const out = new Set<string>([digits]);
  for (let i = 0; i <= digits.length; i++) out.add(`${digits.slice(0, i)}-${digits.slice(i)}`);
  for (let i = 0; i <= digits.length; i++) {
    for (let j = i; j <= digits.length; j++) {
      out.add(`${digits.slice(0, i)}-${digits.slice(i, j)}-${digits.slice(j)}`);
    }
  }
  return out;
}

describe('CUIT en su forma única (CP-1650)', () => {
  it('escribe el mismo número de una sola manera', () => {
    expect(canonicalCuit('20123456786')).toBe(CUIT);
    expect(canonicalCuit('20-12345678-6')).toBe(CUIT);
    expect(canonicalCuit('2-0123456786')).toBe(CUIT);
    expect(canonicalCuit('201234567-86')).toBe(CUIT);
    expect(cuitDigits('20-12345678-6')).toBe('20123456786');
  });

  it('lo que no tiene 11 dígitos queda como vino', () => {
    expect(canonicalCuit(' 2012 ')).toBe('2012');
  });

  it('el alta y la edición de una persona lo guardan en la forma única', () => {
    expect(CreatePersonSchema.parse({ ...base, cuit: '20123456786' }).cuit).toBe(CUIT);
    expect(UpdatePersonSchema.parse({ cuit: '20-123456786' }).cuit).toBe(CUIT);
  });

  it('vacío es sin CUIT, y no mandarlo no lo toca', () => {
    expect(CreatePersonSchema.parse({ ...base, cuit: '' }).cuit).toBeNull();
    expect(CreatePersonSchema.parse({ ...base, cuit: null }).cuit).toBeNull();
    expect('cuit' in UpdatePersonSchema.parse({ firstName: 'Ana' })).toBe(false);
  });

  it('el dígito verificador sigue rigiendo', () => {
    expect(validateCuit('20123456787')).toBe(false);
    expect(CreatePersonSchema.safeParse({ ...base, cuit: '20123456787' }).success).toBe(false);
    expect(PersonImportRowSchema.safeParse({ ...base, cuit: '20123456787' }).success).toBe(false);
  });

  it('CP-1650: valida los mismos dígitos que guarda: con puntos, espacios o guiones', () => {
    for (const w of ['20.12345678.6', ' 20 12345678 6 ', '20-12345678-6', '20123456786']) {
      expect(validateCuit(w)).toBe(true);
      expect(CreatePersonSchema.parse({ ...base, cuit: w }).cuit).toBe(CUIT);
    }
    expect(validateCuit('20.12345678.7')).toBe(false);
    expect(validateCuit('2012345678')).toBe(false);
    expect(CreatePersonSchema.safeParse({ ...base, cuit: 'x'.repeat(21) }).success).toBe(false);
  });

  it('CP-1650: una letra u otro símbolo hace inválido el CUIT y no se normaliza', () => {
    for (const w of ['20a123456786', '20-12345678-6x', '20/12345678/6', '20_12345678_6', '20,12345678,6', '２０123456786', '20+12345678-6']) {
      expect(validateCuit(w)).toBe(false);
      expect(CreatePersonSchema.safeParse({ ...base, cuit: w }).success).toBe(false);
      expect(PersonImportRowSchema.safeParse({ ...base, cuit: w }).success).toBe(false);
      expect(canonicalCuit(w)).toBe(w.trim());
    }
  });

  it('la importación lo guarda en la forma única', () => {
    expect(PersonImportRowSchema.parse({ ...base, cuit: '20123456786' }).cuit).toBe(CUIT);
  });

  it('el esquema admite 91 escrituras de un mismo número y todas dan la misma forma', () => {
    const writings = [...everyWriting('20123456786')].filter((w) => w.length <= 13);
    expect(writings).toHaveLength(91);
    for (const w of writings) {
      expect(validateCuit(w)).toBe(true);
      expect(CreatePersonSchema.parse({ ...base, cuit: w }).cuit).toBe(CUIT);
    }
  });
});

describe('Proveedor: persona más perfil (CP-1651)', () => {
  const alta = { ...base, rubros: ['Plomería'], coverageZones: ['CABA'] };

  it('valida la persona con las reglas de POST /persons', () => {
    expect(CreateProviderSchema.safeParse({ ...alta, cuit: '20123456787' }).success).toBe(false);
    expect(CreateProviderSchema.safeParse({ ...alta, email: 'no-es-un-correo' }).success).toBe(false);
    expect(CreateProviderSchema.parse({ ...alta, cuit: '20123456786' }).cuit).toBe(CUIT);
  });

  it('el perfil exige rubros y zonas', () => {
    expect(CreateProviderSchema.safeParse({ ...base, rubros: [], coverageZones: ['CABA'] }).success).toBe(false);
    expect(CreateProviderSchema.safeParse({ ...base, rubros: ['Gas'] }).success).toBe(false);
  });

  it('rechaza campos que no son suyos y relaciones anidadas', () => {
    for (const extra of [
      { id: '1' },
      { tenantId: 'otra' },
      { isActive: false, portalCredential: { create: { passwordHash: 'x' } } },
      { roles: { create: [{ role: 'Propietario' }] } },
      { bankAccounts: { create: [] } },
    ]) {
      expect(CreateProviderSchema.safeParse({ ...alta, ...extra }).success).toBe(false);
    }
    expect(UpdateProviderSchema.safeParse({ portalCredential: { create: {} } }).success).toBe(false);
    expect(UpdateProviderSchema.safeParse({ tenantId: 'otra' }).success).toBe(false);
  });

  it('la edición acepta una parte y deja pasar `isActive` del perfil', () => {
    expect(UpdateProviderSchema.parse({ lastName: 'Pérez' })).toEqual({ lastName: 'Pérez' });
    expect(UpdateProviderSchema.parse({ isActive: 'false' }).isActive).toBe(false);
    expect(UpdateProviderSchema.safeParse({ cuit: '20123456787' }).success).toBe(false);
    expect(UpdateProviderSchema.safeParse({ rubros: [] }).success).toBe(false);
  });
});

describe('Roles en el alta de una persona (CP-3640)', () => {
  it('CP-3640 — el alta acepta varios roles de persona, sin repetidos; los que tienen su propia pantalla también pasan el esquema', () => {
    expect(PERSON_CREATE_ROLES).toEqual([
      PersonRole.Propietario,
      PersonRole.Inquilino,
      PersonRole.Garante,
      PersonRole.Comprador,
      PersonRole.Apoderado,
    ]);
    expect(CreatePersonSchema.parse({ ...base, roles: [PersonRole.Propietario, PersonRole.Garante] }).roles).toEqual([
      PersonRole.Propietario,
      PersonRole.Garante,
    ]);
    expect(CreatePersonSchema.parse(base).roles).toBeUndefined();
    expect(CreatePersonSchema.safeParse({ ...base, roles: [PersonRole.Inquilino, PersonRole.Inquilino] }).success).toBe(false);
    expect(CreatePersonSchema.safeParse({ ...base, roles: ['Usuario'] }).success).toBe(false);
    // Proveedor e interesado no se rechazan en el esquema: la API responde con su propio código (ROLE_REQUIRES_OWN_FLOW).
    expect(CreatePersonSchema.safeParse({ ...base, roles: [PersonRole.Proveedor] }).success).toBe(true);
  });

  it('CP-3640 — la edición no cambia roles: `roles` no es un campo de la ficha', () => {
    expect(UpdatePersonSchema.parse({ firstName: 'Ana', roles: [PersonRole.Inquilino] })).toEqual({ firstName: 'Ana' });
  });
});
