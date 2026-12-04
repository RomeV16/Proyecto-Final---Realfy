import * as deletedFilter from './deleted-filter.schema';
import { DeletedFilterSchema } from './deleted-filter.schema';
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

  it('CP-4883 — el isActive anterior ya no se traduce: se ignora y no cambia el valor por defecto', () => {
    for (const schema of [PersonFilterSchema, PropertyFilterSchema, LeadFilterSchema]) {
      for (const isActive of ['all', 'false', false, 'true']) {
        const parsed = schema.parse({ isActive }) as Record<string, unknown>;
        expect(parsed.deleted).toBe('exclude');
        expect(parsed).not.toHaveProperty('isActive');
      }
    }
    expect(PersonFilterSchema.parse({ isActive: 'all', deleted: 'only' }).deleted).toBe('only');
  });

  it('CP-4883 — el módulo ya no exporta la equivalencia con el parámetro anterior', () => {
    expect(Object.keys(deletedFilter).sort()).toEqual(['DELETED_FILTERS', 'DeletedFilterSchema']);
  });

  it('en proveedores isActive sigue siendo la pausa del perfil y deleted es aparte', () => {
    expect(ProviderFilterSchema.parse({})).toMatchObject({ deleted: 'exclude' });
    expect(ProviderFilterSchema.parse({}).isActive).toBeUndefined();
    expect(ProviderFilterSchema.parse({ isActive: 'false' })).toMatchObject({ isActive: false, deleted: 'exclude' });
    expect(ProviderFilterSchema.parse({ deleted: 'only' }).deleted).toBe('only');
  });
});
