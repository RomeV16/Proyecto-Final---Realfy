import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Currency, PropertyType, ServiceType } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

/**
 * Servicios de una propiedad y categorías de reclamo (ADR-0020, plan de eliminación lógica, PR 5, última parte).
 *
 * Hasta acá «Dar de baja» llamaba a DELETE y solo apagaba `isActive`: la fila seguía a la vista y se reactivaba.
 * Ahora pausar y eliminar son dos cosas: `PATCH { isActive: false }` pausa (sigue a la vista, se reactiva) y `DELETE`
 * elimina en forma lógica (`deletedAt`): sale de los listados y de las altas, sin restauración. Lo que ya existía con
 * el servicio o la categoría (boletas, reclamos) no cambia.
 */
describe('Eliminación lógica de servicios y categorías de reclamo (e2e)', () => {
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

  async function propiedad(token: string) {
    return (await http().post('/api/properties').set(auth(token)).send({ title: 'Casa', type: PropertyType.Casa }).expect(201)).body;
  }

  async function servicio(token: string, propertyId: string, serviceType = ServiceType.Electricidad) {
    return (
      await http()
        .post('/api/services')
        .set(auth(token))
        .send({ propertyId, serviceType, providerName: 'EPEC', amount: 15000, currency: Currency.ARS, dueDay: 15 })
        .expect(201)
    ).body;
  }

  it('CP-3617 — pausar un servicio lo deja a la vista y reactivable; eliminarlo lo marca con quién y cuándo y lo saca de todo lo nuevo', async () => {
    const user = await admin('cp3617');
    const token = user.accessToken;
    const casa = await propiedad(token);
    const pausado = await servicio(token, casa.id, ServiceType.Gas);
    const eliminado = await servicio(token, casa.id, ServiceType.Agua);

    // Pausar: sigue en el listado, inactivo, y se reactiva.
    await http().patch(`/api/services/${pausado.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    let list = (await http().get('/api/services').set(auth(token)).query({ propertyId: casa.id, limit: 50 }).expect(200)).body;
    expect(list.items.find((s: any) => s.id === pausado.id)?.isActive).toBe(false);
    await http().patch(`/api/services/${pausado.id}`).set(auth(token)).send({ isActive: true }).expect(200);

    // Eliminar: la fila queda, marcada, y sale del listado y de la ficha.
    await http().delete(`/api/services/${eliminado.id}`).set(auth(token)).expect(200);
    const fila = await rawPrisma().service.findUniqueOrThrow({ where: { id: eliminado.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    expect(fila.isActive).toBe(false);
    list = (await http().get('/api/services').set(auth(token)).query({ propertyId: casa.id, limit: 50 }).expect(200)).body;
    expect(list.items.map((s: any) => s.id)).toEqual([pausado.id]);
    await http().get(`/api/services/${eliminado.id}`).set(auth(token)).expect(404);

    // No se reactiva, no se edita, no se vuelve a eliminar y no recibe boletas.
    await http().patch(`/api/services/${eliminado.id}`).set(auth(token)).send({ isActive: true }).expect(404);
    await http().delete(`/api/services/${eliminado.id}`).set(auth(token)).expect(404);
    const boleta = await http()
      .post('/api/service-bills/preview')
      .set(auth(token))
      .send({ serviceId: eliminado.id, period: '2026-10', amount: '1000.00' })
      .expect(404);
    expect(boleta.body.error).toBe('SERVICE_NOT_FOUND');

    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entityId: eliminado.id } })).toBeGreaterThanOrEqual(1);
  });

  it('CP-3618 — una categoría pausada se reactiva al recrearla; una eliminada sale de los listados, libera el nombre y no recibe reclamos, y el reclamo viejo la sigue mostrando', async () => {
    const user = await admin('cp3618');
    const token = user.accessToken;
    const casa = await propiedad(token);
    const crear = (body: Record<string, unknown>) => http().post('/api/ticket-categories').set(auth(token)).send(body);

    // Pausada: recrear con su nombre la reactiva (CP-1530).
    const pausada = (await crear({ name: 'Gas', color: '#111111' }).expect(201)).body;
    await http().patch(`/api/ticket-categories/${pausada.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    const otraVez = (await crear({ name: 'Gas' }).expect(201)).body;
    expect([otraVez.id, otraVez.isActive]).toEqual([pausada.id, true]);

    // Eliminada: con un reclamo que ya la usaba.
    const vieja = (await crear({ name: 'Electricidad' }).expect(201)).body;
    const reclamo = (
      await http().post('/api/tickets').set(auth(token)).send({ propertyId: casa.id, title: 'Sin luz', categoryId: vieja.id }).expect(201)
    ).body;
    await http().delete(`/api/ticket-categories/${vieja.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().ticketCategory.findUniqueOrThrow({ where: { id: vieja.id } });
    expect([fila.deletedAt instanceof Date, fila.deletedById, fila.isActive]).toEqual([true, user.user.id, false]);
    const todas = (await http().get('/api/ticket-categories').query({ activeOnly: 'false' }).set(auth(token)).expect(200)).body;
    expect(todas.map((c: any) => c.id)).not.toContain(vieja.id);
    await http().patch(`/api/ticket-categories/${vieja.id}`).set(auth(token)).send({ isActive: true }).expect(404);
    await http().delete(`/api/ticket-categories/${vieja.id}`).set(auth(token)).expect(404);
    const nuevoReclamo = await http()
      .post('/api/tickets')
      .set(auth(token))
      .send({ propertyId: casa.id, title: 'Otra vez sin luz', categoryId: vieja.id })
      .expect(404);
    expect(nuevoReclamo.body.error).toBe('CATEGORY_NOT_FOUND');

    // El reclamo existente sigue mostrando su categoría.
    const detalle = (await http().get(`/api/tickets/${reclamo.id}`).set(auth(token)).expect(200)).body;
    expect(detalle.category?.name).toBe('Electricidad');

    // El nombre queda libre: una categoría nueva, otra fila; dos vivas con el mismo nombre siguen chocando.
    const nueva = (await crear({ name: 'Electricidad' }).expect(201)).body;
    expect(nueva.id).not.toBe(vieja.id);
    expect((await crear({ name: 'Electricidad' }).expect(400)).body.error).toBe('DUPLICATE_CATEGORY');
  });

  it('CP-3619 — contra el motor real, el código de producción no borra en duro servicios ni categorías, e includeDeleted() los encuentra', async () => {
    const { accessToken: token } = await admin('cp3619');
    const casa = await propiedad(token);
    const s = await servicio(token, casa.id);
    const c = (await http().post('/api/ticket-categories').set(auth(token)).send({ name: 'Agua' }).expect(201)).body;
    const base = prisma.baseClient as any;
    await expect(base.service.delete({ where: { id: s.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.ticketCategory.deleteMany({ where: { id: c.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/services/${s.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/ticket-categories/${c.id}`).set(auth(token)).expect(200);
    expect(await base.service.findFirst({ where: { id: s.id } })).toBeNull();
    expect(await base.ticketCategory.findFirst({ where: { id: c.id } })).toBeNull();
    expect((await base.service.findFirst({ where: { id: s.id, ...includeDeleted() } }))?.id).toBe(s.id);
    expect((await base.ticketCategory.findFirst({ where: { id: c.id, ...includeDeleted() } }))?.id).toBe(c.id);
  });
});
