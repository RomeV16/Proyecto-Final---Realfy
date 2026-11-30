import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  AdjustmentPeriod,
  AdjustmentType,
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

/**
 * Restauración de personas, propiedades, interesados y proveedores eliminados (ADR-0020): vuelve exactamente lo
 * que cayó con cada uno, nada se republica ni se reactiva solo, y las carreras con un alta, una unión o un doble
 * clic nunca dejan dos vivos ni restauran dos veces.
 */
describe('Restauración de eliminados (e2e)', () => {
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
  const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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

  async function proveedor(token: string, lastName: string, extra: Record<string, unknown> = {}) {
    const res = await http()
      .post('/api/providers')
      .set(auth(token))
      .send({ firstName: 'Pro', lastName, rubros: ['Plomería'], coverageZones: ['CABA'], ...extra })
      .expect(201);
    return res.body;
  }

  /** Un contrato en Borrador: impide eliminar a sus partes y a su propiedad. */
  function borrador(token: string, propertyId: string, ownerId: string, tenantPersonId: string) {
    return http()
      .post('/api/contracts')
      .set(auth(token))
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-01-01T00:00:00.000Z',
        rentAmount: '100000.00',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        persons: [
          { personId: ownerId, role: PersonRole.Propietario },
          { personId: tenantPersonId, role: PersonRole.Inquilino },
        ],
      });
  }

  /** La barrera: `n` pedidos de la API quedaron esperando un bloqueo de fila. */
  async function waitsForLock(n = 1) {
    const raw = rawPrisma();
    for (let i = 0; i < 400; i++) {
      const rows = await raw.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (rows[0].n >= n) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Los pedidos no llegaron a esperar el bloqueo (${n})`);
  }

  const restoreAudits = async (entityId: string, operation: string) =>
    (await rawPrisma().auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } })).filter(
      (a: any) => a.changes?.operation === operation,
    );

  it('CP-3090 — restaurar una persona la devuelve a listados y selectores, se puede editar, deja su auditoría y la baja vuelve a tener sus bloqueos', async () => {
    const user = await admin('cp3090');
    const token = user.accessToken;
    const owner = await persona(token, 'Duenia', {}, PersonRole.Propietario);
    const p = await persona(token, 'Restaurable', { cuit: '20123456786', email: 'r@cp3090.test' }, PersonRole.Inquilino);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    expect(idsOf((await http().get('/api/persons?search=Restaurable').set(auth(token)).expect(200)).body)).toEqual([]);

    const res = await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200);
    expect(res.body).toMatchObject({
      personId: p.id,
      leadsRestored: [],
      leadsNotRestored: [],
      providerProfileRestored: false,
      portalAccess: 'none',
      person: { id: p.id, deletedAt: null, deletedBy: null, isActive: true },
    });

    // Listado, búsqueda del selector y filtro por rol.
    expect(idsOf((await http().get('/api/persons').set(auth(token)).expect(200)).body)).toContain(p.id);
    expect(idsOf((await http().get('/api/persons?search=Restaurable').set(auth(token)).expect(200)).body)).toEqual([p.id]);
    expect(idsOf((await http().get('/api/persons?role=Inquilino').set(auth(token)).expect(200)).body)).toEqual([p.id]);
    expect(idsOf((await http().get('/api/persons?deleted=only').set(auth(token)).expect(200)).body)).toEqual([]);
    // Se edita y se vuelve a usar en algo nuevo.
    await http().patch(`/api/persons/${p.id}`).set(auth(token)).send({ notes: 'De vuelta' }).expect(200);
    const casa = await propiedad(token, 'Casa nueva');
    const contrato = await borrador(token, casa.id, owner.id, p.id).expect(201);
    // Los bloqueos de la baja vuelven a regir.
    const baja = await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(409);
    expect(baja.body).toMatchObject({ error: 'PERSON_HAS_OPEN_CONTRACTS', items: [{ href: `/contracts/${contrato.body.id}` }] });

    // Auditoría: una sola fila UPDATE de la restauración, con antes y después y sin datos de la persona.
    const audits = await restoreAudits(p.id, 'persons.restore');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'UPDATE', entity: 'Person', userId: user.user.id });
    const changes = audits[0].changes as any;
    expect(changes.before.deletedAt).toEqual(expect.any(String));
    expect(changes.after).toMatchObject({ deletedAt: null, isActive: true });
    expect(JSON.stringify(changes)).not.toContain('20123456786');
    expect(JSON.stringify(changes)).not.toContain('r@cp3090.test');
    const raw = await rawPrisma().person.findUniqueOrThrow({ where: { id: p.id } });
    expect(raw).toMatchObject({ deletedAt: null, deletedById: null, isActive: true });
  });

  it('CP-3091 — el perfil de proveedor que cayó con la persona vuelve con ella; el que se dio de baja antes, no', async () => {
    const user = await admin('cp3091');
    const token = user.accessToken;
    const junto = await proveedor(token, 'Junto');
    await http().post(`/api/persons/${junto.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    await http().delete(`/api/persons/${junto.id}`).set(auth(token)).expect(200);

    const antes = await proveedor(token, 'Antes');
    await http().post(`/api/persons/${antes.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    // Deja de ser proveedor (sigue como propietaria) y después se la elimina.
    expect((await http().delete(`/api/providers/${antes.id}`).set(auth(token)).expect(200)).body.scope).toBe('profile');
    await new Promise((r) => setTimeout(r, 20));
    await http().delete(`/api/persons/${antes.id}`).set(auth(token)).expect(200);

    const a = await http().post(`/api/persons/${junto.id}/restore`).set(auth(token)).expect(200);
    expect(a.body).toMatchObject({ providerProfileRestored: true, providerProfilePaused: false });
    const b = await http().post(`/api/persons/${antes.id}/restore`).set(auth(token)).expect(200);
    expect(b.body).toMatchObject({ providerProfileRestored: false, providerProfilePaused: false });

    expect(idsOf((await http().get('/api/providers').set(auth(token)).expect(200)).body)).toEqual([junto.id]);
    const perfilAntes = await rawPrisma().providerProfile.findUniqueOrThrow({ where: { personId: antes.id } });
    expect(perfilAntes.deletedAt).not.toBeNull();
    const perfilJunto = await rawPrisma().providerProfile.findUniqueOrThrow({ where: { personId: junto.id } });
    expect(perfilJunto).toMatchObject({ deletedAt: null, deletedById: null, isActive: true });
  });

  it('CP-3092 — vuelven solo los interesados arrastrados por la baja; el eliminado por separado se informa y se restaura aparte', async () => {
    const user = await admin('cp3092');
    const token = user.accessToken;
    const p = await persona(token, 'Con interesados');
    const arrastrado = await interesado(token, p.id);
    const separado = await interesado(token, p.id);
    const perdido = await interesado(token, p.id);
    await http().post(`/api/leads/${perdido.id}/lose`).set(auth(token)).send({ lostReason: 'Compró en otro lado' }).expect(200);
    await http().delete(`/api/leads/${separado.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: arrastrado.id } })).deletedVia).toBe(p.id);

    // El interesado de una persona eliminada no se restaura solo.
    const sinPersona = await http().post(`/api/leads/${arrastrado.id}/restore`).set(auth(token)).expect(409);
    expect(sinPersona.body).toMatchObject({ error: 'LEAD_PERSON_DELETED', personId: p.id, person: { id: p.id, name: 'Con interesados Prueba' } });

    const res = await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200);
    expect(res.body.leadsRestored).toEqual([{ id: arrastrado.id }]);
    expect(res.body.leadsNotRestored).toEqual([{ id: separado.id, reason: 'deleted-separately' }]);
    const vivos = idsOf((await http().get('/api/leads?limit=50').set(auth(token)).expect(200)).body);
    expect(vivos.sort(byText)).toEqual([arrastrado.id, perdido.id].sort(byText));
    const fila = await rawPrisma().lead.findUniqueOrThrow({ where: { id: arrastrado.id } });
    expect(fila).toMatchObject({ deletedAt: null, deletedById: null, deletedVia: null, isActive: true });

    // Ya vivo: restaurarlo otra vez es un 409 claro. El separado se restaura solo, ahora que la persona vive.
    expect((await http().post(`/api/leads/${arrastrado.id}/restore`).set(auth(token)).expect(409)).body.error).toBe('LEAD_NOT_DELETED');
    const solo = await http().post(`/api/leads/${separado.id}/restore`).set(auth(token)).expect(200);
    expect(solo.body).toMatchObject({ leadId: separado.id, stageChanged: false, lead: { id: separado.id, deletedAt: null } });
    await http().patch(`/api/leads/${separado.id}`).set(auth(token)).send({ notes: 'Sigue interesado' }).expect(200);
    expect((await restoreAudits(separado.id, 'leads.restore'))[0]).toMatchObject({ action: 'UPDATE', entity: 'Lead' });
  });

  it('CP-3093 — una persona unida con otra no se restaura (409 con con quién se unió) y no cambia nada', async () => {
    const user = await admin('cp3093');
    const token = user.accessToken;
    const keep = await persona(token, 'Ana');
    const dup = await persona(token, 'Ana bis');
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
    const before = await rawPrisma().person.findUniqueOrThrow({ where: { id: dup.id } });

    const res = await http().post(`/api/persons/${dup.id}/restore`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PERSON_MERGED', mergedIntoId: keep.id, mergedInto: { id: keep.id, name: 'Ana Prueba' } });
    expect(await rawPrisma().person.findUniqueOrThrow({ where: { id: dup.id } })).toEqual(before);
    // La vista de eliminados y la ficha dicen con quién se unió.
    const only = (await http().get('/api/persons?deleted=only').set(auth(token)).expect(200)).body.items;
    expect(only.find((r: any) => r.id === dup.id).mergedInto).toEqual({ id: keep.id, name: 'Ana Prueba' });
    expect((await http().get(`/api/persons/${dup.id}`).set(auth(token)).expect(200)).body.mergedInto).toEqual({ id: keep.id, name: 'Ana Prueba' });
  });

  it('CP-3094 — si otra persona viva ya usa el CUIT o el DNI, no se restaura nada y el 409 dice cuál', async () => {
    const user = await admin('cp3094');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const raw = rawPrisma();
    const x = await persona(token, 'Vieja', { cuit: '20123456786' });
    const lead = await interesado(token, x.id);
    await http().delete(`/api/persons/${x.id}`).set(auth(token)).expect(200);
    // Una ficha viva con el mismo número escrito de otra forma (dato anterior al control por dígitos).
    const stored = (await raw.person.findUniqueOrThrow({ where: { id: x.id } })).cuit!;
    const digits = stored.replace(/\D/g, '');
    const other = stored.includes('-') ? digits : `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`;
    const gemela = await raw.person.create({ data: { tenantId, firstName: 'Gemela', lastName: 'Viva', cuit: other } });

    const res = await http().post(`/api/persons/${x.id}/restore`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PERSON_RESTORE_CONFLICT', field: 'cuit', conflictingPerson: { id: gemela.id, name: 'Gemela Viva' } });
    expect((await raw.person.findUniqueOrThrow({ where: { id: x.id } })).deletedAt).not.toBeNull();
    expect((await raw.lead.findUniqueOrThrow({ where: { id: lead.id } })).deletedAt).not.toBeNull();
    expect(await restoreAudits(x.id, 'persons.restore')).toHaveLength(0);

    const y = await persona(token, 'Con DNI', { dni: '30111222' });
    await http().delete(`/api/persons/${y.id}`).set(auth(token)).expect(200);
    const gemelaDni = await raw.person.create({ data: { tenantId, firstName: 'Otra', lastName: 'Dni', dni: '30.111.222' } });
    const porDni = await http().post(`/api/persons/${y.id}/restore`).set(auth(token)).expect(409);
    expect(porDni.body).toMatchObject({ error: 'PERSON_RESTORE_CONFLICT', field: 'dni', conflictingPerson: { id: gemelaDni.id } });
  });

  it('CP-3095 — doble clic, algo vivo, otra inmobiliaria y roles: 409, 404 y 403 claros, nunca 500', async () => {
    const user = await admin('cp3095');
    const token = user.accessToken;
    const ventas = await withRole(user.user.tenantId, 'cp3095', UserRole.Ventas);
    const lectura = await withRole(user.user.tenantId, 'cp3095', UserRole.Lectura);
    const ajena = (await admin('cp3095-otra')).accessToken;
    const p = await persona(token, 'Doble');
    const casa = await propiedad(token, 'Doble casa');
    const prov = await proveedor(token, 'Doble');
    const lead = await interesado(token, (await persona(token, 'Del interesado')).id);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/providers/${prov.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);

    const routes = [`/api/persons/${p.id}`, `/api/properties/${casa.id}`, `/api/providers/${prov.id}`, `/api/leads/${lead.id}`];
    // Otra inmobiliaria no ve nada.
    for (const r of routes) await http().post(`${r}/restore`).set(auth(ajena)).expect(404);
    // Ventas restaura interesados, no personas, propiedades ni proveedores; Lectura, nada.
    for (const r of routes.slice(0, 3)) await http().post(`${r}/restore`).set(auth(ventas)).expect(403);
    for (const r of routes) await http().post(`${r}/restore`).set(auth(lectura)).expect(403);
    await http().post(`/api/leads/${lead.id}/restore`).set(auth(ventas)).expect(200);
    for (const r of routes.slice(0, 3)) await http().post(`${r}/restore`).set(auth(token)).expect(200);

    // El segundo clic llega con todo vivo.
    const codes = await Promise.all(routes.map(async (r) => (await http().post(`${r}/restore`).set(auth(token))).body.error));
    expect(codes).toEqual(['PERSON_NOT_DELETED', 'PROPERTY_NOT_DELETED', 'PROVIDER_NOT_DELETED', 'LEAD_NOT_DELETED']);
    await http().post(`/api/persons/00000000-0000-4000-8000-000000000000/restore`).set(auth(token)).expect(404);
  });

  it('CP-3096 — tras restaurar a un inquilino su credencial del portal sigue inactiva y una invitación nueva funciona', async () => {
    const user = await admin('cp3096');
    const token = user.accessToken;
    const p = await persona(token, 'Portal', { email: 'portal@cp3096.test' }, PersonRole.Inquilino);
    const invitation = await createPortalInvitation(app, token, p.id);
    await portalSetPassword(app, invitation.token, 'PortalPass123!');
    const pendiente = await createPortalInvitation(app, token, p.id);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200);
    expect(res.body.portalAccess).toBe('needs-invite');
    const credential = await rawPrisma().inquilinoCredential.findFirstOrThrow({ where: { personId: p.id } });
    expect(credential.isActive).toBe(false);
    const access = await http().get(`/api/persons/${p.id}/portal-access`).set(auth(token)).expect(200);
    expect(access.body).toMatchObject({ hasAccess: true, isActive: false });
    await http().post('/api/portal/auth/login').send({ email: 'portal@cp3096.test', password: 'PortalPass123!' }).expect(401);
    // La invitación que estaba pendiente venció con la baja y no revive.
    await http().post('/api/portal/auth/set-password').send({ token: pendiente.token, password: 'OtraClave123!' }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));

    const nueva = await createPortalInvitation(app, token, p.id);
    await portalSetPassword(app, nueva.token, 'NuevaClave123!');
    await http().post('/api/portal/auth/login').send({ email: 'portal@cp3096.test', password: 'NuevaClave123!' }).expect(200);
  });

  it('CP-3097 — una propiedad restaurada vuelve con sus operaciones en el estado que tenían, se edita y la baja vuelve a tener sus bloqueos', async () => {
    const user = await admin('cp3097');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const edificio = await propiedad(token, 'Edificio');
    const casa = await propiedad(token, 'Unidad 1', { parentPropertyId: edificio.id, externalRef: 'U-3097' });
    const op = await http()
      .post(`/api/properties/${casa.id}/operations`)
      .set(auth(token))
      .send({ operationType: PropertyOperationType.Venta, price: 1000, currency: 'USD' })
      .expect(201);
    await http().patch(`/api/properties/${casa.id}/operations/${op.body.id}/state`).set(auth(token)).send({ toState: PropertyState.Disponible }).expect(200);
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/properties/${edificio.id}`).set(auth(token)).expect(200);

    // Con el edificio todavía eliminado se restaura igual y se informa.
    const res = await http().post(`/api/properties/${casa.id}/restore`).set(auth(token)).expect(200);
    expect(res.body).toMatchObject({
      propertyId: casa.id,
      listingsPaused: [],
      operations: [{ operationType: 'Venta', state: 'Disponible' }],
      parentDeleted: true,
      property: { id: casa.id, deletedAt: null, isActive: true, externalRef: 'U-3097' },
    });
    expect(idsOf((await http().get('/api/properties').set(auth(token)).expect(200)).body)).toEqual([casa.id]);
    await http().patch(`/api/properties/${casa.id}`).set(auth(token)).send({ title: 'Unidad 1 (vuelta)' }).expect(200);
    const ticket = await (prisma.baseClient as any).ticket.create({ data: { tenantId, propertyId: casa.id, title: 'Gotera' } });
    const baja = await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(409);
    expect(baja.body).toMatchObject({ error: 'PROPERTY_HAS_OPEN_TICKETS', items: [{ href: `/tickets/${ticket.id}` }] });
    const audit = (await restoreAudits(casa.id, 'properties.restore'))[0];
    expect(audit).toMatchObject({ action: 'UPDATE', entity: 'Property' });
  });

  it('CP-3098 — una propiedad publicada en el micrositio no se republica sola al restaurarla: su aviso queda pausado', async () => {
    const user = await admin('cp3098');
    const token = user.accessToken;
    const slug = 'inmobiliaria-cp3098';
    await http().patch(`/api/tenants/${user.user.tenantId}`).set(auth(token)).send({ slug }).expect(200);
    const casa = await propiedad(token, 'Publicada', { street: 'Calle', number: '1', city: 'Cordoba' });
    const op = await http()
      .post(`/api/properties/${casa.id}/operations`)
      .set(auth(token))
      .send({ operationType: PropertyOperationType.Alquiler, price: 1000, currency: 'ARS' })
      .expect(201);
    await http().patch(`/api/properties/${casa.id}/operations/${op.body.id}/state`).set(auth(token)).send({ toState: PropertyState.Disponible }).expect(200);
    const publicar = () =>
      http()
        .put(`/api/properties/${casa.id}/listings`)
        .set(auth(token))
        .send({ listings: [{ operationType: PropertyOperationType.Alquiler, portal: 'micrositio', status: 'Publicado' }] })
        .expect(200);
    await publicar();
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([casa.id]);
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/properties/${casa.id}/restore`).set(auth(token)).expect(200);
    expect(res.body.listingsPaused).toEqual([expect.objectContaining({ portal: 'micrositio', operationType: 'Alquiler' })]);
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([]);
    await http().get(`/api/public/${slug}/properties/${casa.id}`).expect(404);
    const aviso = await rawPrisma().propertyListing.findFirstOrThrow({ where: { propertyId: casa.id } });
    expect(aviso.status).toBe('Pausado');
    // Volver a publicarla es una decisión explícita.
    await publicar();
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([casa.id]);
  });

  it('CP-3099 — un interesado cuya etapa se eliminó moviéndolo vuelve en la etapa de destino; la etapa y el embudo no se pueden eliminar con él adentro', async () => {
    const user = await admin('cp3099');
    const token = user.accessToken;
    const p = await persona(token, 'Etapa');
    const lead = await interesado(token, p.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    const pipeline = (await http().get(`/api/pipelines/${lead.pipelineId}`).set(auth(token)).expect(200)).body;
    const target = pipeline.stages.find((s: any) => s.id !== lead.currentStageId);
    await http().delete(`/api/pipelines/${pipeline.id}`).set(auth(token)).expect(409);
    await http().delete(`/api/pipelines/${pipeline.id}/stages/${lead.currentStageId}`).set(auth(token)).expect(409);
    await http().delete(`/api/pipelines/${pipeline.id}/stages/${lead.currentStageId}?moveLeadsTo=${target.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/leads/${lead.id}/restore`).set(auth(token)).expect(200);
    expect(res.body).toMatchObject({ stageChanged: false, lead: { id: lead.id, currentStageId: target.id, deletedAt: null } });
    expect(idsOf((await http().get(`/api/leads?pipelineId=${pipeline.id}`).set(auth(token)).expect(200)).body)).toEqual([lead.id]);
  });

  it('CP-3100 — un proveedor restaurado vuelve con su persona y su perfil; pausado vuelve pausado; con la persona viva vuelve el perfil y el rol', async () => {
    const user = await admin('cp3100');
    const token = user.accessToken;
    const entero = await proveedor(token, 'Entero');
    const pausado = await proveedor(token, 'Pausado');
    await http().patch(`/api/providers/${pausado.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    const perfil = await proveedor(token, 'Perfil');
    await http().post(`/api/persons/${perfil.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    await http().delete(`/api/providers/${entero.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/providers/${pausado.id}`).set(auth(token)).expect(200);
    expect((await http().delete(`/api/providers/${perfil.id}`).set(auth(token)).expect(200)).body.scope).toBe('profile');

    const a = await http().post(`/api/providers/${entero.id}/restore`).set(auth(token)).expect(200);
    expect(a.body).toMatchObject({ personRestored: true, profileRestored: true, profilePaused: false, provider: { id: entero.id, deletedAt: null } });
    const b = await http().post(`/api/providers/${pausado.id}/restore`).set(auth(token)).expect(200);
    expect(b.body).toMatchObject({ personRestored: true, profileRestored: true, profilePaused: true });
    const c = await http().post(`/api/providers/${perfil.id}/restore`).set(auth(token)).expect(200);
    expect(c.body).toMatchObject({ personRestored: false, profileRestored: true, profilePaused: false });
    expect(c.body.provider.roles.map((r: any) => r.role).sort(byText)).toEqual([PersonRole.Propietario, PersonRole.Proveedor].sort(byText));

    const vivos = idsOf((await http().get('/api/providers').set(auth(token)).expect(200)).body);
    expect(vivos.sort(byText)).toEqual([entero.id, pausado.id, perfil.id].sort(byText));
    // El pausado no recibe trabajo hasta que alguien lo reactive.
    expect(idsOf((await http().get('/api/providers?isActive=true').set(auth(token)).expect(200)).body).sort(byText)).toEqual([entero.id, perfil.id].sort(byText));
    await http().patch(`/api/providers/${entero.id}`).set(auth(token)).send({ notes: 'De vuelta' }).expect(200);
    expect((await restoreAudits(entero.id, 'providers.restore'))[0]).toMatchObject({ action: 'UPDATE', entity: 'Person' });
  });

  it('CP-3101 — el alta con el CUIT o el DNI de una persona eliminada se bloquea con su id; el DNI de una viva no', async () => {
    const user = await admin('cp3101');
    const token = user.accessToken;
    const vieja = await persona(token, 'Vieja', { cuit: '20123456786', dni: '28999888' });
    await persona(token, 'Viva', { dni: '27111222' });
    await http().delete(`/api/persons/${vieja.id}`).set(auth(token)).expect(200);

    const porCuit = await http().post('/api/persons').set(auth(token)).send({ firstName: 'N', lastName: 'X', cuit: '20-12345678-6' }).expect(409);
    expect(porCuit.body).toMatchObject({ error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: vieja.id });
    const porDni = await http().post('/api/persons').set(auth(token)).send({ firstName: 'N', lastName: 'X', dni: '28999888' }).expect(409);
    expect(porDni.body).toMatchObject({ error: 'PERSON_DNI_BELONGS_TO_DELETED', personId: vieja.id });
    const prov = await http()
      .post('/api/providers')
      .set(auth(token))
      .send({ firstName: 'N', lastName: 'X', dni: '28999888', rubros: ['Gas'], coverageZones: ['CABA'] })
      .expect(409);
    expect(prov.body).toMatchObject({ error: 'PERSON_DNI_BELONGS_TO_DELETED', personId: vieja.id });
    const otra = await persona(token, 'Otra');
    const cambio = await http().patch(`/api/persons/${otra.id}`).set(auth(token)).send({ dni: '28999888' }).expect(409);
    expect(cambio.body.error).toBe('PERSON_DNI_BELONGS_TO_DELETED');
    // El DNI no es único entre vivas: el alta sigue como antes.
    await persona(token, 'Repetida', { dni: '27111222' });

    // Restaurada, el alta con su CUIT es el conflicto de siempre.
    await http().post(`/api/persons/${vieja.id}/restore`).set(auth(token)).expect(200);
    const viva = await http().post('/api/persons').set(auth(token)).send({ firstName: 'N', lastName: 'X', cuit: '20123456786' }).expect(409);
    expect(viva.body).toMatchObject({ error: 'PERSON_CUIT_EXISTS', personId: vieja.id });
  });

  it('CP-3102 — restaurar mientras otro da de alta a alguien con el mismo CUIT: nunca quedan dos personas vivas con ese CUIT', async () => {
    const user = await admin('cp3102');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const raw = rawPrisma();
    const x = await persona(token, 'Carrera', { cuit: '20123456786' });
    await http().delete(`/api/persons/${x.id}`).set(auth(token)).expect(200);

    let pending!: Promise<request.Response>;
    let alta!: request.Response;
    await raw.$transaction(
      async (tx) => {
        // La restauración espera el bloqueo de la fila; el alta corre mientras tanto.
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${x.id} FOR UPDATE`;
        pending = http().post(`/api/persons/${x.id}/restore`).set(auth(token)).then((r) => r);
        await waitsForLock();
        alta = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Nueva', lastName: 'X', cuit: '20-12345678-6' });
      },
      { timeout: 20_000 },
    );
    expect([alta.status, alta.body.error]).toEqual([409, 'PERSON_CUIT_BELONGS_TO_DELETED']);
    expect((await pending).status).toBe(200);

    // Y en el otro orden: restaurada, el alta ve a la viva.
    const despues = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Nueva', lastName: 'X', cuit: '20123456786' });
    expect([despues.status, despues.body.error]).toEqual([409, 'PERSON_CUIT_EXISTS']);
    const vivas = await raw.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM persons WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND regexp_replace(cuit, '[^0-9]', '', 'g') = '20123456786'`;
    expect(vivas[0].n).toBe(1);
  });

  it('CP-3103 — dos restauraciones a la vez: una restaura, la otra recibe 409 y nada se restaura dos veces', async () => {
    const user = await admin('cp3103');
    const token = user.accessToken;
    const raw = rawPrisma();
    const x = await persona(token, 'Dos clics');
    const lead = await interesado(token, x.id);
    await http().delete(`/api/persons/${x.id}`).set(auth(token)).expect(200);

    let pending!: Promise<request.Response[]>;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${x.id} FOR UPDATE`;
        pending = Promise.all([
          http().post(`/api/persons/${x.id}/restore`).set(auth(token)).then((r) => r),
          http().post(`/api/persons/${x.id}/restore`).set(auth(token)).then((r) => r),
        ]);
        await waitsForLock(2);
      },
      { timeout: 20_000 },
    );
    const results = (await pending).map((r) => [r.status, r.body.error ?? null]);
    results.sort((a, b) => Number(a[0]) - Number(b[0]));
    expect(results).toEqual([
      [200, null],
      [409, 'PERSON_NOT_DELETED'],
    ]);
    expect(await restoreAudits(x.id, 'persons.restore')).toHaveLength(1);
    expect((await raw.lead.findUniqueOrThrow({ where: { id: lead.id } })).deletedAt).toBeNull();
  });

  it('CP-3104 — restaurar mientras se une a la misma persona: la unión no toma a una eliminada y la restauración termina', async () => {
    const user = await admin('cp3104');
    const token = user.accessToken;
    const raw = rawPrisma();
    const keep = await persona(token, 'Conservada');
    const x = await persona(token, 'Eliminada');
    await http().delete(`/api/persons/${x.id}`).set(auth(token)).expect(200);

    let pending!: Promise<request.Response>;
    let union!: request.Response;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM persons WHERE id = ${x.id} FOR UPDATE`;
        pending = http().post(`/api/persons/${x.id}/restore`).set(auth(token)).then((r) => r);
        await waitsForLock();
        union = await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [x.id] });
      },
      { timeout: 20_000 },
    );
    expect([union.status, union.body.error]).toEqual([409, 'MERGE_CONFLICT']);
    expect((await pending).status).toBe(200);
    const fila = await raw.person.findUniqueOrThrow({ where: { id: x.id } });
    expect(fila).toMatchObject({ deletedAt: null, mergedIntoId: null });
    // Ya viva, la unión sí la toma; después no se puede restaurar.
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [x.id] }).expect(201);
    expect((await http().post(`/api/persons/${x.id}/restore`).set(auth(token)).expect(409)).body.error).toBe('PERSON_MERGED');
  });
});
