import { ContractStatus, UpdateContractSchema } from '@realfy/shared';
import {
  CONTRACT_PATCH_FIELDS,
  EDITABLE_FIELDS_BY_STATUS,
  assertFieldsEditable,
} from './contract-editable-fields';

describe('campos editables del contrato por estado (CP-2064)', () => {
  it('todo campo del esquema de edición está clasificado: uno nuevo no queda editable por omisión', () => {
    const schema: any = UpdateContractSchema;
    const shape = schema.shape ?? schema._def.schema?.shape ?? schema._def.schema?._def?.schema?.shape;
    const schemaFields = Object.keys(shape);
    expect(schemaFields.length).toBeGreaterThan(5);
    const unclassified = schemaFields.filter((f) => !(CONTRACT_PATCH_FIELDS as readonly string[]).includes(f));
    expect(unclassified).toEqual([]);
  });

  it('cada estado tiene su lista y un contrato en curso no acepta lo que mueve liquidaciones', () => {
    for (const status of Object.values(ContractStatus)) {
      expect(EDITABLE_FIELDS_BY_STATUS[status]).toBeDefined();
    }
    expect(EDITABLE_FIELDS_BY_STATUS[ContractStatus.Borrador]).toEqual(CONTRACT_PATCH_FIELDS);
    for (const status of [ContractStatus.Activo, ContractStatus.Vencido]) {
      for (const locked of ['propertyId', 'startDate', 'rentAmount', 'rentCurrency', 'adjustmentType', 'liquidationRules']) {
        expect(EDITABLE_FIELDS_BY_STATUS[status]).not.toContain(locked);
      }
    }
    for (const status of [ContractStatus.Rescindido, ContractStatus.Renovado, ContractStatus.Archivado]) {
      expect(EDITABLE_FIELDS_BY_STATUS[status]).toEqual(['status', 'notes']);
    }
  });

  it('un campo bloqueado da 409 con su código según el estado', () => {
    expect(() => assertFieldsEditable('Activo', ['rentAmount'])).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_NOT_DRAFT', fields: ['rentAmount'] }) }),
    );
    expect(() => assertFieldsEditable('Rescindido', ['endDate'])).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ error: 'CONTRACT_CLOSED' }) }),
    );
    expect(() => assertFieldsEditable('Activo', ['notes', 'endDate'])).not.toThrow();
    expect(() => assertFieldsEditable('Borrador', [...CONTRACT_PATCH_FIELDS])).not.toThrow();
  });
});
