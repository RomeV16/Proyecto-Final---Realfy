import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { MediaService, MAX_INPUT_PIXELS, IMAGE_DECODE_CONCURRENCY } from './media.service';
import { DOCUMENT_IMAGE_FILE_TYPES } from './file-signature';

describe('MediaService.processImage', () => {
  const upload = jest.fn();
  const service = new MediaService({ upload, getObjectUrl: (k: string) => `http://s/${k}` } as any);
  const base = { create: { width: 40, height: 20, channels: 3 as const, background: '#336699' } };

  beforeEach(() => upload.mockReset());

  it('CP-1634 — recodifica a JPEG con miniatura, sin subir nada', async () => {
    const png = await sharp(base).png().toBuffer();
    const out = await service.processImage({ buffer: png });
    expect(out.width).toBe(40);
    expect(out.height).toBe(20);
    expect((await sharp(out.original).metadata()).format).toBe('jpeg');
    expect((await sharp(out.thumbnail).metadata()).format).toBe('jpeg');
    expect(upload).not.toHaveBeenCalled();
  });

  it('CP-1634 — respeta la orientación EXIF y descarta los metadatos', async () => {
    const jpeg = await sharp(base).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const out = await service.processImage({ buffer: jpeg });
    expect(out.width).toBe(20);
    expect(out.height).toBe(40);
    expect((await sharp(out.original).metadata()).exif).toBeUndefined();
  });

  it('CP-1635 — GIF, AVIF y TIFF entran como imágenes; en documentos de persona, TIFF sí y GIF no', async () => {
    for (const make of [
      () => sharp(base).gif().toBuffer(),
      () => sharp(base).tiff().toBuffer(),
      () => sharp(base).avif().toBuffer(),
    ]) {
      const out = await service.processImage({ buffer: await make() });
      expect(out.width).toBe(40);
    }
    await expect(
      service.processImage({ buffer: await sharp(base).tiff().toBuffer() }, DOCUMENT_IMAGE_FILE_TYPES),
    ).resolves.toBeDefined();
    await expect(
      service.processImage({ buffer: await sharp(base).gif().toBuffer() }, DOCUMENT_IMAGE_FILE_TYPES),
    ).rejects.toMatchObject({ response: { error: 'FILE_TYPE_NOT_ALLOWED' } });
  });

  it('CP-1633 — una imagen con más píxeles que el tope da 400 IMAGE_TOO_LARGE', async () => {
    // Un PNG liso de 8000 x 6000 (48 millones de píxeles) pesa pocos KB
    const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: '#000' } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(8000 * 6000).toBeGreaterThan(MAX_INPUT_PIXELS);
    const err = await service.processImage({ buffer: huge }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ error: 'IMAGE_TOO_LARGE' });
  });

  it('CP-1633 — una imagen con firma válida y datos corruptos da 400 INVALID_IMAGE', async () => {
    const png = await sharp(base).png().toBuffer();
    const corrupt = Buffer.concat([png.subarray(0, 40), Buffer.from('corrupto')]);
    const err = await service.processImage({ buffer: corrupt }).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ error: 'INVALID_IMAGE' });
  });

  it('CP-1632 — vacío, HEIC y PDF se rechazan con su código', async () => {
    await expect(service.processImage({ buffer: Buffer.alloc(0) })).rejects.toMatchObject({
      response: { error: 'EMPTY_FILE' },
    });
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(12)]);
    await expect(service.processImage({ buffer: heic })).rejects.toMatchObject({
      response: { error: 'HEIC_NOT_SUPPORTED' },
    });
    await expect(service.processImage({ buffer: Buffer.from('%PDF-1.4') })).rejects.toMatchObject({
      response: { error: 'FILE_TYPE_NOT_ALLOWED' },
    });
  });

  it('CP-1634 — uploadProcessed sube original y miniatura con claves derivadas del prefijo', async () => {
    const out = await service.processImage({ buffer: await sharp(base).png().toBuffer() });
    const media = await service.uploadProcessed(out, 't/persons/p/d');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(media.originalKey).toBe('t/persons/p/d/original.jpg');
    expect(media.thumbnailUrl).toBe('http://s/t/persons/p/d/thumb.jpg');
  });
});

describe('MediaService.processImage: concurrencia', () => {
  it('CP-3934 a lo sumo dos decodificaciones a la vez; el resto espera su turno y todas terminan', async () => {
    const service = new MediaService({} as never);
    const slots = (service as unknown as { decodeSlots: { run: <T>(task: () => Promise<T>) => Promise<T> } }).decodeSlots;
    const run = slots.run.bind(slots);
    let active = 0;
    let peak = 0;
    slots.run = (task) =>
      run(async () => {
        active++;
        peak = Math.max(peak, active);
        try {
          return await task();
        } finally {
          active--;
        }
      });
    const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#336699' } }).png().toBuffer();
    const results = await Promise.all(Array.from({ length: 8 }, () => service.processImage({ buffer: png })));
    expect(results).toHaveLength(8);
    expect(peak).toBe(IMAGE_DECODE_CONCURRENCY);
  });
});
