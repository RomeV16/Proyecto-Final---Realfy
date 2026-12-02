import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { IMPORT_MAX_FILE_BYTES } from '../../src/modules/import-export/import-export.controller';

describe('Descargas sin caché y límite de la importación (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const user = await registerUser(app, {
      email: `h5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'User',
    });
    token = user.accessToken;
  });

  describe('POST /import/upload', () => {
    it('CP-3797 rechaza con 413 un archivo mayor que el límite', async () => {
      const big = Buffer.alloc(IMPORT_MAX_FILE_BYTES + 1024, 'a');
      const res = await request(app.getHttpServer())
        .post('/api/import/upload')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', big, 'enorme.csv');
      expect(res.status).toBe(413);
    });

    it('CP-3798 acepta un CSV chico', async () => {
      await request(app.getHttpServer())
        .post('/api/import/upload')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', Buffer.from('titulo,tipo\nDepto,Departamento\n'), 'chico.csv')
        .expect(201);
    });
  });

  describe('Cache-Control: no-store en lo generado', () => {
    const paths = [
      '/api/properties/export/csv',
      '/api/properties/export/excel',
      '/api/persons/export/csv',
      '/api/persons/export/excel',
    ];

    it.each(paths)('CP-3800 GET %s no se guarda en caché', async (path) => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token}`)
        .buffer(true)
        .expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toContain('attachment');
    });

    it('CP-3801 GET /reports/:type/excel no se guarda en caché', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/reports/cashFlow/excel')
        .set('Authorization', `Bearer ${token}`)
        .buffer(true)
        .expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });
});
