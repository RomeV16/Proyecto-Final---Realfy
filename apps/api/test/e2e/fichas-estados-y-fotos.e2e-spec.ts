import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { MediaService } from '../../src/common/media/media.service';
import { PropertiesService } from '../../src/modules/properties/properties.service';
import { ContractsService } from '../../src/modules/contracts/contracts.service';
import * as removable from '../../src/common/errors/assert-person-removable';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyOperationType,
  PropertyState,
  PropertyType,
} from '@realfy/shared';

/**
 * Barrera para forzar el cruce de pedidos: cada pedido espera a que lleguen `size` (o a que pasen `timeoutMs`) antes
 * de seguir. Con el bloqueo por propiedad el segundo pedido no llega mientras el primero espera: se le acaba el
 * tiempo y sigue; sin el bloqueo todos llegan juntos y se pisan, y las pruebas fallan.
 */
function crossingGate() {
  let size = 0;
  let waiting: Array<() => void> = [];
  return {
    arm(n: number) {
      size = n;
      waiting = [];
    },
    disarm() {
      size = 0;
      waiting.splice(0).forEach((release) => release());
    },
    async pass(timeoutMs = 500) {
      if (size <= 1) return;
      await new Promise<void>((resolve) => {
        const release = () => resolve();
        waiting.push(release);
        if (waiting.length >= size) waiting.splice(0).forEach((r) => r());
        else setTimeout(release, timeoutMs);
      });
    },
  };
}

