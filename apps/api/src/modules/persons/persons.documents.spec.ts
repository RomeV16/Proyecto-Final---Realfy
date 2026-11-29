import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { PersonsService } from './persons.service';
import { MediaService } from '../../common/media/media.service';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('PersonsService.uploadDocument: la clave no depende de lo que manda el usuario', () => {
  function build() {
    const uploads: Array<{ key: string; contentType: string }> = [];
    const created: any[] = [];
    const s3 = {
      upload: jest.fn(async (key: string, _b: Buffer, contentType: string) => void uploads.push({ key, contentType })),
      getObjectUrl: (key: string) => `http://storage.test/realfy-media/${key}`,
    };
    const client = {
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'p-1' }) },
      personDocument: {
        create: jest.fn(async ({ data }: any) => {
          created.push(data);
          return data;
        }),
      },
    };
    const media = new MediaService(s3 as any);
    const service = new PersonsService(
      { client } as any,
      { getTenantId: () => 'tenant-1' } as any,
      media,
      s3 as any,
      {} as any,
    );
    return { service, uploads, created };
  }

  it('CP-1630 — un PDF con nombre `a./properties/x` no produce una clave dentro de la lectura anónima', async () => {
    const { service, uploads, created } = build();
    await service.uploadDocument('p-1', { buffer: PDF, mimetype: 'application/pdf', originalname: 'a./properties/x' });
    expect(uploads).toHaveLength(1);
    expect(uploads[0].key).not.toContain('/properties/');
    expect(uploads[0].key).toMatch(/^tenant-1\/persons\/p-1\/[0-9a-f-]{36}\.pdf$/);
    expect(uploads[0].contentType).toBe('application/pdf');
    expect(created[0].fileName).not.toContain('/');
  });

  it('CP-1631 — la extensión sale del contenido, no del nombre ni del tipo declarado', async () => {
    const { service, uploads, created } = build();
    await service.uploadDocument('p-1', {
      buffer: PDF,
      mimetype: 'image/png',
      originalname: '../../etc/passwd.html',
    });
    expect(uploads[0].key).toMatch(/\.pdf$/);
    expect(uploads[0].key).not.toMatch(/passwd|html|\.\./);
    expect(created[0].mimeType).toBe('application/pdf');
  });

  it('CP-1632 — contenido que no es imagen ni PDF da 400 FILE_TYPE_NOT_ALLOWED y no sube nada', async () => {
    const { service, uploads } = build();
    const err = await service
      .uploadDocument('p-1', { buffer: HTML, mimetype: 'application/pdf', originalname: 'dni.pdf' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ error: 'FILE_TYPE_NOT_ALLOWED' });
    expect(uploads).toHaveLength(0);
  });

  it('CP-1633 — un PNG falso (cabecera sin imagen) da 400 INVALID_IMAGE y no llega al almacenamiento', async () => {
    const { service, uploads } = build();
    const err = await service
      .uploadDocument('p-1', { buffer: PNG, mimetype: 'image/png', originalname: 'x.png' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ error: 'INVALID_IMAGE' });
    expect(uploads).toHaveLength(0);
  });

  it('CP-1634 — una imagen real con nombre malicioso se guarda con claves de ids y como JPEG', async () => {
    const { service, uploads, created } = build();
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
    await service.uploadDocument('p-1', {
      buffer: png,
      mimetype: 'application/pdf',
      originalname: '../properties/../x.pdf',
    });
    expect(uploads).toHaveLength(2);
    for (const u of uploads) {
      expect(u.key).toMatch(/^tenant-1\/persons\/p-1\/[0-9a-f-]{36}\/(original|thumb)\.jpg$/);
      expect(u.key).not.toContain('/properties/');
    }
    expect(created[0].mimeType).toBe('image/jpeg');
    expect(created[0].fileName).toBe('x.pdf');
  });
});
