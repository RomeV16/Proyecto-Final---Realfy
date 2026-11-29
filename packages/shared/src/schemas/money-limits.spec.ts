import { CreatePropertySchema, UpdatePropertySchema, PropertyOperationInputSchema } from './property.schema';
import { CreateValuationSchema } from './valuation.schema';
import { PropertyImportRowSchema } from './import-row.schema';
import { createPropertyFormSchema } from './property.form';
import { PropertyType, PropertyOperationType, ValuationMethod } from '../enums';

const MAX = 9999999999999.99;
const TOO_BIG = 10000000000000;

describe('CP-2468: importes que entran en la columna Decimal(15, 2)', () => {
  const property = { title: 'Casa', type: PropertyType.Casa };

  it('el precio de una propiedad llega hasta 13 enteros y 2 decimales y no más (alta y edición)', () => {
    expect(CreatePropertySchema.safeParse({ ...property, price: MAX }).success).toBe(true);
    expect(CreatePropertySchema.safeParse({ ...property, price: TOO_BIG }).success).toBe(false);
    expect(UpdatePropertySchema.safeParse({ price: MAX }).success).toBe(true);
    expect(UpdatePropertySchema.safeParse({ price: TOO_BIG }).success).toBe(false);
  });

  it('el precio de una operación y el valor de una tasación tienen el mismo tope', () => {
    const op = { operationType: PropertyOperationType.Venta };
    expect(PropertyOperationInputSchema.safeParse({ ...op, price: MAX }).success).toBe(true);
    expect(PropertyOperationInputSchema.safeParse({ ...op, price: TOO_BIG }).success).toBe(false);
    const valuation = {
      propertyId: '11111111-1111-4111-8111-111111111111',
      valuationDate: '2026-11-01',
      method: ValuationMethod.Comparativo,
    };
    expect(CreateValuationSchema.safeParse({ ...valuation, value: MAX }).success).toBe(true);
    expect(CreateValuationSchema.safeParse({ ...valuation, value: TOO_BIG }).success).toBe(false);
  });

  it('el formulario rechaza más de 13 cifras enteras en el precio', () => {
    const schema = createPropertyFormSchema('es');
    const base = { title: 'Casa', type: PropertyType.Casa, currency: 'ARS', amenities: [] };
    expect(schema.safeParse({ ...base, price: '9.999.999.999.999,99' }).success).toBe(true);
    const bad = schema.safeParse({ ...base, price: '10.000.000.000.000' });
    expect(bad.success).toBe(false);
  });
});

describe('CP-2469: el importador trata el precio como el formulario', () => {
  const row = { title: 'Casa', type: PropertyType.Casa };

  it('un precio 0 se rechaza y un precio vacío es «sin precio»', () => {
    expect(PropertyImportRowSchema.safeParse({ ...row, price: '0' }).success).toBe(false);
    const empty = PropertyImportRowSchema.safeParse({ ...row, price: '' });
    expect(empty.success).toBe(true);
    expect(PropertyImportRowSchema.safeParse({ ...row, price: '150000' }).success).toBe(true);
  });

  it('un precio fuera de la columna se rechaza', () => {
    expect(PropertyImportRowSchema.safeParse({ ...row, price: String(TOO_BIG) }).success).toBe(false);
  });
});