describe('Estados de la operación, fotos y proveedores de las fichas (e2e)', () => {
  const gate = crossingGate();
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    // No hay almacenamiento en las pruebas: el procesamiento y el borrado de archivos se simulan.
    const media = app.get(MediaService);
    jest.spyOn(media, 'processAndUpload').mockImplementation(async (_file, prefix: string) => ({
      originalKey: `${prefix}/original.jpg`,
      thumbnailKey: `${prefix}/thumb.jpg`,
      url: `http://archivos.test/${prefix}/original.jpg`,
      thumbnailUrl: `http://archivos.test/${prefix}/thumb.jpg`,
      width: 10,
      height: 10,
      sizeBytes: 1,
    }));
    jest.spyOn(media, 'deleteMedia').mockResolvedValue(undefined);

    // La barrera cruza los pedidos en dos puntos: al entrar a la sección crítica y en medio de la normalización.
    const proto = PropertiesService.prototype as any;
    const lock = proto.lockProperty;
    jest.spyOn(proto, 'lockProperty').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      await gate.pass();
      return lock.apply(this, args);
    });
    // Y al tomar el bloqueo de la propiedad para ocupar: dos contratos activos a la vez llegan juntos.
    const rentalLock = (ContractsService.prototype as any).lockRentalProperty;
    jest.spyOn(ContractsService.prototype as any, 'lockRentalProperty').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      await gate.pass();
      return rentalLock.apply(this, args);
    });
    // Y al bloquear la fila de una persona para quitarle un rol o darla de baja: dos quitas a la vez llegan juntas.
    const realLockForRemoval = removable.lockForRemoval;
    jest.spyOn(removable, 'lockForRemoval').mockImplementation(async (...args: Parameters<typeof realLockForRemoval>) => {
      await gate.pass();
      return realLockForRemoval(...args);
    });
    const normalize = proto.normalizeGallery;
    jest.spyOn(proto, 'normalizeGallery').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      await gate.pass(300);
      return normalize.apply(this, args);
    });
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const user = await registerUser(app, {
      email: `admin-${Date.now()}@estados.test`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    token = user.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const http = () => request(app.getHttpServer());
  const post = (url: string, body: object = {}) => http().post(`/api${url}`).set(auth()).send(body);
  const patch = (url: string, body: object) => http().patch(`/api${url}`).set(auth()).send(body);
  const get = (url: string) => http().get(`/api${url}`).set(auth());

  async function propertyWithOperation(operationType = PropertyOperationType.Alquiler) {
    const property = (
      await post('/properties', {
        title: 'Depto de prueba',
        type: PropertyType.Departamento,
        initialOperation: { operationType, state: PropertyState.Disponible },
      }).expect(201)
    ).body;
    return { propertyId: property.id as string, operationId: property.operations[0].id as string, tenantId: property.tenantId as string };
  }

  const setState = (operationId: string, state: PropertyState) =>
    rawPrisma().propertyOperation.update({ where: { id: operationId }, data: { state } });

  const move = (p: { propertyId: string; operationId: string }, toState: string) =>
    patch(`/properties/${p.propertyId}/operations/${p.operationId}/state`, { toState });

  async function activeContract(propertyId: string, contractType: ContractType = ContractType.Alquiler) {
    const person = async (firstName: string, role: PersonRole) => {
      const created = (await post('/persons', { firstName, lastName: 'Prueba' }).expect(201)).body;
      await post(`/persons/${created.id}/roles`, { role }).expect(201);
      return created.id as string;
    };
    const lessor = await person('Olga', PersonRole.Propietario);
    const tenant = await person('Tomás', PersonRole.Inquilino);
    return (
      await post('/contracts', {
        propertyId,
        contractType,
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
      }).expect(201)
    ).body.id as string;
  }

  // ─── Reglas de los cambios de estado a mano ──────────

  describe('cambios de estado a mano', () => {
    it('CP-2157 — no se archiva una propiedad con un contrato activo', async () => {
      const p = await propertyWithOperation();
      const contractId = await activeContract(p.propertyId);
      const res = await move(p, 'Archivado').expect(409);
      expect(res.body.error).toBe('ARCHIVE_WITH_ACTIVE_CONTRACT');
      expect(res.body.contracts[0].id).toBe(contractId);
    });

    it('CP-2459 — archivar una operación solo la retiene el contrato que la ocupa: se puede archivar la venta de una propiedad alquilada', async () => {
      const p = await propertyWithOperation();
      await activeContract(p.propertyId);
      const sale = (await post(`/properties/${p.propertyId}/operations`, { operationType: PropertyOperationType.Venta, state: PropertyState.Disponible }).expect(201)).body;
      const archived = await patch(`/properties/${p.propertyId}/operations/${sale.id}/state`, { toState: 'Archivado' }).expect(200);
      expect(archived.body.state).toBe('Archivado');
      expect((await move(p, 'Archivado').expect(409)).body.error).toBe('ARCHIVE_WITH_ACTIVE_CONTRACT');
    });

    it('CP-2460 — un contrato de alquiler temporario fija Ocupado en la operación temporaria y la retiene', async () => {
      const p = await propertyWithOperation(PropertyOperationType.Temporario);
      await activeContract(p.propertyId, ContractType.AlquilerTemporario);
      const op = await rawPrisma().propertyOperation.findUniqueOrThrow({ where: { id: p.operationId } });
      expect(op.state).toBe('Ocupado');
      expect((await move(p, 'Disponible').expect(409)).body.error).toBe('STATE_HELD_BY_ACTIVE_CONTRACT');
      expect((await move(p, 'Archivado').expect(409)).body.error).toBe('ARCHIVE_WITH_ACTIVE_CONTRACT');
    });

    it('CP-2158 — no se sale de Alquilado mientras haya un contrato activo', async () => {
      const p = await propertyWithOperation();
      await activeContract(p.propertyId);
      await setState(p.operationId, PropertyState.Alquilado);
      const res = await move(p, 'Disponible').expect(409);
      expect(res.body.error).toBe('STATE_HELD_BY_ACTIVE_CONTRACT');
      const op = await rawPrisma().propertyOperation.findUniqueOrThrow({ where: { id: p.operationId } });
      expect(op.state).toBe('Alquilado');
    });

    it('CP-2159 — no se entra a Alquilado sin un contrato activo', async () => {
      const p = await propertyWithOperation();
      await setState(p.operationId, PropertyState.Reservado);
      const res = await move(p, 'Alquilado').expect(409);
      expect(res.body.error).toBe('STATE_NEEDS_ACTIVE_CONTRACT');
    });

    it('CP-2160 — no se pasa a Vendido sin una venta escriturada, y con ella sí', async () => {
      const p = await propertyWithOperation(PropertyOperationType.Venta);
      await setState(p.operationId, PropertyState.Reservado);
      const res = await move(p, 'Vendido').expect(409);
      expect(res.body.error).toBe('STATE_NEEDS_CLOSED_SALE');
      await rawPrisma().salesOperation.create({
        data: { tenantId: p.tenantId, propertyId: p.propertyId, status: 'Escriturada' },
      });
      const ok = await move(p, 'Vendido').expect(200);
      expect(ok.body.state).toBe('Vendido');
    });

    it('CP-2161 — un cambio permitido queda en la auditoría con el estado de antes y el de después', async () => {
      const p = await propertyWithOperation();
      await move(p, 'Suspendido').expect(200);
      const rows = await rawPrisma().auditLog.findMany({ where: { entity: 'PropertyOperation', entityId: p.operationId } });
      expect(rows).toHaveLength(1);
      const changes = rows[0].changes as any;
      expect(rows[0].action).toBe('UPDATE');
      expect(changes.before.state).toBe('Disponible');
      expect(changes.after.state).toBe('Suspendido');
    });

    it('CP-2161 — un cambio que la máquina de estados no permite sigue dando 400 y no audita', async () => {
      const p = await propertyWithOperation();
      const res = await move(p, 'Vendido').expect(400);
      expect(res.body.error).toBe('INVALID_TRANSITION');
      const rows = await rawPrisma().auditLog.findMany({ where: { entity: 'PropertyOperation', entityId: p.operationId } });
      expect(rows).toHaveLength(0);
    });
  });

  // ─── Alta atómica ────────────────────────────────────

  it('CP-2071 — si la operación inicial falla a mitad de la transacción no queda ni la propiedad ni su precio', async () => {
    // El importe desborda la columna decimal: la propiedad ya se había insertado cuando falla la operación.
    const res = await post('/properties', {
      title: 'No debería existir',
      type: PropertyType.Casa,
      price: 100,
      initialOperation: { operationType: PropertyOperationType.Venta, price: 1e18 },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await rawPrisma().property.count()).toBe(0);
    expect(await rawPrisma().priceHistory.count()).toBe(0);
    expect(await rawPrisma().propertyOperation.count()).toBe(0);
  });

  // ─── Fotos con pedidos simultáneos ───────────────────

  describe('fotos con pedidos simultáneos', () => {
    const upload = (propertyId: string, name: string) =>
      http()
        .post(`/api/properties/${propertyId}/media`)
        .set(auth())
        .attach('file', Buffer.from('x'), { filename: name, contentType: 'image/jpeg' });

    const gallery = async (propertyId: string) =>
      rawPrisma().propertyMedia.findMany({ where: { propertyId }, orderBy: { sortOrder: 'asc' } });

    afterEach(() => gate.disarm());

    it('CP-2162 — cinco subidas a la vez a una galería vacía dejan posiciones distintas y una sola portada, la primera', async () => {
      const p = await propertyWithOperation();
      gate.arm(5);
      const results = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((n) => upload(p.propertyId, `${n}.jpg`)));
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      const rows = await gallery(p.propertyId);
      expect(rows.map((r) => r.sortOrder)).toEqual([0, 1, 2, 3, 4]);
      expect(rows.filter((r) => r.isPrimary)).toHaveLength(1);
      expect(rows[0].isPrimary).toBe(true);
    });

    it('CP-2163 — borrar la portada mientras se sube otra foto no deja la galería sin portada ni con dos', async () => {
      const p = await propertyWithOperation();
      const first = (await upload(p.propertyId, 'a.jpg').expect(201)).body;
      await upload(p.propertyId, 'b.jpg').expect(201);
      gate.arm(2);
      const [removed, added] = await Promise.all([
        http().delete(`/api/properties/${p.propertyId}/media/${first.id}`).set(auth()),
        upload(p.propertyId, 'c.jpg'),
      ]);
      expect(removed.status).toBe(200);
      expect(added.status).toBe(201);
      const rows = await gallery(p.propertyId);
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.sortOrder)).toEqual([0, 1]);
      expect(rows.map((r) => r.isPrimary)).toEqual([true, false]);
    });

    it('CP-2164 — reordenar mientras otra persona borra una foto no da 500', async () => {
      const p = await propertyWithOperation();
      const ids: string[] = [];
      for (const n of ['a', 'b', 'c']) ids.push((await upload(p.propertyId, `${n}.jpg`).expect(201)).body.id);
      gate.arm(2);
      const [reordered, removed] = await Promise.all([
        patch(`/properties/${p.propertyId}/media/reorder`, { mediaIds: [ids[2], ids[1], ids[0]] }),
        http().delete(`/api/properties/${p.propertyId}/media/${ids[1]}`).set(auth()),
      ]);
      expect(reordered.status).toBe(200);
      expect(removed.status).toBe(200);
      const rows = await gallery(p.propertyId);
      expect(rows.map((r) => r.sortOrder)).toEqual([0, 1]);
      expect(rows.filter((r) => r.isPrimary)).toHaveLength(1);
      expect(rows[0].isPrimary).toBe(true);
    });

    it('CP-2165 — borrar una foto deja una fila de auditoría con la foto completa', async () => {
      const p = await propertyWithOperation();
      const photo = (await upload(p.propertyId, 'a.jpg').expect(201)).body;
      await http().delete(`/api/properties/${p.propertyId}/media/${photo.id}`).set(auth()).expect(200);
      const rows = await rawPrisma().auditLog.findMany({ where: { entity: 'PropertyMedia', entityId: photo.id } });
      expect(rows.map((r) => r.action)).toContain('DELETE');
      expect((rows.find((r) => r.action === 'DELETE')!.changes as any).before.id).toBe(photo.id);
    });
  });

  // ─── Proveedores ─────────────────────────────────────

  describe('proveedores', () => {
    const createProvider = async (extra: Record<string, unknown> = {}) =>
      (await post('/providers', { firstName: 'Tito', lastName: 'Plomero', rubros: ['Plomería'], coverageZones: ['Centro'], ...extra }).expect(201)).body;

    it('CP-2154 — el atajo bancario se rechaza al editar un proveedor y no cambia nada', async () => {
      const provider = await createProvider();
      const res = await patch(`/providers/${provider.id}`, { phone: '1111', bankName: 'Banco', cbu: '0000000000000000000001' }).expect(400);
      expect(res.body.error).toBe('BANK_FIELDS_NOT_ON_UPDATE');
      const detail = (await get(`/providers/${provider.id}`).expect(200)).body;
      expect(detail.phone).toBeNull();
    });

    it('CP-2153 — eliminar a quien solo es proveedor da de baja a la persona y lo audita', async () => {
      const provider = await createProvider();
      const res = await http().delete(`/api/providers/${provider.id}`).set(auth()).expect(200);
      expect(res.body).toMatchObject({ deleted: true, scope: 'person' });
      const rows = await rawPrisma().auditLog.findMany({ where: { entityId: provider.id, action: 'DELETE' } });
      expect(rows.length).toBeGreaterThan(0);
      const listed = (await get('/providers').expect(200)).body.data;
      expect(listed).toHaveLength(0);
    });

    it('CP-2153 — si la persona tiene otros roles solo se da de baja el perfil y la persona sigue activa', async () => {
      const provider = await createProvider();
      await rawPrisma().personRoleAssignment.upsert({
        where: { personId_role: { personId: provider.id, role: PersonRole.Garante } },
        create: { personId: provider.id, role: PersonRole.Garante, tenantId: provider.tenantId },
        update: {},
      });
      const res = await http().delete(`/api/providers/${provider.id}`).set(auth()).expect(200);
      expect(res.body.scope).toBe('profile');
      const person = (await get(`/persons/${provider.id}`).expect(200)).body;
      expect(person.isActive).toBe(true);
      expect(person.roles.map((r: any) => r.role)).toEqual([PersonRole.Garante]);
      expect((await get('/providers').expect(200)).body.data.map((p: any) => p.id)).not.toContain(provider.id);
    });

    const ticketFor = async (provider: any, status: string, providerId: string | null) => {
      const property = (await post('/properties', { title: `Depto ${status}`, type: PropertyType.Departamento }).expect(201)).body;
      const category = await rawPrisma().ticketCategory.create({ data: { tenantId: provider.tenantId, name: `Cat ${Date.now()}${Math.random()}` } });
      return rawPrisma().ticket.create({
        data: { tenantId: provider.tenantId, propertyId: property.id, categoryId: category.id, title: 'Reclamo', description: 'x', status, providerId } as any,
      });
    };

    it('CP-2462 — quitar el rol Proveedor (con otros roles) desde la ficha de la persona pasa por la misma baja: bloqueos, auditoría y perfil con su propia baja', async () => {
      const provider = await createProvider();
      await post(`/persons/${provider.id}/roles`, { role: PersonRole.Propietario }).expect(201);
      const ticket = await ticketFor(provider, 'ProveedorAsignado', provider.id);
      const detail = (await get(`/persons/${provider.id}`).expect(200)).body;
      const role = detail.roles.find((r: any) => r.role === PersonRole.Proveedor);
      const blocked = await http().delete(`/api/persons/${provider.id}/roles/${role.id}`).set(auth()).expect(409);
      expect(blocked.body.error).toBe('PROVIDER_HAS_OPEN_WORK');
      await rawPrisma().ticket.update({ where: { id: ticket.id }, data: { status: 'Cerrado' } });
      await http().delete(`/api/persons/${provider.id}/roles/${role.id}`).set(auth()).expect(200);
      const rows = await rawPrisma().auditLog.findMany({ where: { action: 'DELETE' } });
      expect(rows.some((r) => (r.changes as any)?.operation === 'provider-delete')).toBe(true);
      expect((await get('/providers').expect(200)).body.data).toHaveLength(0);
      // La persona sigue viva y el perfil quedó con su propia marca de eliminación.
      expect((await get(`/persons/${provider.id}`).expect(200)).body.deletedAt ?? null).toBeNull();
      const profile = await rawPrisma().providerProfile.findFirstOrThrow({ where: { personId: provider.id } });
      expect(profile.deletedAt).not.toBeNull();
    });

    it('CP-2472 — si Proveedor es el único rol, quitarlo responde 409 LAST_ROLE_USE_PERSON_REMOVAL y la persona y su perfil siguen intactos', async () => {
      const provider = await createProvider();
      const detail = (await get(`/persons/${provider.id}`).expect(200)).body;
      const role = detail.roles.find((r: any) => r.role === PersonRole.Proveedor);
      const res = await http().delete(`/api/persons/${provider.id}/roles/${role.id}`).set(auth()).expect(409);
      expect(res.body.error).toBe('LAST_ROLE_USE_PERSON_REMOVAL');
      expect((await get(`/persons/${provider.id}`).expect(200)).body.roles).toHaveLength(1);
      expect((await get('/providers').expect(200)).body.data).toHaveLength(1);
    });

    it('CP-2478 — dos quitas simultáneas de los dos últimos roles (Propietario y Proveedor) nunca dejan a la persona eliminada', async () => {
      const provider = await createProvider();
      await post(`/persons/${provider.id}/roles`, { role: PersonRole.Propietario }).expect(201);
      const detail = (await get(`/persons/${provider.id}`).expect(200)).body;
      const roleOf = (name: PersonRole) => detail.roles.find((r: any) => r.role === name).id as string;
      gate.arm(2);
      let results: Array<{ status: number; body: any }>;
      try {
        results = await Promise.all(
          [PersonRole.Propietario, PersonRole.Proveedor].map((role) =>
            http().delete(`/api/persons/${provider.id}/roles/${roleOf(role)}`).set(auth()),
          ),
        );
      } finally {
        gate.disarm();
      }
      expect(results.map((r) => r.status).filter((st) => st >= 500)).toEqual([]);
      const person = await rawPrisma().person.findUniqueOrThrow({ where: { id: provider.id } });
      expect(person.deletedAt).toBeNull();
      expect(person.isActive).toBe(true);
      const left = await rawPrisma().personRoleAssignment.findMany({ where: { personId: provider.id, deletedAt: null } });
      const rejected = results.filter((r) => r.status === 409);
      if (rejected.length > 0) {
        // La quita de Proveedor vio que solo quedaba ese rol: 409 y exactamente un rol.
        expect(rejected).toHaveLength(1);
        expect(rejected[0].body.error).toBe('LAST_ROLE_USE_PERSON_REMOVAL');
        expect(left.map((r) => r.role)).toEqual([PersonRole.Proveedor]);
      } else {
        // Se quitó primero Proveedor y después Propietario: la persona sigue viva y sin roles.
        expect(results.map((r) => r.status)).toEqual([200, 200]);
        expect(left).toHaveLength(0);
      }
    });

    it('CP-2473 — un rol Proveedor sin perfil se quita sin más y queda auditado', async () => {
      const person = (await post('/persons', { firstName: 'Sin', lastName: 'Perfil' }).expect(201)).body;
      const role = (await post(`/persons/${person.id}/roles`, { role: PersonRole.Proveedor }).expect(201)).body;
      await http().delete(`/api/persons/${person.id}/roles/${role.id}`).set(auth()).expect(200);
      expect((await get(`/persons/${person.id}`).expect(200)).body.roles).toHaveLength(0);
      const rows = await rawPrisma().auditLog.findMany({ where: { action: 'DELETE', entityId: role.id } });
      expect(rows.some((r) => (r.changes as any)?.operation === 'provider-role-without-profile')).toBe(true);
    });

    it('CP-2463 — no se asigna un ticket a un proveedor pausado (404) ni eliminado (409)', async () => {
      const provider = await createProvider();
      const ticket = await ticketFor(provider, 'Abierto', null);
      await patch(`/providers/${provider.id}`, { isActive: false }).expect(200);
      const paused = await post(`/tickets/${ticket.id}/assign-provider`, { providerId: provider.id });
      expect(paused.status).toBe(404);
      expect(paused.body.error).toBe('PROVIDER_NOT_FOUND');
      await patch(`/providers/${provider.id}`, { isActive: true }).expect(200);
      const resumed = await post(`/tickets/${ticket.id}/assign-provider`, { providerId: provider.id });
      expect(resumed.status).not.toBe(404);
      const other = await createProvider({ firstName: 'Otro' });
      await http().delete(`/api/providers/${other.id}`).set(auth()).expect(200);
      // Una persona eliminada es el 409 de los vínculos nuevos (PERSON_INACTIVE), no un 404.
      const removed = await post(`/tickets/${ticket.id}/assign-provider`, { providerId: other.id });
      expect(removed.status).toBe(409);
      expect(removed.body.error).toBe('PERSON_INACTIVE');

      // Con el perfil dado de baja y el rol vuelto a agregar a mano tampoco es proveedor: ni asignar ni presupuestar.
      const reAdded = await createProvider({ firstName: 'Readd' });
      await post(`/persons/${reAdded.id}/roles`, { role: PersonRole.Propietario }).expect(201);
      await http().delete(`/api/providers/${reAdded.id}`).set(auth()).expect(200);
      await post(`/persons/${reAdded.id}/roles`, { role: PersonRole.Proveedor }).expect(201);
      const fresh = await ticketFor(reAdded, 'Abierto', null);
      const assigned = await post(`/tickets/${fresh.id}/assign-provider`, { providerId: reAdded.id });
      expect([assigned.status, assigned.body.error]).toEqual([404, 'PROVIDER_NOT_FOUND']);
      const quoted = await post(`/tickets/${fresh.id}/quotes`, { providerId: reAdded.id, amount: '1000' });
      expect([quoted.status, quoted.body.error]).toEqual([404, 'PROVIDER_NOT_FOUND']);
    });

    it('CP-2851 (DEF-524) — con el perfil dado de baja y el rol vuelto a agregar, la persona viva no figura como proveedor: ficha 404, lista sin ella y edición 409', async () => {
      const provider = await createProvider({ firstName: 'Readd' });
      await post(`/persons/${provider.id}/roles`, { role: PersonRole.Propietario }).expect(201);
      await http().delete(`/api/providers/${provider.id}`).set(auth()).expect(200);
      await post(`/persons/${provider.id}/roles`, { role: PersonRole.Proveedor }).expect(201);

      expect((await get(`/providers/${provider.id}`)).status).toBe(404);
      for (const deleted of ['exclude', 'include', 'only']) {
        const body = (await get(`/providers?deleted=${deleted}`).expect(200)).body;
        expect((body.data as any[]).map((p) => p.id)).not.toContain(provider.id);
      }
      const edit = await patch(`/providers/${provider.id}`, { notes: 'x' });
      expect([edit.status, edit.body.error]).toEqual([409, 'PROVIDER_PROFILE_DELETED']);
    });

    it('CP-2454 — dar de alta de nuevo a quien ya existe (mismo CUIT) reutiliza la persona y reactiva su perfil', async () => {
      const first = await createProvider({ cuit: '20-12345678-6' });
      await patch(`/providers/${first.id}`, { isActive: false }).expect(200);
      const again = await post('/providers', { firstName: 'Tito', lastName: 'Plomero', cuit: '20-12345678-6', rubros: ['Gas'], coverageZones: ['Sur'] }).expect(201);
      expect(again.body.id).toBe(first.id);
      expect(again.body.providerProfile).toMatchObject({ isActive: true, rubros: ['Gas'] });
      expect(await rawPrisma().person.count({ where: { cuit: '20-12345678-6' } })).toBe(1);
      const dup = await post('/providers', { firstName: 'Tito', lastName: 'Plomero', cuit: '20-12345678-6', rubros: ['Gas'], coverageZones: ['Sur'] }).expect(409);
      expect(dup.body.error).toBe('PROVIDER_ALREADY_EXISTS');
    });

    it('CP-2152 — un proveedor con un ticket abierto no se elimina y la respuesta lo lista', async () => {
      const provider = await createProvider();
      const property = (await post('/properties', { title: 'Depto con reclamo', type: PropertyType.Departamento }).expect(201)).body;
      const category = await rawPrisma().ticketCategory.create({ data: { tenantId: provider.tenantId, name: 'Plomería' } });
      const ticket = await rawPrisma().ticket.create({
        data: {
          tenantId: provider.tenantId,
          propertyId: property.id,
          categoryId: category.id,
          title: 'Pérdida de agua',
          description: 'Gotea',
          status: 'ProveedorAsignado',
          providerId: provider.id,
        } as any,
      });
      const res = await http().delete(`/api/providers/${provider.id}`).set(auth()).expect(409);
      expect(res.body.error).toBe('PROVIDER_HAS_OPEN_WORK');
      expect(res.body.items[0]).toMatchObject({ entity: 'Ticket', id: ticket.id, label: 'Pérdida de agua', href: `/tickets/${ticket.id}` });
      await rawPrisma().ticket.update({ where: { id: ticket.id }, data: { status: 'Cerrado' } });
      await http().delete(`/api/providers/${provider.id}`).set(auth()).expect(200);
    });
  });

  // ─── Contratos activos simultáneos sobre la misma propiedad ──────────

  describe('contratos activos simultáneos', () => {
    const personWith = async (firstName: string, role: PersonRole) => {
      const created = (await post('/persons', { firstName, lastName: 'Prueba' }).expect(201)).body;
      await post(`/persons/${created.id}/roles`, { role }).expect(201);
      return created.id as string;
    };
    const body = (propertyId: string, lessor: string, tenant: string, status: ContractStatus) => ({
      propertyId,
      contractType: ContractType.Alquiler,
      status,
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
    });
    const settle = (results: Array<{ status: number; body: any }>) => {
      expect(results.map((r) => r.status).sort()).not.toContain(500);
      const ok = results.filter((r) => r.status === 201);
      const rejected = results.filter((r) => r.status !== 201);
      expect(ok).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect([400, 409]).toContain(rejected[0].status);
      expect(rejected[0].body.problems).toEqual([expect.objectContaining({ code: 'OVERLAPPING_CONTRACT' })]);
    };

    it('CP-2466 — dos altas de contrato activo a la vez sobre la misma propiedad: una se crea y la otra se rechaza por superposición, sin 500', async () => {
      const p = await propertyWithOperation();
      const lessor = await personWith('Olga', PersonRole.Propietario);
      const tenant = await personWith('Tomás', PersonRole.Inquilino);
      gate.arm(2);
      try {
        const results = await Promise.all(
          [0, 1].map(() => post('/contracts', body(p.propertyId, lessor, tenant, ContractStatus.Activo))),
        );
        settle(results);
      } finally {
        gate.disarm();
      }
      expect(await rawPrisma().contract.count({ where: { propertyId: p.propertyId, status: 'Activo' } })).toBe(1);
    });

    it('CP-2467 — dos activaciones a la vez de borradores de la misma propiedad: una activa y la otra se rechaza, sin 500', async () => {
      const p = await propertyWithOperation();
      const lessor = await personWith('Olga', PersonRole.Propietario);
      const tenant = await personWith('Tomás', PersonRole.Inquilino);
      const drafts = await Promise.all(
        [0, 1].map(async () => (await post('/contracts', body(p.propertyId, lessor, tenant, ContractStatus.Borrador)).expect(201)).body.id as string),
      );
      gate.arm(2);
      try {
        const results = await Promise.all(drafts.map((id) => post(`/contracts/${id}/activate`)));
        expect(results.map((r) => r.status)).not.toContain(500);
        expect(results.filter((r) => r.status === 201)).toHaveLength(1);
        const rejected = results.find((r) => r.status !== 201)!;
        expect([400, 409]).toContain(rejected.status);
        expect(rejected.body.problems).toEqual([expect.objectContaining({ code: 'OVERLAPPING_CONTRACT' })]);
      } finally {
        gate.disarm();
      }
    });
  });
});
