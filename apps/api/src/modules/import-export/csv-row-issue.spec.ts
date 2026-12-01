import { PersonImportRowSchema, PropertyImportRowSchema } from '@realfy/shared';
import { csvRowError } from './csv-row-issue';

/** CP-4166: cada problema de una celda del CSV sale con un código estable y los datos para traducirlo. */
function errorsOf(schema: typeof PersonImportRowSchema | typeof PropertyImportRowSchema, row: Record<string, unknown>) {
  const result = schema.safeParse(row);
  if (result.success) return [];
  return result.error.issues.map((issue) => csvRowError(2, issue, undefined));
}

describe('csvRowError (CP-4166)', () => {
  it('un dato obligatorio que falta o viene vacío es CSV_REQUIRED', () => {
    const errors = errorsOf(PersonImportRowSchema, { firstName: '', lastName: undefined });
    expect(errors.find((e) => e.field === 'firstName')).toMatchObject({ code: 'CSV_REQUIRED', row: 2, message: 'First name is required' });
    expect(errors.find((e) => e.field === 'lastName')).toMatchObject({ code: 'CSV_REQUIRED' });
  });

  it('un texto demasiado largo trae el máximo', () => {
    const errors = errorsOf(PersonImportRowSchema, { firstName: 'Ana', lastName: 'x'.repeat(201) });
    expect(errors).toEqual([expect.objectContaining({ field: 'lastName', code: 'CSV_TOO_LONG', params: { max: 200 } })]);
  });

  it('un correo inválido y un CBU inválido tienen su código', () => {
    const errors = errorsOf(PersonImportRowSchema, { firstName: 'Ana', lastName: 'Paz', email: 'no-es-correo', cbu: '123' });
    expect(errors.map((e) => String(e.code)).sort((a, b) => a.localeCompare(b))).toEqual(['CSV_INVALID_CBU', 'CSV_INVALID_EMAIL']);
  });

  it('un número que no lo es, uno negativo y una opción que no existe', () => {
    const errors = errorsOf(PropertyImportRowSchema, { title: 'Casa', rooms: 'muchos', bedrooms: -1, type: 'Castillo' });
    const code = (field: string) => errors.find((e) => e.field === field);
    expect(code('rooms')).toMatchObject({ code: 'CSV_INVALID_NUMBER' });
    expect(code('bedrooms')).toMatchObject({ code: 'CSV_TOO_SMALL', params: { min: 0 } });
    expect(code('type')).toMatchObject({ code: 'CSV_INVALID_OPTION' });
    expect(String(code('type')?.params?.options)).toContain('Departamento');
  });
});
