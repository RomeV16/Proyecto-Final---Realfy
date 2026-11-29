import { ContractFilterSchema } from './contract.schema';
import { OwnerBalancesFilterSchema } from './owner-account.schema';
import { PersonFilterSchema } from './person.schema';
import { PropertyFilterSchema } from './property.schema';
import { PersonRole } from '../enums';

describe('filtros de selección múltiple', () => {
  it('acepta un valor único, repetido o separado por comas, sin repetidos ni vacíos', () => {
    expect(PersonFilterSchema.parse({ role: 'Propietario' }).role).toEqual(['Propietario']);
    expect(PersonFilterSchema.parse({ role: ['Propietario', 'Garante'] }).role).toEqual(['Propietario', 'Garante']);
    expect(PersonFilterSchema.parse({ role: 'Propietario, Garante,,Propietario' }).role).toEqual([
      PersonRole.Propietario,
      PersonRole.Garante,
    ]);
    expect(PersonFilterSchema.parse({ role: ['Propietario,Garante', 'Lead'] }).role).toEqual(['Propietario', 'Garante', 'Lead']);
  });

  it('sin valor o con valor vacío no filtra, y un valor que no existe se rechaza', () => {
    expect(PersonFilterSchema.parse({}).role).toBeUndefined();
    expect(PersonFilterSchema.parse({ role: '' }).role).toBeUndefined();
    expect(PersonFilterSchema.parse({ role: null }).role).toBeUndefined();
    expect(PersonFilterSchema.safeParse({ role: 'Inventado' }).success).toBe(false);
    expect(PersonFilterSchema.safeParse({ role: 'Propietario,Inventado' }).success).toBe(false);
  });

  it('propiedades y contratos admiten varias opciones y contratos tiene búsqueda y orden', () => {
    expect(PropertyFilterSchema.parse({ type: 'Casa,Departamento', state: 'Disponible' })).toMatchObject({
      type: ['Casa', 'Departamento'],
      state: ['Disponible'],
    });
    expect(ContractFilterSchema.parse({ status: ['Activo', 'Vencido'], adjustmentType: 'IPC', search: '  ana ' })).toMatchObject({
      status: ['Activo', 'Vencido'],
      adjustmentType: ['IPC'],
      search: 'ana',
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    expect(ContractFilterSchema.safeParse({ sortBy: 'rentAmount' }).success).toBe(false);
  });

  it('saldos de propietarios: orden por nombre y 20 por página por defecto', () => {
    expect(OwnerBalancesFilterSchema.parse({})).toEqual({ sortBy: 'name', page: 1, limit: 20 });
    expect(OwnerBalancesFilterSchema.parse({ currency: 'USD', search: ' ana ', page: '2' })).toMatchObject({
      currency: 'USD',
      search: 'ana',
      page: 2,
    });
  });
});
