import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  PersonRole,
  PropertyType,
  PropertyOperationType,
  PropertyState,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
} from '@realfy/shared';

const PASSWORD = 'Password123!';

/** Filtros de selección múltiple, búsqueda en el servidor y propietarios en Locadores. */
describe('Listados y filtros (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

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
  });

  const http = () => request(app.getHttpServer());
  const get = (token: string, path: string) => http().get(`/api${path}`).set('Authorization', `Bearer ${token}`);
  const post = (token: string, path: string, body: object = {}) =>
    http().post(`/api${path}`).set('Authorization', `Bearer ${token}`).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    return admin.accessToken as string;
  }

  async function person(token: string, body: Record<string, unknown>, roles: PersonRole[] = []) {
    const created = (await post(token, '/persons', body).expect(201)).body;
    for (const role of roles) await post(token, `/persons/${created.id}/roles`, { role }).expect(201);
    return created.id as string;
  }

  const ids = (res: request.Response) => res.body.items.map((i: any) => i.id).sort();

  it('CP-1490 — personas: varios roles a la vez (repetido o separado por comas) y valor único', async () => {
    const token = await agency('lf-1');
    const owner = await person(token, { firstName: 'Olga', lastName: 'Dueña' }, [PersonRole.Propietario]);
    const tenant = await person(token, { firstName: 'Tomas', lastName: 'Inquilino' }, [PersonRole.Inquilino]);
    const guarantor = await person(token, { firstName: 'Gabi', lastName: 'Garante' }, [PersonRole.Garante]);

    const single = await get(token, '/persons?role=Propietario').expect(200);
    expect(ids(single)).toEqual([owner]);

    const csv = await get(token, '/persons?role=Propietario,Inquilino').expect(200);
    expect(ids(csv)).toEqual([owner, tenant].sort());
    expect(csv.body.total).toBe(2);

    const repeated = await get(token, '/persons?role=Garante&role=Inquilino').expect(200);
    expect(ids(repeated)).toEqual([tenant, guarantor].sort());

    await get(token, '/persons?role=Inventado').expect(400);
  });

  it('CP-1491 — personas: busca por nombre completo en cualquier orden, DNI, email y teléfono, sin distinguir mayúsculas', async () => {
    const token = await agency('lf-2');
    const juan = await person(token, {
      firstName: 'Juan',
      lastName: 'Pérez',
      dni: '30111222',
      email: 'jperez@prueba.test',
      phone: '+54 11 5555-0101',
    });
    await person(token, { firstName: 'Juana', lastName: 'Gómez', dni: '28999888', email: 'jg@otra.test' });

    for (const search of ['Juan Pérez', 'pérez juan', 'JUAN PÉREZ', '30111222', 'JPEREZ@prueba', '5555-0101']) {
      const res = await get(token, `/persons?search=${encodeURIComponent(search)}`).expect(200);
      expect(ids(res)).toEqual([juan]);
    }
    const both = await get(token, '/persons?search=juan').expect(200);
    expect(both.body.total).toBe(2);
    const none = await get(token, '/persons?search=Juan%20Gomez%20Perez').expect(200);
    expect(none.body.total).toBe(0);
  });

  it('CP-1492 — personas: orden alfabético por apellido', async () => {
    const token = await agency('lf-3');
    await person(token, { firstName: 'Zoe', lastName: 'Zapata' });
    await person(token, { firstName: 'Ana', lastName: 'Acosta' });
    const res = await get(token, '/persons?sortBy=lastName&sortOrder=asc').expect(200);
    expect(res.body.items.map((i: any) => i.lastName)).toEqual(['Acosta', 'Zapata']);
  });

  it('CP-1493 — propiedades: tipo, operación y estado admiten varias opciones', async () => {
    const token = await agency('lf-4');
    async function property(title: string, type: PropertyType, operationType: PropertyOperationType, state: PropertyState) {
      const created = (await post(token, '/properties', { title, type }).expect(201)).body;
      await post(token, `/properties/${created.id}/operations`, { operationType, state }).expect(201);
      return created.id as string;
    }
    const casa = await property('Casa A', PropertyType.Casa, PropertyOperationType.Alquiler, PropertyState.Disponible);
    const depto = await property('Depto B', PropertyType.Departamento, PropertyOperationType.Venta, PropertyState.Reservado);
    await property('Local C', PropertyType.Local, PropertyOperationType.Alquiler, PropertyState.Alquilado);

    const types = await get(token, '/properties?type=Casa,Departamento').expect(200);
    expect(ids(types)).toEqual([casa, depto].sort());
    const ops = await get(token, '/properties?operationType=Venta&operationType=Alquiler').expect(200);
    expect(ops.body.total).toBe(3);
    const states = await get(token, '/properties?state=Disponible,Reservado').expect(200);
    expect(ids(states)).toEqual([casa, depto].sort());
    const single = await get(token, '/properties?type=Casa').expect(200);
    expect(ids(single)).toEqual([casa]);
  });

  async function contractFor(token: string, title: string, lessor: string, tenant: string, extra: Record<string, unknown> = {}) {
    const property = (await post(token, '/properties', { title, type: PropertyType.Departamento, street: `Calle ${title}`, city: 'Rosario' }).expect(201)).body;
    const res = await post(token, '/contracts', {
      propertyId: property.id,
      contractType: ContractType.Alquiler,
      status: ContractStatus.Activo,
      startDate: '2026-01-01T00:00:00.000Z',
      endDate: '2028-12-31T00:00:00.000Z',
      rentAmount: '100000.00',
      rentCurrency: 'ARS',
      adjustmentType: AdjustmentType.IPC,
      adjustmentPeriod: AdjustmentPeriod.Anual,
      guarantees: [],
      persons: [
        { personId: lessor, role: PersonRole.Propietario },
        { personId: tenant, role: PersonRole.Inquilino },
      ],
      ...extra,
    }).expect(201);
    return res.body.id as string;
  }

  it('CP-1494 — contratos: varios estados y tipos de ajuste, orden y búsqueda por locador, inquilino y dirección con total correcto', async () => {
    const token = await agency('lf-5');
    const olga = await person(token, { firstName: 'Olga', lastName: 'Dueña' }, [PersonRole.Propietario]);
    const raul = await person(token, { firstName: 'Raúl', lastName: 'Titular' }, [PersonRole.Propietario]);
    const ines = await person(token, { firstName: 'Inés', lastName: 'Ejemplo' }, [PersonRole.Inquilino]);
    const mario = await person(token, { firstName: 'Mario', lastName: 'Muestra' }, [PersonRole.Inquilino]);

    const c1 = await contractFor(token, 'Uno', olga, ines);
    const c2 = await contractFor(token, 'Dos', raul, mario, { adjustmentType: AdjustmentType.ICL, startDate: '2026-06-01T00:00:00.000Z' });
    await prisma.baseClient.contract.update({ where: { id: c2 }, data: { status: ContractStatus.Vencido } });

    const list = (await get(token, '/contracts').expect(200)).body;
    const withLessors = list.items.find((c: any) => c.id === c1);
    expect(withLessors.lessors.map((l: any) => l.person.lastName)).toEqual(['Dueña']);
    expect(Object.keys(withLessors.lessors[0].person).sort()).toEqual(['firstName', 'id', 'lastName']);

    expect(ids(await get(token, '/contracts?status=Activo,Vencido').expect(200))).toEqual([c1, c2].sort());
    expect(ids(await get(token, '/contracts?status=Vencido').expect(200))).toEqual([c2]);
    expect(ids(await get(token, '/contracts?adjustmentType=IPC&adjustmentType=ICL').expect(200))).toEqual([c1, c2].sort());
    expect(ids(await get(token, '/contracts?adjustmentType=ICL').expect(200))).toEqual([c2]);

    const byStart = await get(token, '/contracts?sortBy=startDate&sortOrder=asc').expect(200);
    expect(byStart.body.items.map((c: any) => c.id)).toEqual([c1, c2]);
    await get(token, '/contracts?sortBy=rentAmount').expect(400);

    const byLessor = await get(token, `/contracts?search=${encodeURIComponent('RAÚL titular')}`).expect(200);
    expect(ids(byLessor)).toEqual([c2]);
    expect(byLessor.body.total).toBe(1);
    expect(ids(await get(token, '/contracts?search=ejemplo').expect(200))).toEqual([c1]);
    expect(ids(await get(token, '/contracts?search=calle%20dos').expect(200))).toEqual([c2]);
    const paged = await get(token, '/contracts?search=rosario&limit=1&page=2').expect(200);
    expect(paged.body).toMatchObject({ total: 2, totalPages: 2, page: 2 });
    expect(paged.body.items).toHaveLength(1);
    expect((await get(token, '/contracts?search=nadie').expect(200)).body.total).toBe(0);
  });

  it('CP-1495 — Locadores: el propietario sin contrato ni movimientos aparece con saldo cero, también en otra moneda, con búsqueda y paginación', async () => {
    const token = await agency('lf-6');
    const sinContrato = await person(token, { firstName: 'Paula', lastName: 'Propietaria' }, [PersonRole.Propietario]);
    await person(token, { firstName: 'Ines', lastName: 'Inquilina' }, [PersonRole.Inquilino]);
    await person(token, { firstName: 'Zulema', lastName: 'Zeta' }, [PersonRole.Propietario]);

    const all = (await get(token, '/owners/balances').expect(200)).body;
    expect(all.items.map((i: any) => [i.personId === sinContrato ? 'P' : 'otro', i.currency, i.balance])).toEqual([
      ['P', 'ARS', '0.00'],
      ['otro', 'ARS', '0.00'],
    ]);
    expect(all).toMatchObject({ total: 2, page: 1, totalPages: 1, payoutTotals: [] });

    const usd = (await get(token, '/owners/balances?currency=USD').expect(200)).body;
    expect(usd.items.map((i: any) => [i.currency, i.balance])).toEqual([
      ['USD', '0.00'],
      ['USD', '0.00'],
    ]);

    const search = (await get(token, '/owners/balances?search=paula').expect(200)).body;
    expect(search.items.map((i: any) => i.personId)).toEqual([sinContrato]);
    expect(search.total).toBe(1);

    const paged = (await get(token, '/owners/balances?limit=1&page=2').expect(200)).body;
    expect(paged).toMatchObject({ total: 2, totalPages: 2, page: 2 });
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0].name).toContain('Zulema');

    await get(token, '/owners/balances?sortBy=otro').expect(400);
  });
});
