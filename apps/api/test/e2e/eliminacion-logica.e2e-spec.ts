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
import { SoftDeleteCoherenceService } from '../../src/common/prisma/soft-delete-coherence';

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
    const edicion = await http().patch(`/api/persons/${inquilino.id}`).set(auth(token)).send({ notes: 'x' }).expect(409);
    expect(edicion.body.error).toBe('PERSON_INACTIVE');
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
    // Se compara por dígitos: escrito con guiones choca igual con la eliminada.
    const conGuiones = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Nueva', lastName: 'X', cuit: '20-12345678-6' }).expect(409);
    expect(conGuiones.body).toMatchObject({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: vieja.id });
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
    // Aunque el token no se hubiera revocado ni vencido (la baja ahora también lo vence), la persona eliminada no renueva la sesión.
    await rawPrisma().portalRefreshToken.updateMany({ where: { personId: p.id }, data: { isRevoked: false, expiresAt: new Date(Date.now() + 86_400_000) } });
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
    const p = await persona(token, 'Clave', { cuit: '20123456786', externalRef: 'EXT-1749' });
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
    // Por clave única: el id y la referencia externa (tenantId + externalRef) no encuentran a la eliminada (el CUIT ya no es una clave del cliente: vive cifrado)...
    expect(await base.person.findUnique({ where: { id: p.id } })).toBeNull();
    expect(await base.person.findUnique({ where: { tenantId_externalRef: { tenantId, externalRef: 'EXT-1749' } } })).toBeNull();
    expect(await base.lead.findUnique({ where: { id: lead.id } })).toBeNull();
    // ...salvo que se pida con includeDeleted(), que llega al motor sin el centinela.
    const found = await base.person.findUnique({ where: { tenantId_externalRef: { tenantId, externalRef: 'EXT-1749' }, ...includeDeleted() } });
    expect(found!.id).toBe(p.id);
    expect(found!.cuit).toBe('20-12345678-6');
    expect(found!.deletedAt).toBeInstanceOf(Date);
    // Una actualización por clave única de algo eliminado no lo toca (P2025).
    await expect(base.person.update({ where: { id: p.id }, data: { notes: 'no' } })).rejects.toMatchObject({ code: 'P2025' });
    expect(await base.person.updateMany({ where: { id: p.id }, data: { notes: 'no' } })).toMatchObject({ count: 0 });
    // Lo vivo sigue respondiendo igual.
    expect((await base.property.findUnique({ where: { id: casa.id } }))!.id).toBe(casa.id);
    // Las filas siguen en la base.
    expect(await rawPrisma().person.count({ where: { id: p.id } })).toBe(1);
    expect((await rawPrisma().person.findUniqueOrThrow({ where: { id: p.id } })).notes).toBeNull();
  });

  // ─── Revisión: lo eliminado sigue existiendo para su historia ───

  const eliminar = (model: 'person' | 'property' | 'lead', id: string) =>
    (rawPrisma() as any)[model].update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });

  it('CP-1759 — la ficha de un interesado, una persona y una propiedad eliminados se lee entera y no se modifica (409 claro)', async () => {
    const user = await admin('cp1759');
    const token = user.accessToken;
    const p = await persona(token, 'Ficha', { email: 'ficha@cp1759.test' });
    const casa = await propiedad(token, 'Casa ficha');
    const lead = await interesado(token, p.id);
    await http().post(`/api/leads/${lead.id}/interactions`).set(auth(token)).send({ type: 'Llamada', notes: 'antes' }).expect(201);
    await http().post(`/api/persons/${p.id}/bank-accounts`).set(auth(token)).send({ currency: 'ARS', alias: 'alias.ficha' }).expect(201);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);

    // Interesado: interacciones y visitas se leen; sumarle algo o editarlo da 409.
    const interactions = await http().get(`/api/leads/${lead.id}/interactions`).set(auth(token)).expect(200);
    expect(interactions.body.items).toHaveLength(1);
    await http().get(`/api/leads/${lead.id}/visits`).set(auth(token)).expect(200);
    const nueva = await http().post(`/api/leads/${lead.id}/interactions`).set(auth(token)).send({ type: 'Llamada' }).expect(409);
    expect(nueva.body.error).toBe('LEAD_INACTIVE');
    await http().post(`/api/leads/${lead.id}/visits`).set(auth(token)).send({ scheduledAt: '2026-12-01T10:00:00.000Z' }).expect(409);
    expect((await http().patch(`/api/leads/${lead.id}`).set(auth(token)).send({ notes: 'x' }).expect(409)).body.error).toBe('LEAD_INACTIVE');

    // Persona: cuentas, poderes y consentimiento se leen; cambiarlos, puntuarla, agregarle un rol o invitarla da 409.
    const cuentas = await http().get(`/api/persons/${p.id}/bank-accounts`).set(auth(token)).expect(200);
    expect(cuentas.body).toHaveLength(1);
    await http().get(`/api/persons/${p.id}/powers`).set(auth(token)).expect(200);
    await http().get(`/api/persons/${p.id}/consents`).set(auth(token)).expect(200);
    for (const res of [
      await http().post(`/api/persons/${p.id}/bank-accounts`).set(auth(token)).send({ currency: 'USD', alias: 'otra' }),
      await http().post(`/api/persons/${p.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }),
      await http().patch(`/api/persons/${p.id}`).set(auth(token)).send({ notes: 'x' }),
      await http().post(`/api/persons/${p.id}/portal-invite`).set(auth(token)),
      await http()
        .put(`/api/scoring/persons/${p.id}`)
        .set(auth(token))
        .send({ guaranteeScore: 1, jobStabilityScore: 1, referencesScore: 1, paymentHistoryScore: 1, manualRating: 1 }),
    ]) {
      expect([res.status, res.body.error]).toEqual([409, 'PERSON_INACTIVE']);
    }

    // Propiedad: titulares y tasaciones se leen; editarla o sumarle una operación da 409.
    await http().get(`/api/properties/${casa.id}/ownerships`).set(auth(token)).expect(200);
    await http().get(`/api/properties/${casa.id}/valuations`).set(auth(token)).expect(200);
    expect((await http().patch(`/api/properties/${casa.id}`).set(auth(token)).send({ title: 'x' }).expect(409)).body.error).toBe('PROPERTY_INACTIVE');
    await http()
      .post(`/api/properties/${casa.id}/operations`)
      .set(auth(token))
      .send({ operationType: PropertyOperationType.Venta, price: 1, currency: 'ARS' })
      .expect(409);
  });

  it('CP-1760 — una etapa con solo interesados eliminados informa los dos conteos y se elimina moviéndolos', async () => {
    const user = await admin('cp1760');
    const token = user.accessToken;
    const p = await persona(token, 'Etapa');
    const lead = await interesado(token, p.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    const pipelines = (await http().get('/api/pipelines').set(auth(token)).expect(200)).body;
    const pipeline = pipelines.find((x: any) => x.id === lead.pipelineId);
    const stage = pipeline.stages.find((x: any) => x.id === lead.currentStageId);
    expect(stage._count.leads).toBe(0);
    expect(stage.deletedLeadCount).toBe(1);
    const target = pipeline.stages.find((x: any) => x.id !== stage.id);
    const one = (await http().get(`/api/pipelines/${pipeline.id}`).set(auth(token)).expect(200)).body;
    expect(one.stages.find((x: any) => x.id === stage.id).deletedLeadCount).toBe(1);

    const sinDestino = await http().delete(`/api/pipelines/${pipeline.id}/stages/${stage.id}`).set(auth(token)).expect(409);
    expect(sinDestino.body).toMatchObject({ error: 'STAGE_HAS_LEADS', count: 1 });
    await http().delete(`/api/pipelines/${pipeline.id}/stages/${stage.id}?moveLeadsTo=${target.id}`).set(auth(token)).expect(200);
    const moved = await rawPrisma().lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(moved.currentStageId).toBe(target.id);
    expect(moved.deletedAt).not.toBeNull();
  });

  it('CP-1761 — la unión pasa a la conservada también los interesados eliminados de la unida', async () => {
    const user = await admin('cp1761');
    const token = user.accessToken;
    const keep = await persona(token, 'Conserva');
    const dup = await persona(token, 'Duplicada');
    const vivo = await interesado(token, dup.id);
    const baja = await interesado(token, dup.id);
    await http().delete(`/api/leads/${baja.id}`).set(auth(token)).expect(200);
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
    for (const id of [vivo.id, baja.id]) {
      expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id } })).personId).toBe(keep.id);
    }
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: baja.id } })).deletedAt).not.toBeNull();
  });

  it('CP-1772 — la unión reemplaza a la unida en los garantes de los períodos de renovación, sin repetir a la conservada', async () => {
    const user = await admin('cp1772');
    const token = user.accessToken;
    const keep = await persona(token, 'Conserva', {}, PersonRole.Garante);
    const dup = await persona(token, 'Duplicada', {}, PersonRole.Garante);
    const otro = await persona(token, 'Otro', {}, PersonRole.Garante);
    const owner = await persona(token, 'Dueña');
    const tenant = await persona(token, 'Inquilina', {}, PersonRole.Inquilino);
    const casa = await propiedad(token, 'Casa garantes');
    const c = await contratoCerrado(token, casa.id, owner.id, tenant.id);
    const period = (ids: string[], seq: number) =>
      rawPrisma().contractPeriod.create({
        data: {
          tenantId: user.user.tenantId,
          contractId: c.id,
          seq,
          kind: 'Renovacion',
          startDate: new Date(`202${seq}-01-01T00:00:00Z`),
          endDate: new Date(`202${seq}-12-31T00:00:00Z`),
          initialRent: '1',
          guarantorPersonIds: ids,
        },
      });
    const p1 = await period([dup.id, otro.id], 7);
    const p2 = await period([keep.id, dup.id], 8);
    const preview = (await http().post('/api/data-quality/persons/merge/preview').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201)).body;
    expect(preview.items).toContainEqual({ entity: 'contractPeriod', field: 'guarantorPersonIds', count: 2 });
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
    expect((await rawPrisma().contractPeriod.findUniqueOrThrow({ where: { id: p1.id } })).guarantorPersonIds).toEqual([keep.id, otro.id]);
    expect((await rawPrisma().contractPeriod.findUniqueOrThrow({ where: { id: p2.id } })).guarantorPersonIds).toEqual([keep.id]);
  });

  it('CP-1773 — una persona con algo en curso no se elimina: cobradora, saldo, liquidaciones impagas, depósito, llaves, trabajo de proveedor, facturación automática y poder vigente', async () => {
    const user = await admin('cp1773');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const db: any = prisma.baseClient;
    const owner = await persona(token, 'Dueña');
    const tenant = await persona(token, 'Inquilina', {}, PersonRole.Inquilino);
    const eliminar = (id: string) => http().delete(`/api/persons/${id}`).set(auth(token));
    const expectBlocked = async (id: string, error: string, href: RegExp) => {
      const res = await eliminar(id).expect(409);
      expect(res.body.error).toBe(error);
      expect(res.body.items[0].href).toMatch(href);
      expect((await rawPrisma().person.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();
    };

    // Cobradora de un locador vigente de un borrador.
    const cobradora = await persona(token, 'Cobradora');
    const casaA = await propiedad(token, 'Casa A');
    const draft = (
      await http()
        .post('/api/contracts')
        .set(auth(token))
        .send({
          propertyId: casaA.id,
          contractType: ContractType.Alquiler,
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2028-01-01T00:00:00.000Z',
          rentAmount: '100000.00',
          adjustmentType: AdjustmentType.IPC,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          persons: [{ personId: tenant.id, role: PersonRole.Inquilino }],
          lessors: [{ personId: owner.id, payoutPct: '100' }],
        })
        .expect(201)
    ).body;
    // El cobrador necesita un poder para cargarse por la API: acá basta con la fila.
    await db.contractLessor.updateMany({ where: { contractId: draft.id }, data: { payeePersonId: cobradora.id } });
    await expectBlocked(cobradora.id, 'PERSON_HAS_OPEN_CONTRACTS', new RegExp(`/contracts/${draft.id}$`));

    // Inquilina con una liquidación impaga de un contrato ya cerrado.
    const deudora = await persona(token, 'Deudora', {}, PersonRole.Inquilino);
    const cerrado = await contratoCerrado(token, (await propiedad(token, 'Casa B')).id, owner.id, deudora.id);
    const liq = await db.liquidacion.create({
      data: { tenantId, contractId: cerrado.id, period: new Date('2025-12-01'), dueDate: new Date('2025-12-10'), status: 'Vencida', subtotal: '1', total: '1' },
    });
    await expectBlocked(deudora.id, 'PERSON_HAS_UNPAID_LIQUIDACIONES', new RegExp(`/liquidaciones/${liq.id}$`));
    await db.liquidacion.update({ where: { id: liq.id }, data: { status: 'Pagada' } });
    await eliminar(deudora.id).expect(200);

    // Locador con saldo en la cuenta corriente, y con saldo en una custodia.
    const conSaldo = await persona(token, 'Con saldo');
    const asiento = (type: string, amount: string, sourceId: string) =>
      db.ownerLedgerEntry.create({
        data: { tenantId, personId: conSaldo.id, date: new Date(), period: new Date('2026-01-01'), type, amount, currency: 'ARS', description: type, sourceType: 'Manual', sourceId },
      });
    await asiento('SaldoInicial', '100', 'cp1773-a');
    await expectBlocked(conSaldo.id, 'PERSON_HAS_BALANCE', new RegExp(`/locadores/${conSaldo.id}$`));
    // Saldo en cero en la cuenta corriente: ahora bloquea la custodia.
    await asiento('Ajuste', '-100', 'cp1773-b');
    const custodia = await db.financialAccount.create({ data: { tenantId, kind: 'Custodia', name: 'Custodia Con saldo', currency: 'ARS', ownerPersonId: conSaldo.id } });
    await db.cashMovement.create({ data: { tenantId, accountId: custodia.id, date: new Date(), direction: 'In', amount: '50', currency: 'ARS', category: 'AlquilerCobrado' } });
    await expectBlocked(conSaldo.id, 'PERSON_HAS_BALANCE', /\/caja$/);

    // Tenedora de un depósito sin devolver.
    const tenedora = await persona(token, 'Tenedora');
    const otro = await contratoCerrado(token, (await propiedad(token, 'Casa C')).id, owner.id, tenant.id);
    await db.contractDeposit.create({
      data: { tenantId, contractId: otro.id, amount: '1000', currency: 'ARS', heldBy: 'Locador', refundRule: 'MismaMoneda', heldByPersonId: tenedora.id, status: 'Cobrado' },
    });
    await expectBlocked(tenedora.id, 'PERSON_HOLDS_DEPOSIT', new RegExp(`/contracts/${otro.id}$`));
    // Un depósito Pendiente (nunca se cobró) no está en manos de nadie: no bloquea.
    const sinCobrar = await persona(token, 'Sin cobrar');
    const pendiente = await contratoCerrado(token, (await propiedad(token, 'Casa C2')).id, owner.id, tenant.id);
    await db.contractDeposit.create({
      data: { tenantId, contractId: pendiente.id, amount: '1000', currency: 'ARS', heldBy: 'Locador', refundRule: 'MismaMoneda', heldByPersonId: sinCobrar.id, status: 'Pendiente' },
    });
    await eliminar(sinCobrar.id).expect(200);

    // Con un juego de llaves en la mano.
    const conLlaves = await persona(token, 'Con llaves');
    const casaD = await propiedad(token, 'Casa D');
    const juego = await db.keySet.create({ data: { tenantId, propertyId: casaD.id, label: 'Juego 1', holder: 'Tercero', holderPersonId: conLlaves.id } });
    await expectBlocked(conLlaves.id, 'PERSON_HOLDS_KEYS', new RegExp(`/properties/${casaD.id}$`));
    await db.keySet.update({ where: { id: juego.id }, data: { holder: 'Oficina', holderPersonId: null } });
    await eliminar(conLlaves.id).expect(200);

    // Proveedor con un reclamo abierto o un presupuesto pendiente.
    const proveedor = await persona(token, 'Proveedor');
    const ticket = await db.ticket.create({ data: { tenantId, propertyId: casaD.id, title: 'Pérdida', providerId: proveedor.id, status: 'Asignado' } });
    await expectBlocked(proveedor.id, 'PROVIDER_HAS_OPEN_WORK', new RegExp(`/tickets/${ticket.id}$`));
    await db.ticket.update({ where: { id: ticket.id }, data: { status: 'Cerrado' } });
    await db.ticketQuote.create({ data: { tenantId, ticketId: ticket.id, providerId: proveedor.id, amount: '500' } });
    await expectBlocked(proveedor.id, 'PROVIDER_HAS_OPEN_WORK', new RegExp(`/tickets/${ticket.id}$`));

    // Emisor fiscal activo con la facturación automática encendida; apagada, se elimina.
    const emisora = await persona(token, 'Emisora');
    const issuer = await db.arcaIssuer.create({
      data: { tenantId, cuit: '27-11111111-0', businessName: 'Emisora', fiscalCondition: 'Monotributista', personId: emisora.id, invoicingSettings: { when: 'AlPagar' } },
    });
    await expectBlocked(emisora.id, 'PERSON_HAS_AUTO_INVOICING', new RegExp(`/persons/${emisora.id}$`));
    await db.arcaIssuer.update({ where: { id: issuer.id }, data: { invoicingSettings: { when: 'Manual' } } });
    await eliminar(emisora.id).expect(200);

    // Apoderada con un poder vigente.
    const apoderada = await persona(token, 'Apoderada');
    await db.powerOfAttorney.create({ data: { tenantId, principalId: owner.id, agentId: apoderada.id, scopes: [], validFrom: new Date('2025-01-01') } });
    await expectBlocked(apoderada.id, 'PERSON_HAS_ACTIVE_POWERS', new RegExp(`/persons/${owner.id}$`));
  });

  it('CP-1775 — una propiedad con reclamos abiertos o llaves fuera de la oficina no se elimina', async () => {
    const user = await admin('cp1775');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const db: any = prisma.baseClient;
    const casa = await propiedad(token, 'Casa con pendientes');
    const ticket = await db.ticket.create({ data: { tenantId, propertyId: casa.id, title: 'Gotera' } });
    let res = await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PROPERTY_HAS_OPEN_TICKETS', items: [{ href: `/tickets/${ticket.id}` }] });
    await db.ticket.update({ where: { id: ticket.id }, data: { status: 'Resuelto' } });
    const juego = await db.keySet.create({ data: { tenantId, propertyId: casa.id, label: 'Juego del portero', holder: 'Empleado', holderName: 'Portero' } });
    res = await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PROPERTY_KEYS_OUT', items: [{ label: 'Juego del portero' }] });
    await db.keySet.update({ where: { id: juego.id }, data: { holder: 'Oficina', holderName: null } });
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
  });

  it('CP-1778 — una baja de persona y un alta de contrato con ella a la vez: nunca quedan las dos', async () => {
    const user = await admin('cp1778');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const raw = rawPrisma();
    const owner = await persona(token, 'Dueña');
    const casa = await propiedad(token, 'Casa carrera');
    const alta = (tenantPersonId: string) =>
      http()
        .post('/api/contracts')
        .set(auth(token))
        .send({
          propertyId: casa.id,
          contractType: ContractType.Alquiler,
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2028-01-01T00:00:00.000Z',
          rentAmount: '100000.00',
          adjustmentType: AdjustmentType.IPC,
          adjustmentPeriod: AdjustmentPeriod.Trimestral,
          persons: [
            { personId: owner.id, role: PersonRole.Propietario },
            { personId: tenantPersonId, role: PersonRole.Inquilino },
          ],
        });
    // La barrera: el pedido de la API quedó esperando un bloqueo de fila.
    const waitsForLock = async () => {
      for (let i = 0; i < 200; i++) {
        const rows = await raw.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (rows[0].n > 0) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('El pedido no llegó a esperar el bloqueo');
    };

    // 1. La baja llega primero (tiene la fila con FOR UPDATE): el alta espera y ve a la persona eliminada.
    const a = await persona(token, 'Primera', {}, PersonRole.Inquilino);
    let pending!: Promise<request.Response>;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${a.id} FOR UPDATE`;
        pending = alta(a.id).then((r) => r);
        await waitsForLock();
        await tx.person.update({ where: { id: a.id }, data: { isActive: false, deletedAt: new Date() } });
      },
      { timeout: 20_000 },
    );
    const res = await pending;
    expect([res.status, res.body.error]).toEqual([409, 'PERSON_INACTIVE']);
    expect(await raw.contractPerson.count({ where: { personId: a.id } })).toBe(0);

    // 2. El vínculo llega primero (tiene la fila con FOR SHARE): la baja espera, ve el contrato y no elimina.
    const b = await persona(token, 'Segunda', {}, PersonRole.Inquilino);
    const otra = await persona(token, 'Otra', {}, PersonRole.Inquilino);
    const borrador = (await alta(otra.id).expect(201)).body;
    let baja!: Promise<request.Response>;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${b.id} FOR SHARE`;
        await tx.contractPerson.create({ data: { tenantId, contractId: borrador.id, personId: b.id, role: 'Inquilino' } });
        baja = http().delete(`/api/persons/${b.id}`).set(auth(token)).then((r) => r);
        await waitsForLock();
      },
      { timeout: 20_000 },
    );
    const del = await baja;
    expect([del.status, del.body.error]).toEqual([409, 'PERSON_HAS_OPEN_CONTRACTS']);
    expect((await raw.person.findUniqueOrThrow({ where: { id: b.id } })).deletedAt).toBeNull();
  });

  it('CP-1762 — al arrancar, la API repara lo que una versión anterior eliminó solo con isActive, y no toca nada más', async () => {
    const user = await admin('cp1762');
    const token = user.accessToken;
    const p = await persona(token, 'Revertida');
    const viva = await persona(token, 'Viva');
    const abierto = await interesado(token, p.id);
    const convertido = await interesado(token, p.id);
    await rawPrisma().lead.update({ where: { id: convertido.id }, data: { status: 'Convertido' } });
    const casa = await propiedad(token, 'Casa revertida');
    // Lo que deja el código anterior: solo isActive.
    await rawPrisma().person.update({ where: { id: p.id }, data: { isActive: false } });
    await rawPrisma().property.update({ where: { id: casa.id }, data: { isActive: false } });

    await app.get(SoftDeleteCoherenceService).onApplicationBootstrap();
    const reparada = await rawPrisma().person.findUniqueOrThrow({ where: { id: p.id } });
    expect(reparada.deletedAt).toEqual(reparada.updatedAt);
    expect((await rawPrisma().property.findUniqueOrThrow({ where: { id: casa.id } })).deletedAt).not.toBeNull();
    expect(await rawPrisma().lead.findUniqueOrThrow({ where: { id: abierto.id } })).toMatchObject({ deletedVia: p.id, isActive: false });
    expect(await rawPrisma().lead.findUniqueOrThrow({ where: { id: convertido.id } })).toMatchObject({ deletedAt: null, isActive: true });
    expect((await rawPrisma().person.findUniqueOrThrow({ where: { id: viva.id } })).deletedAt).toBeNull();
    // Idempotente: una segunda pasada no cambia nada.
    const before = await rawPrisma().lead.findMany({ orderBy: { id: 'asc' } });
    await app.get(SoftDeleteCoherenceService).onApplicationBootstrap();
    expect(await rawPrisma().lead.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });

  it('CP-1763 — eliminar una persona deja vivos sus interesados cerrados; el interesado de una propiedad eliminada sigue, con la propiedad marcada', async () => {
    const user = await admin('cp1763');
    const token = user.accessToken;
    const p = await persona(token, 'Cerrados');
    const abierto = await interesado(token, p.id);
    const perdido = await interesado(token, p.id);
    await http().post(`/api/leads/${perdido.id}/lose`).set(auth(token)).send({ lostReason: 'precio' }).expect(200);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: abierto.id } })).deletedVia).toBe(p.id);
    expect(await rawPrisma().lead.findUniqueOrThrow({ where: { id: perdido.id } })).toMatchObject({ deletedAt: null, isActive: true });

    const otra = await persona(token, 'Interesada');
    const casa = await propiedad(token, 'Casa de interés');
    const pipelines = await http().get('/api/pipelines').set(auth(token)).expect(200);
    const conCasa = (
      await http()
        .post('/api/leads')
        .set(auth(token))
        .send({ personId: otra.id, propertyId: casa.id, pipelineId: pipelines.body[0].id, source: 'WebInquiry' })
        .expect(201)
    ).body;
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
    const listed = (await http().get('/api/leads').set(auth(token)).expect(200)).body.items.find((l: any) => l.id === conCasa.id);
    expect(listed.property).toMatchObject({ id: casa.id, title: 'Casa de interés' });
    expect(listed.property.deletedAt).toEqual(expect.any(String));
  });

  it('CP-1764 — dinero y vínculos con personas eliminadas: el movimiento de caja se acepta, abrirle una custodia no', async () => {
    const user = await admin('cp1764');
    const token = user.accessToken;
    const p = await persona(token, 'Contraparte', { email: 'contraparte@cp1764.test' });
    await eliminar('person', p.id);
    const caja = (await http().post('/api/financial-accounts').set(auth(token)).send({ kind: 'Caja', name: 'Caja', currency: 'ARS' }).expect(201)).body;
    await http()
      .post('/api/cash-movements')
      .set(auth(token))
      .send({ accountId: caja.id, date: '2026-11-01', direction: 'In', amount: '100', category: 'Sena', counterpartyId: p.id })
      .expect(201);
    const custodia = await http()
      .post('/api/financial-accounts')
      .set(auth(token))
      .send({ kind: 'Custodia', name: 'Custodia', currency: 'ARS', ownerPersonId: p.id });
    expect([custodia.status, custodia.body.error]).toEqual([409, 'PERSON_INACTIVE']);
  });
});
