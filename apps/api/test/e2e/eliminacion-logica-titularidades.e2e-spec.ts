import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Currency, PropertyType, ValuationMethod } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

/**
 * Titularidades de una propiedad y tasaciones (ADR-0020, plan de eliminación lógica, PR 6, segunda parte).
 *
 * Quitar un titular o una tasación ya no borra la fila: la marca con `deletedAt` y `deletedById`, la saca de las fichas,
 * de los controles de calidad, de los cálculos de titularidad y del historial, y no se restaura. El importador de
 * propiedades, que reemplazaba el conjunto de titulares borrando, ahora los marca.
 */
describe('Eliminación lógica de titularidades y tasaciones (e2e)', () => {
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
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function admin(prefix: string) {
    return registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }
  async function persona(token: string, firstName: string) {
    return (await http().post('/api/persons').set(auth(token)).send({ firstName, lastName: 'Sintético' }).expect(201)).body;
  }
  async function propiedad(token: string, title = 'Casa') {
    return (await http().post('/api/properties').set(auth(token)).send({ title, type: PropertyType.Casa }).expect(201)).body;
  }
  const titular = (token: string, propertyId: string, body: Record<string, unknown>) =>
    http().post(`/api/properties/${propertyId}/ownerships`).set(auth(token)).send(body);
  const tasacion = (token: string, propertyId: string, value: number, valuationDate: string) =>
    http()
      .post(`/api/properties/${propertyId}/valuations`)
      .set(auth(token))
      .send({ valuationDate, value, currency: Currency.USD, method: ValuationMethod.Comparativo })
      .expect(201);

  it('CP-3848 — quitar un titular lo marca con quién y cuándo, lo saca de la ficha y de los controles de calidad, y la persona puede volver a cargarse', async () => {
    const user = await admin('cp3848');
    const token = user.accessToken;
    const [ana, beto] = [await persona(token, 'Ana'), await persona(token, 'Beto')];
    const casa = await propiedad(token);
    const a = (await titular(token, casa.id, { personId: ana.id, sharePct: '60' }).expect(201)).body;
    await titular(token, casa.id, { personId: beto.id, sharePct: '40' }).expect(201);
    const suma = async () =>
      (await http().get('/api/data-quality/ownership-sum').set(auth(token)).expect(200)).body.items.map((i: any) => i.entityId);
    expect(await suma()).toEqual([]);

    await http().delete(`/api/properties/${casa.id}/ownerships/${a.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().propertyOwnership.findUniqueOrThrow({ where: { id: a.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    const lista = (await http().get(`/api/properties/${casa.id}/ownerships`).set(auth(token)).expect(200)).body;
    expect(lista.map((o: any) => o.personId)).toEqual([beto.id]);
    // El porcentaje total solo cuenta las vivas: queda 40 %, y la propiedad pasa a figurar con suma incompleta.
    expect(await suma()).toEqual([casa.id]);
    // Quitar otra vez da 404, y las auditorías registran la baja.
    await http().delete(`/api/properties/${casa.id}/ownerships/${a.id}`).set(auth(token)).expect(404);
    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entityId: a.id } })).toBeGreaterThanOrEqual(1);

    // La persona vuelve a cargarse como titular: otra fila.
    const otra = (await titular(token, casa.id, { personId: ana.id, sharePct: '60' }).expect(201)).body;
    expect(otra.id).not.toBe(a.id);
    const todas = (await http().get(`/api/properties/${casa.id}/ownerships`).set(auth(token)).expect(200)).body;
    expect(todas).toHaveLength(2);
  });

  it('CP-3849 — sin titulares vivos la propiedad figura sin titular, y quitar al último lo muestra', async () => {
    const user = await admin('cp3849');
    const token = user.accessToken;
    const ana = await persona(token, 'Ana');
    const casa = await propiedad(token, 'Casa sin dueño');
    const a = (await titular(token, casa.id, { personId: ana.id }).expect(201)).body;
    const sinTitular = async () =>
      (await http().get('/api/data-quality/property-no-owner').set(auth(token)).expect(200)).body.items.map((i: any) => i.entityId);
    expect(await sinTitular()).not.toContain(casa.id);
    await http().delete(`/api/properties/${casa.id}/ownerships/${a.id}`).set(auth(token)).expect(200);
    expect(await sinTitular()).toContain(casa.id);
  });

  it('CP-3850 — contra el motor real, el código de producción no borra en duro titularidades ni tasaciones, e includeDeleted() las encuentra', async () => {
    const { accessToken: token } = await admin('cp3850');
    const ana = await persona(token, 'Ana');
    const casa = await propiedad(token);
    const o = (await titular(token, casa.id, { personId: ana.id }).expect(201)).body;
    const v = (await tasacion(token, casa.id, 100000, '2026-01-10')).body;
    const base = prisma.baseClient as any;
    await expect(base.propertyOwnership.delete({ where: { id: o.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.propertyValuation.deleteMany({ where: { id: v.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/properties/${casa.id}/ownerships/${o.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${casa.id}/valuations/${v.id}`).set(auth(token)).expect(200);
    expect(await base.propertyOwnership.findFirst({ where: { id: o.id } })).toBeNull();
    expect(await base.propertyValuation.findFirst({ where: { id: v.id } })).toBeNull();
    expect((await base.propertyOwnership.findFirst({ where: { id: o.id, ...includeDeleted() } }))?.id).toBe(o.id);
    expect((await base.propertyValuation.findFirst({ where: { id: v.id, ...includeDeleted() } }))?.id).toBe(v.id);
  });

  it('CP-3851 — eliminar una tasación la marca, la saca del historial y de la última tasación de los comparables, y no se puede usar para un honorario nuevo', async () => {
    const user = await admin('cp3851');
    const token = user.accessToken;
    const casa = await propiedad(token, 'Casa A');
    const vecina = await propiedad(token, 'Casa B');
    const vieja = (await tasacion(token, vecina.id, 90000, '2026-01-10')).body;
    const nueva = (await tasacion(token, vecina.id, 120000, '2026-06-10')).body;
    const ultima = async () =>
      (await http().get(`/api/properties/${casa.id}/valuations/comparables`).set(auth(token)).expect(200)).body.find((c: any) => c.id === vecina.id)
        ?.latestValuation?.id;
    expect(await ultima()).toBe(nueva.id);

    await http().delete(`/api/properties/${vecina.id}/valuations/${nueva.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().propertyValuation.findUniqueOrThrow({ where: { id: nueva.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    // La última tasación pasa a ser la anterior.
    expect(await ultima()).toBe(vieja.id);
    const historial = (await http().get(`/api/properties/${vecina.id}/valuations`).set(auth(token)).expect(200)).body;
    expect(historial.items.map((x: any) => x.id)).toEqual([vieja.id]);
    await http().get(`/api/properties/${vecina.id}/valuations/${nueva.id}`).set(auth(token)).expect(404);
    await http().patch(`/api/properties/${vecina.id}/valuations/${nueva.id}`).set(auth(token)).send({ notes: 'x' }).expect(404);
    await http().delete(`/api/properties/${vecina.id}/valuations/${nueva.id}`).set(auth(token)).expect(404);
    const persona1 = await persona(token, 'Olga');
    const honorario = await http()
      .post('/api/fees')
      .set(auth(token))
      .send({
        kind: 'Tasacion',
        valuationId: nueva.id,
        basis: 'MontoFijo',
        baseAmount: '100',
        currency: 'USD',
        payers: [{ role: 'Otro', personId: persona1.id }],
        firstDueDate: '2026-11-02',
      })
      .expect(404);
    expect(honorario.body.error).toBe('VALUATION_NOT_FOUND');
    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entityId: nueva.id } })).toBeGreaterThanOrEqual(1);
  });

  it('CP-3852 — el honorario ya cobrado por una tasación eliminada conserva su referencia', async () => {
    const user = await admin('cp3852');
    const token = user.accessToken;
    const casa = await propiedad(token);
    const olga = await persona(token, 'Olga');
    const v = (await tasacion(token, casa.id, 50000, '2026-03-01')).body;
    const fee = (
      await http()
        .post('/api/fees')
        .set(auth(token))
        .send({
          kind: 'Tasacion',
          valuationId: v.id,
          basis: 'MontoFijo',
          baseAmount: '100',
          currency: 'USD',
          payers: [{ role: 'Otro', personId: olga.id }],
          firstDueDate: '2026-11-02',
        })
        .expect(201)
    ).body.items[0];
    await http().delete(`/api/properties/${casa.id}/valuations/${v.id}`).set(auth(token)).expect(200);
    const guardado = await rawPrisma().fee.findUniqueOrThrow({ where: { id: fee.id } });
    expect(guardado.valuationId).toBe(v.id);
  });

  it('CP-3853 — el importador de propiedades marca como eliminadas las titularidades que reemplaza, con el lote en la auditoría', async () => {
    const user = await admin('cp3853');
    const token = user.accessToken;
    const batch = (owners: unknown[]) => ({
      dryRun: false,
      persons: [
        { externalRef: 'P-1', firstName: 'Luz', lastName: 'Uno', dni: '10000001', roles: ['Propietario'] },
        { externalRef: 'P-2', firstName: 'Leo', lastName: 'Dos', dni: '10000002', roles: ['Propietario'] },
      ],
      properties: [{ externalRef: 'U-1', type: 'Departamento', street: 'Calle', number: '1', city: 'Cordoba', owners }],
    });
    const primero = await http()
      .post('/api/import/batches')
      .set(auth(token))
      .send(batch([{ personExternalRef: 'P-1', sharePct: 100 }]))
      .expect(201);
    expect(primero.body.counts.errors).toBe(0);
    const unidad = await prisma.baseClient.property.findFirstOrThrow({ where: { externalRef: 'U-1' } });

    // El mismo conjunto no cambia nada.
    const igual = await http().post('/api/import/batches').set(auth(token)).send(batch([{ personExternalRef: 'P-1', sharePct: 100 }])).expect(201);
    expect(igual.body.counts.errors).toBe(0);
    expect(await rawPrisma().propertyOwnership.count({ where: { propertyId: unidad.id } })).toBe(1);

    const cambia = await http()
      .post('/api/import/batches')
      .set(auth(token))
      .send(batch([{ personExternalRef: 'P-1', sharePct: 50 }, { personExternalRef: 'P-2', sharePct: 50 }]))
      .expect(201);
    expect(cambia.body.counts.errors).toBe(0);

    const filas = await rawPrisma().propertyOwnership.findMany({ where: { propertyId: unidad.id }, orderBy: { createdAt: 'asc' } });
    expect(filas).toHaveLength(3);
    expect(filas[0].deletedAt).toBeInstanceOf(Date);
    expect(filas.slice(1).every((f) => f.deletedAt === null)).toBe(true);
    const vivas = (await http().get(`/api/properties/${unidad.id}/ownerships`).set(auth(token)).expect(200)).body;
    expect(vivas.map((o: any) => String(o.sharePct)).sort()).toEqual(['50', '50']);

    const rastro = await rawPrisma().auditLog.findMany({ where: { entity: 'Property', entityId: unidad.id, action: 'UPDATE' } });
    const reemplazos = rastro.map((r: any) => r.changes).filter((c: any) => c?.operation === 'import.property.ownerships.replace');
    expect(reemplazos).toHaveLength(1);
    expect(reemplazos[0].batchId).toBe(cambia.body.id);
    expect(reemplazos[0].before).toHaveLength(1);
    expect(reemplazos[0].after).toHaveLength(2);
  });
});
