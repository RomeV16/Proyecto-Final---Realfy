import { PersonDocumentKind, PortalAudience } from '../enums';
import { UpdatePersonDocumentSchema, UploadPersonDocumentSchema } from './person.schema';

describe('UploadPersonDocumentSchema', () => {
  it('CP-4331 — el tipo es obligatorio y de la lista; sharedWith llega como texto separado por comas y sin repetidos', () => {
    expect(UploadPersonDocumentSchema.safeParse({}).success).toBe(false);
    expect(UploadPersonDocumentSchema.safeParse({ kind: 'Dni' }).success).toBe(false);
    for (const kind of Object.values(PersonDocumentKind)) expect(UploadPersonDocumentSchema.safeParse({ kind }).success).toBe(true);
    expect(UploadPersonDocumentSchema.parse({ kind: 'Otro' }).sharedWith).toEqual([]);
    expect(UploadPersonDocumentSchema.parse({ kind: 'Otro', sharedWith: '' }).sharedWith).toEqual([]);
    expect(UploadPersonDocumentSchema.parse({ kind: 'Otro', sharedWith: 'Inquilino, Propietario,Inquilino' }).sharedWith).toEqual([
      PortalAudience.Inquilino,
      PortalAudience.Propietario,
    ]);
    expect(UploadPersonDocumentSchema.safeParse({ kind: 'Otro', sharedWith: 'Vecino' }).success).toBe(false);
  });
});

describe('UpdatePersonDocumentSchema', () => {
  it('CP-4337 — pide al menos un campo y rechaza campos desconocidos y valores fuera de la lista', () => {
    expect(UpdatePersonDocumentSchema.safeParse({}).success).toBe(false);
    expect(UpdatePersonDocumentSchema.safeParse({ fileName: 'x.pdf' }).success).toBe(false);
    expect(UpdatePersonDocumentSchema.safeParse({ kind: 'Garantia' }).success).toBe(true);
    expect(UpdatePersonDocumentSchema.safeParse({ sharedWith: [] }).success).toBe(true);
    expect(UpdatePersonDocumentSchema.safeParse({ sharedWith: ['Vecino'] }).success).toBe(false);
  });
});
