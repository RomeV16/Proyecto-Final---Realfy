import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyOperationType,
  PropertyState,
  PropertyType,
  UserRole,
} from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
  createPortalInvitation,
  portalSetPassword,
} from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

/**
 * Eliminación lógica de personas, propiedades, interesados y proveedores (ADR-0020),
 * contra el motor real y con las columnas reales: lo eliminado desaparece de lo vigente,
 * queda en los históricos con `deletedAt`, no se puede dar de alta otra vez con su CUIT o
 * su referencia, y el código de producción no lo puede borrar en duro.
 */
describe('Eliminación lógica de personas, propiedades, interesados y proveedores (e2e)', () => {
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
  const idsOf = (body: any): string[] => (body.items ?? body.data ?? body).map((r: any) => r.id);

  async function admin(prefix: string) {
    return registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }

  async function withRole(tenantId: string, prefix: string, role: UserRole) {
    const email = `${role.toLowerCase()}@${prefix}.test`;
    await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role, firstName: 'Usuario', lastName: role });
    return (await loginUser(app, email, 'Password123!')).accessToken;
  }

  async function persona(token: string, firstName: string, extra: Record<string, unknown> = {}, role?: PersonRole) {
    const res = await http().post('/api/persons').set(auth(token)).send({ firstName, lastName: 'Prueba', ...extra }).expect(201);
    if (role) await http().post(`/api/persons/${res.body.id}/roles`).set(auth(token)).send({ role }).expect(201);
    return res.body;
  }

  async function propiedad(token: string, title: string, extra: Record<string, unknown> = {}) {
    const res = await http().post('/api/properties').set(auth(token)).send({ title, type: PropertyType.Departamento, ...extra }).expect(201);
    return res.body;
  }

  async function interesado(token: string, personId: string) {
    const pipelines = await http().get('/api/pipelines').set(auth(token)).expect(200);
    const res = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ personId, pipelineId: pipelines.body[0].id, source: 'WebInquiry' })
      .expect(201);
    return res.body;
  }

  /** Un contrato cerrado (Rescindido): no impide eliminar a sus partes ni a su propiedad. */
  async function contratoCerrado(token: string, propertyId: string, ownerId: string, tenantPersonId: string) {
    const res = await http()
      .post('/api/contracts')
      .set(auth(token))
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Borrador,
        startDate: '2025-01-01T00:00:00.000Z',
        endDate: '2026-01-01T00:00:00.000Z',
        rentAmount: '150000.00',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        persons: [
          { personId: ownerId, role: PersonRole.Propietario },
          { personId: tenantPersonId, role: PersonRole.Inquilino },
        ],
      })
      .expect(201);
    await rawPrisma().contract.update({ where: { id: res.body.id }, data: { status: ContractStatus.Rescindido, isActive: false } });
    return res.body;
  }

  it('CP-1741 — cada entidad eliminada sale de su listado, queda con deletedAt y deletedBy, y la ficha histórica del contrato la sigue mostrando', async () => {
    const user = await admin('cp1741');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenia', {}, PersonRole.Propietario);
    const inquilino = await persona(token, 'Inquilino', {}, PersonRole.Inquilino);
    const property = await propiedad(token, 'Casa histórica');
    const contrato = await contratoCerrado(token, property.id, owner.id, inquilino.id);
    const lead = await interesado(token, owner.id);
    const proveedor = (
      await http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Pro', lastName: 'Veedor', rubros: ['Gas'], coverageZones: ['CABA'] })
        .expect(201)
    ).body;

    await http().delete(`/api/persons/${inquilino.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${property.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/providers/${proveedor.id}`).set(auth(token)).expect(200);

    // El proveedor eliminado es una persona eliminada: también aparece entre las personas eliminadas.
    const cases: Array<[string, string, string[]]> = [
      ['/api/persons', inquilino.id, [inquilino.id, proveedor.id]],
      ['/api/properties', property.id, [property.id]],
      ['/api/leads', lead.id, [lead.id]],
      ['/api/providers', proveedor.id, [proveedor.id]],
    ];
    for (const [url, id, deleted] of cases) {
      expect(idsOf((await http().get(url).set(auth(token)).expect(200)).body)).not.toContain(id);
      const only = (await http().get(`${url}?deleted=only`).set(auth(token)).expect(200)).body;
      expect(idsOf(only).sort()).toEqual([...deleted].sort());
      for (const row of only.items ?? only.data) {
        expect(row.deletedAt).toEqual(expect.any(String));
        expect(row.deletedBy).toEqual({ id: user.user.id, name: 'Ada Admin' });
      }
      expect(idsOf((await http().get(`${url}?deleted=include`).set(auth(token)).expect(200)).body)).toContain(id);
    }

    // La ficha propia existe, marcada; editarla ya no se puede.
    const ficha = await http().get(`/api/persons/${inquilino.id}`).set(auth(token)).expect(200);
    expect(ficha.body).toMatchObject({ isActive: false, deletedById: user.user.id, deletedBy: { name: 'Ada Admin' } });
    expect(ficha.body.deletedAt).toEqual(expect.any(String));
    await http().patch(`/api/persons/${inquilino.id}`).set(auth(token)).send({ notes: 'x' }).expect(404);
    const fichaPropiedad = await http().get(`/api/properties/${property.id}`).set(auth(token)).expect(200);
    expect(fichaPropiedad.body.deletedAt).toEqual(expect.any(String));
    expect((await http().get(`/api/leads/${lead.id}`).set(auth(token)).expect(200)).body.deletedAt).toEqual(expect.any(String));
    expect((await http().get(`/api/providers/${proveedor.id}`).set(auth(token)).expect(200)).body.deletedAt).toEqual(expect.any(String));

    // Histórico: el contrato sigue mostrando a la parte y a la propiedad eliminadas, con su marca.
    const detalle = await http().get(`/api/contracts/${contrato.id}`).set(auth(token)).expect(200);
    expect(detalle.body.property).toMatchObject({ id: property.id, title: 'Casa histórica' });
    expect(detalle.body.property.deletedAt).toEqual(expect.any(String));
    const parte = detalle.body.persons.find((p: any) => p.personId === inquilino.id);
    expect(parte.person.deletedAt).toEqual(expect.any(String));
    const listado = await http().get('/api/contracts').set(auth(token)).expect(200);
    expect(listado.body.items.find((c: any) => c.id === contrato.id).property.deletedAt).toEqual(expect.any(String));

    // Selectores (búsqueda) y panel.
    const busqueda = await http().get('/api/persons?search=Inquilino').set(auth(token)).expect(200);
    expect(idsOf(busqueda.body)).not.toContain(inquilino.id);
    const panel = await http().get('/api/dashboard/stats').set(auth(token)).expect(200);
    expect(panel.body.totalProperties).toBe(0);
  });

  it('CP-1742 — deleted=only queda para quien puede eliminar; include y la equivalencia con isActive siguen andando', async () => {
    const user = await admin('cp1742');
    const token = user.accessToken;
    const ventas = await withRole(user.user.tenantId, 'cp1742', UserRole.Ventas);
    const lectura = await withRole(user.user.tenantId, 'cp1742', UserRole.Lectura);
    const viva = await persona(token, 'Viva');
    const baja = await persona(token, 'Baja');
    await http().delete(`/api/persons/${baja.id}`).set(auth(token)).expect(200);
    const lead = await interesado(token, viva.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);

    for (const url of ['/api/persons', '/api/properties', '/api/providers']) {
      const res = await http().get(`${url}?deleted=only`).set(auth(ventas)).expect(403);
      expect(res.body.error).toBe('DELETED_VIEW_FORBIDDEN');
    }
    // En interesados, Ventas puede eliminar y por eso ve los eliminados; Lectura no.
    expect(idsOf((await http().get('/api/leads?deleted=only').set(auth(ventas)).expect(200)).body)).toEqual([lead.id]);
    await http().get('/api/leads?deleted=only').set(auth(lectura)).expect(403);
    // include lo pide cualquiera con lectura (los selectores de históricos).
    expect(idsOf((await http().get('/api/persons?deleted=include').set(auth(lectura)).expect(200)).body)).toEqual(
      expect.arrayContaining([viva.id, baja.id]),
    );
    await http().get('/api/persons?deleted=todos').set(auth(token)).expect(400);

    // El parámetro anterior, durante una versión.
    expect(idsOf((await http().get('/api/persons?isActive=false').set(auth(token)).expect(200)).body)).toEqual([baja.id]);
    expect(idsOf((await http().get('/api/persons?isActive=true').set(auth(token)).expect(200)).body)).toEqual([viva.id]);
    expect(idsOf((await http().get('/api/persons?isActive=all').set(auth(token)).expect(200)).body)).toEqual(
      expect.arrayContaining([viva.id, baja.id]),
    );
    await http().get('/api/persons?isActive=false').set(auth(ventas)).expect(403);
    expect(idsOf((await http().get('/api/persons?isActive=all&deleted=exclude').set(auth(token)).expect(200)).body)).toEqual([viva.id]);
  });

  it('CP-1743 — el alta con el CUIT o la referencia de un eliminado se bloquea con su id, también al importar', async () => {
    const user = await admin('cp1743');
    const token = user.accessToken;
    const vieja = await persona(token, 'Vieja', { cuit: '20123456786', externalRef: 'P-VIEJA' });
    const casa = await propiedad(token, 'Casa vieja', { externalRef: 'U-VIEJA' });
    await http().delete(`/api/persons/${vieja.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);

    const porCuit = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Nueva', lastName: 'X', cuit: '20123456786' }).expect(409);
    expect(porCuit.body).toMatchObject({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: vieja.id });
    const porRef = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Nueva', lastName: 'X', externalRef: 'P-VIEJA' }).expect(409);
    expect(porRef.body).toMatchObject({ error: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED', personId: vieja.id });
    const otra = await persona(token, 'Otra');
    const cambio = await http().patch(`/api/persons/${otra.id}`).set(auth(token)).send({ cuit: '20123456786' }).expect(409);
    expect(cambio.body.error).toBe('PERSON_CUIT_BELONGS_TO_DELETED');
    const propRef = await http().post('/api/properties').set(auth(token)).send({ title: 'Otra casa', type: PropertyType.Casa, externalRef: 'U-VIEJA' }).expect(409);
    expect(propRef.body).toMatchObject({ error: 'PROPERTY_EXTERNAL_REF_BELONGS_TO_DELETED', propertyId: casa.id });
    // Con un dueño vivo sigue siendo el conflicto de siempre.
    await persona(token, 'Viva', { externalRef: 'P-VIVA' });
    const viva = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Dup', lastName: 'X', externalRef: 'P-VIVA' }).expect(409);
    expect(viva.body.error).toBe('EXTERNAL_REF_TAKEN');

    const lote = await http()
      .post('/api/import/batches')
      .set(auth(token))
      .send({
        dryRun: false,
        persons: [{ externalRef: 'P-VIEJA', firstName: 'Vieja', lastName: 'Importada' }],
        properties: [{ externalRef: 'U-VIEJA', type: 'Casa', street: 'Calle', number: '1', city: 'Cordoba' }],
        contracts: [],
      })
      .expect(201);
    const fila = (ref: string) => lote.body.rows.find((r: any) => r.externalRef === ref);
    expect(fila('P-VIEJA').errors[0]).toMatchObject({ code: 'EXTERNAL_REF_DELETED', field: 'externalRef' });
    expect(fila('U-VIEJA').errors[0]).toMatchObject({ code: 'EXTERNAL_REF_DELETED', field: 'externalRef' });
    expect(await rawPrisma().person.count({ where: { externalRef: 'P-VIEJA' } })).toBe(1);
  });

  it('CP-1744 — eliminar una persona arrastra solo a sus interesados vivos, con deletedVia', async () => {
    const user = await admin('cp1744');
    const token = user.accessToken;
    const p = await persona(token, 'Con interesados');
    const vivo = await interesado(token, p.id);
    const antes = await interesado(token, p.id);
    await http().delete(`/api/leads/${antes.id}`).set(auth(token)).expect(200);
    const antesRow = await rawPrisma().lead.findUniqueOrThrow({ where: { id: antes.id } });

    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    const persona_ = await rawPrisma().person.findUniqueOrThrow({ where: { id: p.id } });
    const arrastrado = await rawPrisma().lead.findUniqueOrThrow({ where: { id: vivo.id } });
    expect(arrastrado).toMatchObject({ deletedVia: p.id, isActive: false, deletedById: user.user.id });
    expect(arrastrado.deletedAt).toEqual(persona_.deletedAt);
    const yaEliminado = await rawPrisma().lead.findUniqueOrThrow({ where: { id: antes.id } });
    expect(yaEliminado.deletedVia).toBeNull();
    expect(yaEliminado.deletedAt).toEqual(antesRow.deletedAt);
    expect(idsOf((await http().get('/api/leads').set(auth(token)).expect(200)).body)).toEqual([]);
  });

  it('CP-1745 — eliminar un proveedor elimina a su persona y no toca la pausa del perfil; pausado no es eliminado', async () => {
    const user = await admin('cp1745');
    const token = user.accessToken;
    const nuevo = async (lastName: string) =>
      (
        await http()
          .post('/api/providers')
          .set(auth(token))
          .send({ firstName: 'Pro', lastName, rubros: ['Plomería'], coverageZones: ['CABA'] })
          .expect(201)
      ).body;
    const pausado = await nuevo('Pausado');
    const baja = await nuevo('Eliminado');
    await http().patch(`/api/providers/${pausado.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    await http().delete(`/api/providers/${baja.id}`).set(auth(token)).expect(200);

    const bajaRow = await rawPrisma().person.findUniqueOrThrow({ where: { id: baja.id }, include: { providerProfile: true } });
    expect(bajaRow.deletedAt).not.toBeNull();
    expect(bajaRow.providerProfile!.isActive).toBe(true);
    const pausadoRow = await rawPrisma().person.findUniqueOrThrow({ where: { id: pausado.id }, include: { providerProfile: true } });
    expect(pausadoRow.deletedAt).toBeNull();
    expect(pausadoRow.providerProfile!.isActive).toBe(false);

    expect(idsOf((await http().get('/api/providers?isActive=false').set(auth(token)).expect(200)).body)).toEqual([pausado.id]);
    expect(idsOf((await http().get('/api/providers?isActive=true').set(auth(token)).expect(200)).body)).toEqual([]);
    expect(idsOf((await http().get('/api/providers?deleted=only').set(auth(token)).expect(200)).body)).toEqual([baja.id]);
    // La persona del proveedor eliminado tampoco está en personas.
    expect(idsOf((await http().get('/api/persons').set(auth(token)).expect(200)).body)).not.toContain(baja.id);
  });

  it('CP-1746 — la unión deja a la unida eliminada con mergedIntoId, y unir a una eliminada da 409', async () => {
    const user = await admin('cp1746');
    const token = user.accessToken;
    const keep = await persona(token, 'Ana', { email: 'ana@cp1746.test' });
    const dup = await persona(token, 'Ana bis', { cuit: '20123456786' });
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);

    const merged = await rawPrisma().person.findUniqueOrThrow({ where: { id: dup.id } });
    expect(merged).toMatchObject({ mergedIntoId: keep.id, isActive: false, cuit: null, deletedById: user.user.id });
    expect(merged.deletedAt).not.toBeNull();
    expect((await http().get(`/api/persons/${dup.id}`).set(auth(token)).expect(200)).body.mergedIntoId).toBe(keep.id);
    expect(idsOf((await http().get('/api/persons').set(auth(token)).expect(200)).body)).toEqual([keep.id]);

    const otra = await persona(token, 'Tercera');
    const res = await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: otra.id, mergeIds: [dup.id] }).expect(409);
    expect(res.body.error).toBe('MERGE_CONFLICT');
  });

  it('CP-1747 — el portal rechaza el ingreso y la renovación de sesión de una persona eliminada', async () => {
    const user = await admin('cp1747');
    const token = user.accessToken;
    const p = await persona(token, 'Portal', { email: 'portal@cp1747.test' }, PersonRole.Inquilino);
    const invitation = await createPortalInvitation(app, token, p.id);
    const { tokens } = await portalSetPassword(app, invitation.token, 'PortalPass123!');
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    await http().post('/api/portal/auth/refresh').send({ refreshToken: tokens.refreshToken }).expect(401);
    // Aunque el token no se hubiera revocado, la persona eliminada no renueva la sesión.
    await rawPrisma().portalRefreshToken.updateMany({ where: { personId: p.id }, data: { isRevoked: false } });
    const renovar = await http().post('/api/portal/auth/refresh').send({ refreshToken: tokens.refreshToken }).expect(401);
    expect(renovar.body.error).toBe('PERSON_INACTIVE');
    await http().post('/api/portal/auth/login').send({ email: 'portal@cp1747.test', password: 'PortalPass123!' }).expect(401);
  });

  it('CP-1748 — el portal público no muestra una propiedad eliminada ni vincula la consulta a una persona eliminada', async () => {
    const user = await admin('cp1748');
    const token = user.accessToken;
    const slug = 'inmobiliaria-cp1748';
    await http().patch(`/api/tenants/${user.user.tenantId}`).set(auth(token)).send({ slug }).expect(200);
    const casa = await propiedad(token, 'Publicada', { street: 'Calle', number: '1', city: 'Cordoba' });
    const op = await http()
      .post(`/api/properties/${casa.id}/operations`)
      .set(auth(token))
      .send({ operationType: PropertyOperationType.Alquiler, price: 1000, currency: 'ARS' })
      .expect(201);
    await http().patch(`/api/properties/${casa.id}/operations/${op.body.id}/state`).set(auth(token)).send({ toState: PropertyState.Disponible }).expect(200);
    await http()
      .put(`/api/properties/${casa.id}/listings`)
      .set(auth(token))
      .send({ listings: [{ operationType: PropertyOperationType.Alquiler, portal: 'micrositio', status: 'Publicado' }] })
      .expect(200);
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([casa.id]);

    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([]);
    await http().get(`/api/public/${slug}/properties/${casa.id}`).expect(404);

    const vieja = await persona(token, 'Lucia', { email: 'lucia@cp1748.test' });
    await http().delete(`/api/persons/${vieja.id}`).set(auth(token)).expect(200);
    const consulta = await http()
      .post(`/api/public/${slug}/inquiries`)
      .send({ firstName: 'Lucia', lastName: 'Nueva', email: 'lucia@cp1748.test', message: 'Hola, quisiera una visita.' })
      .expect(201);
    const lead = await rawPrisma().lead.findUniqueOrThrow({ where: { id: consulta.body.id } });
    expect(lead.personId).not.toBe(vieja.id);
  });

  it('CP-1749 — contra el motor real, el código de producción no borra en duro y las lecturas por clave única ocultan lo eliminado', async () => {
    const user = await admin('cp1749');
    const token = user.accessToken;
    const tenantId = user.user.tenantId;
    const p = await persona(token, 'Clave', { cuit: '20123456786' });
    const casa = await propiedad(token, 'Casa clave');
    const lead = await interesado(token, p.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    for (const db of [prisma.client, prisma.baseClient] as any[]) {
      await expect(db.person.delete({ where: { id: p.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
      await expect(db.property.deleteMany({ where: { id: casa.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
      await expect(db.lead.deleteMany({})).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
      await expect(
        db.tenant.update({ where: { id: tenantId }, data: { persons: { deleteMany: {} } } }),
      ).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    }
    const base: any = prisma.baseClient;
    // Por clave única: el id y el CUIT (tenantId + cuit) no encuentran a la eliminada...
    expect(await base.person.findUnique({ where: { id: p.id } })).toBeNull();
    expect(await base.person.findUnique({ where: { tenantId_cuit: { tenantId, cuit: '20123456786' } } })).toBeNull();
    expect(await base.lead.findUnique({ where: { id: lead.id } })).toBeNull();
    // ...salvo que se pida con includeDeleted(), que llega al motor sin el centinela.
    const found = await base.person.findUnique({ where: { tenantId_cuit: { tenantId, cuit: '20123456786' }, ...includeDeleted() } });
    expect(found!.id).toBe(p.id);
    expect(found!.deletedAt).toBeInstanceOf(Date);
    // Una actualización por clave única de algo eliminado no lo toca (P2025).
    await expect(base.person.update({ where: { id: p.id }, data: { notes: 'no' } })).rejects.toMatchObject({ code: 'P2025' });
    expect(await base.person.updateMany({ where: { id: p.id }, data: { notes: 'no' } })).toEqual({ count: 0 });
    // Lo vivo sigue respondiendo igual.
    expect((await base.property.findUnique({ where: { id: casa.id } }))!.id).toBe(casa.id);
    // Las filas siguen en la base.
    expect(await rawPrisma().person.count({ where: { id: p.id } })).toBe(1);
    expect((await rawPrisma().person.findUniqueOrThrow({ where: { id: p.id } })).notes).toBeNull();
  });
});
