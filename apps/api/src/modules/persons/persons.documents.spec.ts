import { PersonsService } from './persons.service';

describe('PersonsService.deleteDocument: eliminación lógica de un documento anterior al almacén', () => {
  const PREFIX = 'http://storage.test/realfy-media/';
  function build(doc: any) {
    const s3 = { delete: jest.fn(), keyFromObjectUrl: jest.fn() };
    const personDocument = {
      findFirst: jest.fn().mockResolvedValue(doc),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn(),
    };
    const client: any = {
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'p-1', deletedAt: null }) },
      personDocument,
      $transaction: jest.fn(async (fn: any) => fn({ personDocument })),
    };
    const files = { remove: jest.fn() };
    const service = new PersonsService(
      { client } as any,
      { getTenantId: () => 't-1', getUserId: () => 'u-1' } as any,
      {} as any,
      files as any,
    );
    return { service, s3, personDocument, files };
  }

  it('CP-4730 — un documento con solo su URL se marca eliminado por quien lo quitó y no toca el almacenamiento', async () => {
    const doc = { id: 'd-1', mimeType: 'application/pdf', fileName: 'x', fileId: null, url: `${PREFIX}t-1/persons/p-1/d-1.pdf` };
    const { service, s3, personDocument, files } = build(doc);
    await expect(service.deleteDocument('p-1', 'd-1')).resolves.toEqual({ deleted: true });
    expect(personDocument.update).toHaveBeenCalledWith({
      where: { id: 'd-1' },
      data: expect.objectContaining({ deletedAt: expect.any(Date), deletedById: 'u-1' }),
    });
    expect(personDocument.delete).not.toHaveBeenCalled();
    expect(s3.delete).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('CP-4731 — un documento inexistente responde DOCUMENT_NOT_FOUND y no escribe', async () => {
    const { service, personDocument } = build(null);
    await expect(service.deleteDocument('p-1', 'd-1')).rejects.toMatchObject({ response: { error: 'DOCUMENT_NOT_FOUND' } });
    expect(personDocument.update).not.toHaveBeenCalled();
  });
});
