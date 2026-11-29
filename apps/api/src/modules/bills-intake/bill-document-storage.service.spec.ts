import { BadRequestException } from '@nestjs/common';
import { BillDocumentStorage } from './bill-document-storage.service';

describe('BillDocumentStorage.put', () => {
  const s3 = { upload: jest.fn() };
  const storage = new BillDocumentStorage(s3 as any);

  beforeEach(() => s3.upload.mockReset());

  it('CP-1648 — rechaza lo que no es un PDF por contenido, sin subir nada', async () => {
    for (const content of [Buffer.from('<html></html>'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), Buffer.alloc(0)]) {
      await expect(storage.put('bill-documents/t-1/abc.pdf', content)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(s3.upload).not.toHaveBeenCalled();
  });

  it('CP-1648 — sube un PDF para descargar, con nombre de archivo fijo', async () => {
    await storage.put('bill-documents/t-1/abc.pdf', Buffer.from('%PDF-1.4\n'));
    expect(s3.upload).toHaveBeenCalledWith('bill-documents/t-1/abc.pdf', expect.any(Buffer), 'application/pdf', {
      contentDisposition: 'attachment; filename="boleta.pdf"',
    });
  });
});
