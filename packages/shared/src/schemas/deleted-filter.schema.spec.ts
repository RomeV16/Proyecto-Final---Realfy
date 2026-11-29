import {
  DeletedFilterSchema,
  deletedFromLegacy,
  resolveDeletedFilter,
  withDeletedParam,
} from './deleted-filter.schema';
import { PersonFilterSchema } from './person.schema';
import { PropertyFilterSchema } from './property.schema';
import { LeadFilterSchema } from './lead.schema';
import { ProviderFilterSchema } from './provider.schema';

describe('CP-1730: filtro de eliminados', () => {
  it('sin parámetros solo se lista lo vigente', () => {
    expect(DeletedFilterSchema.parse(undefined)).toBe('exclude');
    for (const schema of [PersonFilterSchema, PropertyFilterSchema, LeadFilterSchema]) {
      const parsed = schema.parse({}) as Record<string, unknown>;
      expect(parsed.deleted).toBe('exclude');
      expect(parsed).not.toHaveProperty('isActive');
    }
  });

  it('acepta exclude, include y only, y rechaza otro valor', () => {
    expect(PersonFilterSchema.parse({ deleted: 'include' }).deleted).toBe('include');
    expect(PropertyFilterSchema.parse({ deleted: 'only' }).deleted).toBe('only');
    expect(LeadFilterSchema.parse({ deleted: 'exclude' }).deleted).toBe('exclude');
    expect(PersonFilterSchema.safeParse({ deleted: 'todos' }).success).toBe(false);
  });

  it('el isActive anterior equivale a deleted durante una versión', () => {
    expect(PersonFilterSchema.parse({ isActive: 'all' }).deleted).toBe('include');
    expect(PersonFilterSchema.parse({ isActive: 'false' }).deleted).toBe('only');
    expect(PersonFilterSchema.parse({ isActive: false }).deleted).toBe('only');
    expect(PropertyFilterSchema.parse({ isActive: 'true' }).deleted).toBe('exclude');
    expect(LeadFilterSchema.parse({ isActive: true }).deleted).toBe('exclude');
    expect(PersonFilterSchema.safeParse({ isActive: 'quizas' }).success).toBe(false);
  });

  it('si vienen los dos, manda deleted', () => {
    expect(PersonFilterSchema.parse({ isActive: 'all', deleted: 'only' }).deleted).toBe('only');
    expect(resolveDeletedFilter({ deleted: 'exclude', isActive: false })).toEqual({ deleted: 'exclude' });
  });

  it('la equivalencia ignora lo que no vino', () => {
    expect(deletedFromLegacy(undefined)).toBeUndefined();
    expect(deletedFromLegacy(null)).toBeUndefined();
    expect(deletedFromLegacy('')).toBeUndefined();
  });

  it('la coerción de un controlador traduce isActive y deja el resto', () => {
    expect(withDeletedParam({ page: 2, isActive: 'all' })).toEqual({ page: 2, deleted: 'include' });
    expect(withDeletedParam({ isActive: 'false', deleted: 'include' })).toEqual({ deleted: 'include' });
    expect(withDeletedParam({ search: 'ana' })).toEqual({ search: 'ana' });
    // Un valor que no es del parámetro anterior llega al esquema, que lo rechaza.
    expect(withDeletedParam({ isActive: 'quizas' })).toEqual({ isActive: 'quizas' });
  });

  it('en proveedores isActive sigue siendo la pausa del perfil y deleted es aparte', () => {
    expect(ProviderFilterSchema.parse({})).toMatchObject({ deleted: 'exclude' });
    expect(ProviderFilterSchema.parse({}).isActive).toBeUndefined();
    expect(ProviderFilterSchema.parse({ isActive: 'false' })).toMatchObject({ isActive: false, deleted: 'exclude' });
    expect(ProviderFilterSchema.parse({ deleted: 'only' }).deleted).toBe('only');
  });
});
