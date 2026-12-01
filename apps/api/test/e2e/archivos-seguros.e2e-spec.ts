import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { PropertyType } from '@realfy/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { S3Service } from '../../src/common/media/s3.service';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, testObjectStorage } from '../helpers/test-utils';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

/** Nombres que intentan meter segmentos en la clave. */
const MALICIOUS_NAMES = ['a./properties/x', '../../properties/y.jpg', 'x/properties/z.pdf', '..\\properties\\w.png'];

/**
 * Claves de los objetos: ninguna lleva texto del usuario (nombre, tipo declarado) y el tipo
 * sale del contenido. El almacenamiento es el cliente real de S3Service con `send`
 * reemplazado: la validación de claves que corre es la de producción.
 */
describe('Archivos subidos: claves seguras (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let send: jest.SpyInstance;
  let png: Buffer;
  let jpeg: Buffer;
  let webp: Buffer;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    const s3 = app.get(S3Service) as any;
    send = jest.spyOn(s3.client, 'send').mockResolvedValue({});
    const base = { create: { width: 16, height: 16, channels: 3 as const, background: '#336699' } };
    png = await sharp(base).png().toBuffer();
    jpeg = await sharp(base).jpeg().toBuffer();
    webp = await sharp(base).webp().toBuffer();
  });

  afterAll(async () => {
    send.mockRestore();
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    send.mockClear();
  });

  const keys = (): string[] =>
    send.mock.calls.map((c) => c[0]?.input?.Key).filter((k): k is string => typeof k === 'string');

  /** Claves de los objetos privados (cifrados) guardados desde que había `since` objetos. */
  const privateKeys = (since: number): string[] =>
    [...testObjectStorage.objects.keys()].slice(since).map((k) => k.replace(/^private:/, ''));
  const privateCount = (): number => testObjectStorage.objects.size;

  async function setup(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    const auth = { Authorization: `Bearer ${admin.accessToken}` };
    const person = (
      await request(app.getHttpServer())
        .post('/api/persons')
        .set(auth)
        .send({ firstName: 'Juan', lastName: 'Pérez', email: `juan@${tag}.test` })
        .expect(201)
    ).body;
    const property = (
      await request(app.getHttpServer())
        .post('/api/properties')
        .set(auth)
        .send({
          title: 'Depto',
          type: PropertyType.Departamento,
          street: 'Av. Santa Fe',
          number: '1234',
          city: 'Buenos Aires',
          province: 'CABA',
          area: 50,
          rooms: 2,
          bedrooms: 1,
          bathrooms: 1,
          price: 1000,
          currency: 'USD',
        })
        .expect(201)
    ).body;
    const ticket = (
      await request(app.getHttpServer())
        .post('/api/tickets')
        .set(auth)
        .send({ propertyId: property.id, title: 'Pérdida', priority: 'Media' })
        .expect(201)
    ).body;
    return { auth, tenantId: admin.user.tenantId as string, person, property, ticket };
  }

  const attach = (req: request.Test, content: Buffer, filename: string, contentType: string) =>
    req.attach('file', content, { filename, contentType });

  describe('POST /properties/:id/media', () => {
    it('CP-1644 — con nombres maliciosos la clave del almacén es v1/<inmobiliaria>/<archivo>, sin nada del nombre', async () => {
      const s = await setup('media-nombres');
      for (const name of MALICIOUS_NAMES) {
        testObjectStorage.objects.clear();
        await attach(
          request(app.getHttpServer()).post(`/api/properties/${s.property.id}/media`).set(s.auth),
          png,
          name,
          'image/png',
        ).expect(201);
        const stored = [...testObjectStorage.objects.keys()];
        expect(stored).toHaveLength(2);
        for (const key of stored) {
          expect(key).toMatch(new RegExp(`^private:v1/${s.tenantId}/${UUID}$`));
        }
      }
    });

    it('CP-1635 — GIF, TIFF y AVIF ya no se aceptan como foto: el almacén admite JPEG, PNG y WebP (ADR-0024) y no guarda nada', async () => {
      const s = await setup('media-formatos');
      const base = { create: { width: 16, height: 16, channels: 3 as const, background: '#336699' } };
      testObjectStorage.objects.clear();
      for (const content of [await sharp(base).gif().toBuffer(), await sharp(base).tiff().toBuffer(), await sharp(base).avif().toBuffer()]) {
        const res = await attach(
          request(app.getHttpServer()).post(`/api/properties/${s.property.id}/media`).set(s.auth),
          content,
          'foto.bin',
          'image/gif',
        ).expect(400);
        expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      }
      expect(testObjectStorage.objects.size).toBe(0);
    });

    it('CP-1645 — un PDF, un SVG o HTML declarados como imagen dan 400 y no suben nada', async () => {
      const s = await setup('media-tipos');
      for (const content of [PDF, SVG, HTML]) {
        const res = await attach(
          request(app.getHttpServer()).post(`/api/properties/${s.property.id}/media`).set(s.auth),
          content,
          'foto.jpg',
          'image/jpeg',
        ).expect(400);
        expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      }
      expect(keys()).toHaveLength(0);
    });
  });

  describe('POST /tickets/:id/comments (personal)', () => {
    it('CP-1646 — con nombres maliciosos la clave del objeto cifrado es opaca: solo ids, sin el nombre ni /properties/', async () => {
      const s = await setup('tk-nombres');
      for (const name of MALICIOUS_NAMES) {
        const before = privateCount();
        await attach(
          request(app.getHttpServer())
            .post(`/api/tickets/${s.ticket.id}/comments`)
            .set(s.auth)
            .field('content', 'con foto'),
          jpeg,
          name,
          'image/jpeg',
        ).expect(201);
        expect(privateKeys(before)).toHaveLength(2);
        for (const key of privateKeys(before)) expect(key).toMatch(new RegExp(`^v1/${s.tenantId}/${UUID}$`));
        expect(keys()).toHaveLength(0);
      }
    });

    it('CP-1647 — contenido que no es imagen da 400 y no deja un comentario huérfano', async () => {
      const s = await setup('tk-tipos');
      for (const content of [PDF, SVG, HTML]) {
        const res = await attach(
          request(app.getHttpServer())
            .post(`/api/tickets/${s.ticket.id}/comments`)
            .set(s.auth)
            .field('content', 'con foto'),
          content,
          'foto.png',
          'image/png',
        ).expect(400);
        expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      }
      expect(keys()).toHaveLength(0);
      expect(await prisma.baseClient.ticketComment.count({ where: { ticketId: s.ticket.id } })).toBe(0);
    });
  });

  describe('POST /tickets/:id/photos (fotos del alta)', () => {
    it('CP-1646 — con nombres maliciosos la clave del objeto cifrado es opaca', async () => {
      const s = await setup('tk-fotos');
      const before = privateCount();
      await attach(
        request(app.getHttpServer()).post(`/api/tickets/${s.ticket.id}/photos`).set(s.auth),
        png,
        'a./properties/x',
        'image/png',
      ).expect(201);
      expect(privateKeys(before)).toHaveLength(2);
      for (const key of privateKeys(before)) expect(key).toMatch(new RegExp(`^v1/${s.tenantId}/${UUID}$`));
      expect(keys()).toHaveLength(0);
    });

    it('CP-1647 — contenido corrupto o que no es imagen da 400 y no deja comentario', async () => {
      const s = await setup('tk-fotos-mal');
      const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), Buffer.from('no es una imagen')]);
      for (const [content, error] of [
        [corrupt, 'INVALID_IMAGE'],
        [PDF, 'FILE_TYPE_NOT_ALLOWED'],
      ] as Array<[Buffer, string]>) {
        const res = await attach(
          request(app.getHttpServer()).post(`/api/tickets/${s.ticket.id}/photos`).set(s.auth),
          content,
          'foto.jpg',
          'image/jpeg',
        ).expect(400);
        expect(res.body.error).toBe(error);
      }
      expect(keys()).toHaveLength(0);
      expect(await prisma.baseClient.ticketComment.count({ where: { ticketId: s.ticket.id } })).toBe(0);
    });
  });

  describe('POST /bills-intake/documents', () => {
    it('el controlador responde NOT_A_PDF según el contenido, no el nombre ni el tipo declarado', async () => {
      const s = await setup('boletas');
      const res = await request(app.getHttpServer())
        .post('/api/bills-intake/documents')
        .set(s.auth)
        .attach('files', HTML, { filename: 'boleta.pdf', contentType: 'application/pdf' })
        .attach('files', png, { filename: 'a./properties/x', contentType: 'application/pdf' })
        .expect(200);
      expect(res.body.results.map((r: any) => r.error?.code)).toEqual(['NOT_A_PDF', 'NOT_A_PDF']);
      expect(keys()).toHaveLength(0);
    });
  });
});
