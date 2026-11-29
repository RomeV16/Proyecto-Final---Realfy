import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { PropertyType } from '@realfy/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { S3Service } from '../../src/common/media/s3.service';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00;', 'latin1');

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

  describe('POST /persons/:id/documents', () => {
    it('CP-1641 — con nombres maliciosos la clave solo lleva ids y la extensión sale del contenido', async () => {
      const s = await setup('doc-nombres');
      for (const name of MALICIOUS_NAMES) {
        send.mockClear();
        const res = await attach(
          request(app.getHttpServer()).post(`/api/persons/${s.person.id}/documents`).set(s.auth),
          PDF,
          name,
          'application/pdf',
        ).expect(201);
        expect(keys()).toHaveLength(1);
        expect(keys()[0]).toMatch(new RegExp(`^${s.tenantId}/persons/${s.person.id}/${UUID}\\.pdf$`));
        expect(keys()[0]).not.toContain('/properties/');
        expect(res.body.fileName).not.toMatch(/[\\/]/);
        expect(res.body.mimeType).toBe('application/pdf');
      }
    });

    it('CP-1642 — jpeg, png y webp se aceptan y se guardan como JPEG con claves de ids', async () => {
      const s = await setup('doc-imagenes');
      for (const content of [jpeg, png, webp]) {
        send.mockClear();
        const res = await attach(
          request(app.getHttpServer()).post(`/api/persons/${s.person.id}/documents`).set(s.auth),
          content,
          'a./properties/x.pdf',
          'image/jpeg',
        ).expect(201);
        expect(keys()).toHaveLength(2);
        for (const key of keys()) {
          expect(key).toMatch(new RegExp(`^${s.tenantId}/persons/${s.person.id}/${UUID}/(original|thumb)\\.jpg$`));
        }
        expect(res.body.mimeType).toBe('image/jpeg');
      }
    });

    it('CP-1643 — el tipo declarado no cuenta: HTML, SVG o GIF declarados como PDF o imagen dan 400 y no suben nada', async () => {
      const s = await setup('doc-tipos');
      for (const [content, declared, name] of [
        [HTML, 'application/pdf', 'dni.pdf'],
        [HTML, 'image/png', 'dni.png'],
        [SVG, 'image/png', 'a./properties/x.png'],
        [GIF, 'image/gif', 'dni.gif'],
      ] as Array<[Buffer, string, string]>) {
        const res = await attach(
          request(app.getHttpServer()).post(`/api/persons/${s.person.id}/documents`).set(s.auth),
          content,
          name,
          declared,
        ).expect(400);
        expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      }
      expect(keys()).toHaveLength(0);
      expect(await prisma.baseClient.personDocument.count({ where: { personId: s.person.id } })).toBe(0);
    });

    it('CP-1643 — un PDF declarado como imagen se guarda como PDF (manda el contenido)', async () => {
      const s = await setup('doc-pdf-declarado');
      const res = await attach(
        request(app.getHttpServer()).post(`/api/persons/${s.person.id}/documents`).set(s.auth),
        PDF,
        'dni.png',
        'image/png',
      ).expect(201);
      expect(res.body.mimeType).toBe('application/pdf');
      expect(keys()[0]).toMatch(/\.pdf$/);
    });

    it('CP-1643 — un PNG con cabecera pero sin imagen da 400 INVALID_IMAGE', async () => {
      const s = await setup('doc-png-falso');
      const fake = Buffer.concat([png.subarray(0, 8), Buffer.from('basura')]);
      const res = await attach(
        request(app.getHttpServer()).post(`/api/persons/${s.person.id}/documents`).set(s.auth),
        fake,
        'x.png',
        'image/png',
      ).expect(400);
      expect(res.body.error).toBe('INVALID_IMAGE');
      expect(keys()).toHaveLength(0);
    });
  });

  describe('POST /properties/:id/media', () => {
    it('CP-1644 — con nombres maliciosos la clave es <inmobiliaria>/properties/<propiedad>/<foto>/…', async () => {
      const s = await setup('media-nombres');
      for (const name of MALICIOUS_NAMES) {
        send.mockClear();
        await attach(
          request(app.getHttpServer()).post(`/api/properties/${s.property.id}/media`).set(s.auth),
          png,
          name,
          'image/png',
        ).expect(201);
        expect(keys()).toHaveLength(2);
        for (const key of keys()) {
          expect(key).toMatch(new RegExp(`^${s.tenantId}/properties/${s.property.id}/${UUID}/(original|thumb)\\.jpg$`));
        }
      }
    });

    it('CP-1635 — GIF, TIFF y AVIF se aceptan como foto y salen como JPEG con claves de ids', async () => {
      const s = await setup('media-formatos');
      const base = { create: { width: 16, height: 16, channels: 3 as const, background: '#336699' } };
      for (const content of [await sharp(base).gif().toBuffer(), await sharp(base).tiff().toBuffer(), await sharp(base).avif().toBuffer()]) {
        send.mockClear();
        await attach(
          request(app.getHttpServer()).post(`/api/properties/${s.property.id}/media`).set(s.auth),
          content,
          'foto.bin',
          'image/gif',
        ).expect(201);
        expect(keys()).toHaveLength(2);
        expect(keys().every((k) => k.endsWith('.jpg'))).toBe(true);
      }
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
    it('CP-1646 — con nombres maliciosos la clave solo lleva ids y sin /properties/', async () => {
      const s = await setup('tk-nombres');
      for (const name of MALICIOUS_NAMES) {
        send.mockClear();
        await attach(
          request(app.getHttpServer())
            .post(`/api/tickets/${s.ticket.id}/comments`)
            .set(s.auth)
            .field('content', 'con foto'),
          jpeg,
          name,
          'image/jpeg',
        ).expect(201);
        expect(keys()).toHaveLength(2);
        for (const key of keys()) {
          expect(key).toMatch(
            new RegExp(`^tenants/${s.tenantId}/tickets/${s.ticket.id}/comments/${UUID}/(original|thumb)\\.jpg$`),
          );
        }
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
    it('CP-1646 — con nombres maliciosos la clave solo lleva ids', async () => {
      const s = await setup('tk-fotos');
      await attach(
        request(app.getHttpServer()).post(`/api/tickets/${s.ticket.id}/photos`).set(s.auth),
        png,
        'a./properties/x',
        'image/png',
      ).expect(201);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) {
        expect(key).toMatch(
          new RegExp(`^tenants/${s.tenantId}/tickets/${s.ticket.id}/comments/${UUID}/(original|thumb)\\.jpg$`),
        );
      }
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
