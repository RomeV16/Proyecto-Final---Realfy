import { BillDocumentStorage } from './bill-document-storage.service';

describe('BillDocumentStorage (documentos anteriores al almacén cifrado)', () => {
  it('CP-3968 — solo da un enlace temporal de lectura de 10 minutos; ya no escribe en el almacenamiento', async () => {
    const s3 = { getPresignedUrl: jest.fn().mockResolvedValue('https://almacenamiento.example/firmado'), upload: jest.fn() };
    const storage = new BillDocumentStorage(s3 as any);
    await expect(storage.urlFor('bill-documents/t-1/abc.pdf')).resolves.toBe('https://almacenamiento.example/firmado');
    expect(s3.getPresignedUrl).toHaveBeenCalledWith('bill-documents/t-1/abc.pdf', 600);
    expect((storage as unknown as { put?: unknown }).put).toBeUndefined();
    expect(s3.upload).not.toHaveBeenCalled();
  });
});
