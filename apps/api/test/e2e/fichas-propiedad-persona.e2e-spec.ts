import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { seedPersonFile } from '../helpers/stored-file';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PropertyOperationType, PropertyState, PropertyType } from '@realfy/shared';

const CBU_USD = '0000000000000000000099';

describe('Fichas de propiedad, persona y proveedor (e2e)', () => {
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
      email: `admin-${Date.now()}@fichas.test`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    token = user.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const post = (url: string, body: object) => request(app.getHttpServer()).post(`/api${url}`).set(auth()).send(body);
  const patch = (url: string, body: object) => request(app.getHttpServer()).patch(`/api${url}`).set(auth()).send(body);
  const get = (url: string) => request(app.getHttpServer()).get(`/api${url}`).set(auth());

  // ─── Operación inicial y alta atómica ───────────────

  describe('operación inicial de la propiedad', () => {
    it('CP-2070 — el alta crea la propiedad y su operación inicial en un solo pedido', async () => {
      const res = await post('/properties', {
        title: 'Depto con operación',
        type: PropertyType.Departamento,
        zipCode: '1425',
        price: 120000,
        currency: 'USD',
        initialOperation: { operationType: PropertyOperationType.Venta, state: PropertyState.Disponible },
      }).expect(201);

      expect(res.body.zipCode).toBe('1425');
      expect(res.body.operations).toHaveLength(1);
      expect(res.body.operations[0]).toMatchObject({ operationType: 'Venta', state: 'Disponible' });
    });

    it('CP-2071 — un estado inicial que no es inicial se rechaza y no queda una propiedad a medias', async () => {
      for (const state of [PropertyState.Alquilado, PropertyState.Vendido, PropertyState.Reservado]) {
        await post('/properties', {
          title: 'No debería existir',
          type: PropertyType.Casa,
          initialOperation: { operationType: PropertyOperationType.Alquiler, state },
        }).expect(400);
      }
      const list = await get('/properties?limit=100').expect(200);
      expect(list.body.total).toBe(0);
    });

    it('CP-2072 — agregar una operación a una propiedad existente tampoco admite un estado final', async () => {
      const property = (await post('/properties', { title: 'Casa', type: PropertyType.Casa }).expect(201)).body;
      await post(`/properties/${property.id}/operations`, {
        operationType: PropertyOperationType.Alquiler,
        state: PropertyState.Alquilado,
      }).expect(400);
      const ok = await post(`/properties/${property.id}/operations`, {
        operationType: PropertyOperationType.Alquiler,
        state: PropertyState.Disponible,
      }).expect(201);
      expect(ok.body.state).toBe('Disponible');
    });

    it('CP-2073 — el cambio de estado de la operación pide toState y rechaza el cuerpo { state }', async () => {
      const property = (
        await post('/properties', {
          title: 'Casa',
          type: PropertyType.Casa,
          initialOperation: { operationType: PropertyOperationType.Venta },
        }).expect(201)
      ).body;
      const op = property.operations[0];
      await patch(`/properties/${property.id}/operations/${op.id}/state`, { state: 'Disponible' }).expect(400);
      const moved = await patch(`/properties/${property.id}/operations/${op.id}/state`, {
        toState: 'Disponible',
      }).expect(200);
      expect(moved.body.state).toBe('Disponible');
    });
  });

  // ─── Vaciar campos al editar ────────────────────────

  describe('edición con campos vaciados', () => {
    it('CP-2074 — una propiedad acepta null para vaciar los campos opcionales y [] para las comodidades', async () => {
      const property = (
        await post('/properties', {
          title: 'Casa completa',
          type: PropertyType.Casa,
          description: 'Con jardín',
          street: 'Calle Falsa',
          zipCode: '1000',
          area: 80,
          rooms: 3,
          price: 1000,
          currency: 'USD',
          amenities: ['Pileta'],
        }).expect(201)
      ).body;

      const res = await patch(`/properties/${property.id}`, {
        description: null,
        street: null,
        zipCode: null,
        area: null,
        rooms: null,
        price: null,
        amenities: [],
      }).expect(200);

      expect(res.body).toMatchObject({
        description: null,
        street: null,
        zipCode: null,
        area: null,
        rooms: null,
        price: null,
        amenities: [],
      });
      // Vaciar el precio no deja un renglón de historial sin importe.
      const detail = (await get(`/properties/${property.id}`).expect(200)).body;
      expect(detail.priceHistory).toHaveLength(1);
    });

    it('CP-2075 — título y tipo no se pueden vaciar con null', async () => {
      const property = (await post('/properties', { title: 'Casa', type: PropertyType.Casa }).expect(201)).body;
      await patch(`/properties/${property.id}`, { title: null }).expect(400);
      await patch(`/properties/${property.id}`, { type: null }).expect(400);
    });

    it('CP-2076 — una persona acepta null en los datos de contacto y en los datos de la parte', async () => {
      const person = (
        await post('/persons', {
          firstName: 'Ana',
          lastName: 'Prueba',
          email: 'ana@ejemplo.test',
          phone: '1111',
          dni: '123',
          notes: 'algo',
        }).expect(201)
      ).body;
      const res = await patch(`/persons/${person.id}`, {
        email: null,
        phone: null,
        dni: null,
        notes: null,
        fiscalCondition: null,
      }).expect(200);
      expect(res.body).toMatchObject({ email: null, phone: null, dni: null, notes: null, fiscalCondition: null });
    });
  });

  // ─── Cuentas bancarias de la persona ────────────────

  describe('cuentas bancarias al editar la persona', () => {
    async function personWithUsdAccount() {
      const person = (await post('/persons', { firstName: 'Ana', lastName: 'Prueba' }).expect(201)).body;
      await post(`/persons/${person.id}/bank-accounts`, { currency: 'USD', bankName: 'Banco Dólar', cbu: CBU_USD }).expect(201);
      return person.id as string;
    }

    it('CP-2077 — editar el teléfono de una persona con solo una cuenta en dólares no crea otra cuenta', async () => {
      const id = await personWithUsdAccount();
      const res = await patch(`/persons/${id}`, { phone: '2222' }).expect(200);
      expect(res.body.bankAccounts).toHaveLength(1);
      expect(res.body.bankAccounts[0]).toMatchObject({ currency: 'USD', cbu: CBU_USD });
    });

    it('CP-2078 — los campos bancarios planos se rechazan al editar y no tocan ninguna cuenta', async () => {
      const id = await personWithUsdAccount();
      const res = await patch(`/persons/${id}`, { phone: '3333', bankName: 'Otro', cbu: CBU_USD }).expect(400);
      expect(res.body.error).toBe('BANK_FIELDS_NOT_ON_UPDATE');
      const accounts = (await get(`/persons/${id}/bank-accounts`).expect(200)).body;
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({ currency: 'USD', bankName: 'Banco Dólar' });
      const detail = (await get(`/persons/${id}`).expect(200)).body;
      expect(detail.phone).toBeNull();
    });

    it('CP-2079 — el atajo bancario sigue valiendo al crear la persona', async () => {
      const created = await post('/persons', { firstName: 'Beto', lastName: 'Prueba', bankName: 'Banco', cbu: CBU_USD }).expect(201);
      expect(created.body.bankAccounts).toHaveLength(1);
      expect(created.body.bankAccounts[0]).toMatchObject({ currency: 'ARS', isDefault: true });
    });
  });

  // ─── Documentos de la persona ───────────────────────

  describe('documentos de la persona', () => {
    it('CP-2080 — la ficha devuelve el tamaño y la fecha de carga con los nombres que la pantalla lee', async () => {
      const person = (await post('/persons', { firstName: 'Ana', lastName: 'Prueba' }).expect(201)).body;
      const tenantId = (await prisma.baseClient.person.findFirstOrThrow({ where: { id: person.id } })).tenantId;
      await prisma.baseClient.personDocument.create({
        data: {
          tenantId,
          personId: person.id,
          fileName: 'dni.pdf',
          mimeType: 'application/pdf',
          fileId: await seedPersonFile(tenantId, person.id),
          sizeBytes: 2048,
        },
      });
      // El nombre original va cifrado dentro del archivo: la ficha no lo trae (fileName nulo).
      const detail = (await get(`/persons/${person.id}`).expect(200)).body;
      expect(detail.documents[0]).toMatchObject({ fileName: null, sizeBytes: 2048 });
      expect(typeof detail.documents[0].uploadedAt).toBe('string');
      expect(detail.documents[0]).not.toHaveProperty('fileSize');
    });
  });
});
