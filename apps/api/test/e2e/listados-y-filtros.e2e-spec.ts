import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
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
      // Una operación solo nace en Borrador o Disponible; los demás estados los fijan un contrato o una venta.
      const op = (await post(token, `/properties/${created.id}/operations`, { operationType, state: PropertyState.Disponible }).expect(201)).body;
      if (state !== PropertyState.Disponible) {
        await rawPrisma().propertyOperation.update({ where: { id: op.id }, data: { state } });
      }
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
    // `deletedAt` marca en la ficha a un locador eliminado (ADR-0020).
    expect(Object.keys(withLessors.lessors[0].person).sort()).toEqual(['deletedAt', 'firstName', 'id', 'lastName']);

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

  it('CP-1504 — personas y propiedades: con apellidos o títulos repetidos, las páginas no repiten ni saltean a nadie', async () => {
    const token = await agency('lf-7');
    const created: string[] = [];
    for (const firstName of ['Uno', 'Dos', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis']) {
      created.push(await person(token, { firstName, lastName: 'Repetido' }));
    }
    const seen: string[] = [];
    for (const page of [1, 2, 3, 4]) {
      const res = await get(token, `/persons?sortBy=lastName&sortOrder=asc&limit=2&page=${page}`).expect(200);
      seen.push(...res.body.items.map((i: any) => i.id));
    }
    expect(seen).toHaveLength(7);
    expect([...seen].sort()).toEqual([...created].sort());

    const props: string[] = [];
    for (let i = 0; i < 5; i++) props.push((await post(token, '/properties', { title: 'Igual', type: PropertyType.Casa }).expect(201)).body.id);
    const pages: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await get(token, `/properties?sortBy=title&sortOrder=asc&limit=2&page=${page}`).expect(200);
      pages.push(...res.body.items.map((i: any) => i.id));
    }
    expect([...pages].sort()).toEqual([...props].sort());
  });

  it('CP-1505 — propiedades: cada palabra del texto puede estar en título, calle, número o ciudad', async () => {
    const token = await agency('lf-8');
    const belgrano = (await post(token, '/properties', { title: 'Depto luminoso', type: PropertyType.Departamento, street: 'Belgrano', number: '100', city: 'Rosario' }).expect(201)).body.id;
    await post(token, '/properties', { title: 'Casa chica', type: PropertyType.Casa, street: 'Belgrano', number: '250', city: 'Rosario' }).expect(201);
    expect(ids(await get(token, `/properties?search=${encodeURIComponent('Belgrano 100')}`).expect(200))).toEqual([belgrano]);
    expect(ids(await get(token, `/properties?search=${encodeURIComponent('100 belgrano rosario')}`).expect(200))).toEqual([belgrano]);
    expect((await get(token, '/properties?search=belgrano').expect(200)).body.total).toBe(2);
    expect((await get(token, `/properties?search=${encodeURIComponent('Belgrano 999')}`).expect(200)).body.total).toBe(0);
  });

  it('CP-1506 — contratos: busca también por garante', async () => {
    const token = await agency('lf-9');
    const olga = await person(token, { firstName: 'Olga', lastName: 'Dueña' }, [PersonRole.Propietario]);
    const ines = await person(token, { firstName: 'Inés', lastName: 'Ejemplo' }, [PersonRole.Inquilino]);
    const gaby = await person(token, { firstName: 'Gabriela', lastName: 'Fiadora' }, [PersonRole.Garante]);
    const withGuarantor = await contractFor(token, 'Con garante', olga, ines, {
      persons: [
        { personId: olga, role: PersonRole.Propietario },
        { personId: ines, role: PersonRole.Inquilino },
        { personId: gaby, role: PersonRole.Garante },
      ],
    });
    await contractFor(token, 'Sin garante', olga, ines);
    const res = await get(token, '/contracts?search=fiadora').expect(200);
    expect(ids(res)).toEqual([withGuarantor]);
    expect(res.body.total).toBe(1);
  });

  it('CP-1507 — la búsqueda mira solo las primeras 8 palabras y trata % y _ como texto', async () => {
    const token = await agency('lf-10');
    const uno = await person(token, { firstName: 'Uno', lastName: 'Dos' });
    const under = await person(token, { firstName: 'Ana_Maria', lastName: 'Guion' });
    await person(token, { firstName: 'AnaXMaria', lastName: 'Letra' });
    await person(token, { firstName: 'Cien', lastName: 'Por100' });
    const nine = `${Array(8).fill('uno').join(' ')} zzzz`;
    expect(ids(await get(token, `/persons?search=${encodeURIComponent(nine)}`).expect(200))).toEqual([uno]);
    expect(ids(await get(token, `/persons?search=${encodeURIComponent('Ana_Maria')}`).expect(200))).toEqual([under]);
    expect((await get(token, `/persons?search=${encodeURIComponent('%')}`).expect(200)).body.total).toBe(0);
    expect((await get(token, `/persons?search=${encodeURIComponent('_')}`).expect(200)).body.total).toBe(1);
  });

  it('CP-1508 — Locadores: un propietario dado de baja sin saldo no aparece; con movimientos sí', async () => {
    const token = await agency('lf-11');
    const activo = await person(token, { firstName: 'Activa', lastName: 'Propietaria' }, [PersonRole.Propietario]);
    const baja = await person(token, { firstName: 'Baja', lastName: 'Propietaria' }, [PersonRole.Propietario]);
    const conSaldo = await person(token, { firstName: 'Saldo', lastName: 'Propietaria' }, [PersonRole.Propietario]);
    await rawPrisma().person.updateMany({ where: { id: { in: [baja, conSaldo] } }, data: { isActive: false, deletedAt: new Date() } });
    const tenantId = (await rawPrisma().person.findUniqueOrThrow({ where: { id: conSaldo } })).tenantId;
    await prisma.baseClient.ownerLedgerEntry.create({
      data: {
        tenantId,
        personId: conSaldo,
        date: new Date('2026-10-01'),
        period: new Date('2026-10-01'),
        type: 'Alquiler',
        amount: '1000.00',
        currency: 'ARS',
        description: 'x',
        sourceType: 'Payment',
        sourceId: 'p-1',
      },
    });
    const res = (await get(token, '/owners/balances').expect(200)).body;
    expect(res.items.map((i: any) => i.personId).sort()).toEqual([activo, conSaldo].sort());
    expect(res.items.find((i: any) => i.personId === baja)).toBeUndefined();
    // La fila del eliminado con saldo lleva su nombre y la marca (y la búsqueda por nombre la encuentra).
    const saldo = res.items.find((i: any) => i.personId === conSaldo);
    expect(saldo.name).toBe('Saldo Propietaria');
    expect(saldo.deletedAt).toEqual(expect.any(String));
    expect(res.items.find((i: any) => i.personId === activo)).toMatchObject({ name: 'Activa Propietaria', deletedAt: null });
    const buscado = (await get(token, '/owners/balances?search=Saldo').expect(200)).body;
    expect(buscado.items.map((i: any) => i.personId)).toEqual([conSaldo]);
  });
});
