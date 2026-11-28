import { ActiveFilterSchema } from './active-filter.schema';
import { PersonFilterSchema } from './person.schema';
import { PropertyFilterSchema } from './property.schema';
import { LeadFilterSchema } from './lead.schema';
import { ProviderFilterSchema } from './provider.schema';

describe('ActiveFilterSchema', () => {
  it('sin el parámetro solo se listan los activos', () => {
    expect(ActiveFilterSchema.parse(undefined)).toBe(true);
    expect(PersonFilterSchema.parse({}).isActive).toBe(true);
    expect(PropertyFilterSchema.parse({}).isActive).toBe(true);
    expect(LeadFilterSchema.parse({}).isActive).toBe(true);
  });

  it('acepta booleanos y los textos true, false y all', () => {
    expect(ActiveFilterSchema.parse(false)).toBe(false);
    expect(ActiveFilterSchema.parse('true')).toBe(true);
    expect(ActiveFilterSchema.parse('false')).toBe(false);
    expect(ActiveFilterSchema.parse('all')).toBe('all');
    expect(PersonFilterSchema.parse({ isActive: 'all' }).isActive).toBe('all');
  });

  it('rechaza cualquier otro valor', () => {
    expect(ActiveFilterSchema.safeParse('quizas').success).toBe(false);
  });

  it('en proveedores isActive es opcional y se refiere al perfil', () => {
    expect(ProviderFilterSchema.parse({}).isActive).toBeUndefined();
    expect(ProviderFilterSchema.parse({ isActive: 'false' }).isActive).toBe(false);
    expect(ProviderFilterSchema.parse({ isActive: 'true' }).isActive).toBe(true);
  });
});
