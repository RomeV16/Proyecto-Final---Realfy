import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { hashToken } from '../../src/common/auth/one-time-token';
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
import { PiiService } from '../../src/common/pii/pii.service';
import { seedPerson } from '../../src/common/pii/pii.testing';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PERSON_CUIT_LOCK_CLASS } from '../../src/modules/persons/person-write';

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

  /**
   * Una ficha cargada antes del control de duplicados (CP-3644), con el DNI o el CUIT de otra: el alta de hoy la
   * rechazaría, así que el documento se escribe directo en la base, como quedó en los datos de antes.
   */
  async function anterior(token: string, firstName: string, documents: { dni?: string; cuit?: string }) {
    const created = await persona(token, firstName);
    const { tenantId } = await rawPrisma().person.findUniqueOrThrow({ where: { id: created.id } });
    // Como las fichas de antes de los únicos: con su cifrado e índices, pero marcada como conflicto (fuera de los únicos).
    const columns = await app.get(PiiService).identityData(prisma.baseClient, tenantId, created.id, documents);
    await rawPrisma().person.update({ where: { id: created.id }, data: { ...columns, identityConflict: true } });
    return created;
  }

  /** Una ficha de antes de los únicos (el mismo documento que otra), sembrada con su cifrado e índices y marcada como conflicto. */
  const legacy = (tenantId: string, data: Record<string, unknown>) =>
    seedPerson(prisma.baseClient, app.get(PiiService), { tenantId, identityConflict: true, ...data });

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
    // CP-3119: el perfil que vuelve deja su propia fila de auditoría, como la baja.
    const cascade = await restoreAudits(perfilJunto.id, 'persons.restore-cascade');
    expect(cascade).toHaveLength(1);
    expect(cascade[0]).toMatchObject({ action: 'UPDATE', entity: 'ProviderProfile' });
    expect((cascade[0].changes as any).after).toMatchObject({ deletedAt: null });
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
    // Sin los campos calculados de la lectura (cada lectura trae funciones propias): se compara lo que hay en la fila.
    const rowOf = async () => JSON.parse(JSON.stringify(await rawPrisma().person.findUniqueOrThrow({ where: { id: dup.id } })));
    const before = await rowOf();

    const res = await http().post(`/api/persons/${dup.id}/restore`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PERSON_MERGED', mergedIntoId: keep.id, mergedInto: { id: keep.id, name: 'Ana Prueba' } });
    expect(await rowOf()).toEqual(before);
    // La vista de eliminados y la ficha dicen con quién se unió.
    const only = (await http().get('/api/persons?deleted=only').set(auth(token)).expect(200)).body.items;
    expect(only.find((r: any) => r.id === dup.id).mergedInto).toEqual({ id: keep.id, name: 'Ana Prueba' });
    expect((await http().get(`/api/persons/${dup.id}`).set(auth(token)).expect(200)).body.mergedInto).toEqual({ id: keep.id, name: 'Ana Prueba' });
  });

  it('CP-3094 — si otra persona viva ya usa el CUIT no se restaura nada y el 409 dice cuál y cómo seguir; el DNI repetido no bloquea, se informa', async () => {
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
    const gemela = await legacy(tenantId, { firstName: 'Gemela', lastName: 'Viva', cuit: other });

    const res = await http().post(`/api/persons/${x.id}/restore`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PERSON_RESTORE_CONFLICT', field: 'cuit', conflictingPerson: { id: gemela.id, name: 'Gemela Viva' } });
    expect(res.body.message).toContain('quitale el CUIT');
    expect((await raw.person.findUniqueOrThrow({ where: { id: x.id } })).deletedAt).not.toBeNull();
    expect((await raw.lead.findUniqueOrThrow({ where: { id: lead.id } })).deletedAt).not.toBeNull();
    expect(await restoreAudits(x.id, 'persons.restore')).toHaveLength(0);

    // El camino que propone el mensaje, de punta a punta: sin el CUIT en la viva, se restaura y después se unen.
    await http().patch(`/api/persons/${gemela.id}`).set(auth(token)).send({ cuit: null }).expect(200);
    await http().post(`/api/persons/${x.id}/restore`).set(auth(token)).expect(200);
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: x.id, mergeIds: [gemela.id] }).expect(201);
    expect((await raw.person.findUniqueOrThrow({ where: { id: gemela.id } })).mergedIntoId).toBe(x.id);
    expect((await raw.person.findUniqueOrThrow({ where: { id: x.id } })).cuit?.replace(/\D/g, '')).toBe(digits);

    // El DNI no es único: con otra viva que lo tiene, se restaura y se avisa para revisarlo.
    const y = await persona(token, 'Con DNI', { dni: '30111222' });
    await http().delete(`/api/persons/${y.id}`).set(auth(token)).expect(200);
    const gemelaDni = await legacy(tenantId, { firstName: 'Otra', lastName: 'Dni', dni: '30.111.222' });
    const porDni = await http().post(`/api/persons/${y.id}/restore`).set(auth(token)).expect(200);
    expect(porDni.body.dniTwin).toEqual({ id: gemelaDni.id, name: 'Otra Dni' });

    // Un DNI de relleno (menos de seis dígitos) no se compara: ni bloquea ni se informa.
    const z = await persona(token, 'Relleno', { dni: '1' });
    await http().delete(`/api/persons/${z.id}`).set(auth(token)).expect(200);
    await legacy(tenantId, { firstName: 'Otro', lastName: 'Relleno', dni: '1' });
    const relleno = await http().post(`/api/persons/${z.id}/restore`).set(auth(token)).expect(200);
    expect(relleno.body.dniTwin).toBeNull();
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
    // Un restablecimiento pendiente (lo que emite el pedido público de contraseña nueva), que la baja deja sin efecto.
    const pendiente = { token: randomUUID() };
    await rawPrisma().accessLink.create({
      data: { tenantId: p.tenantId, personId: p.id, purpose: 'PortalPasswordReset', email: 'portal@cp3096.test', tokenHash: hashToken(pendiente.token), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200);
    expect(res.body.portalAccess).toBe('needs-invite');
    const credential = await rawPrisma().portalCredential.findFirstOrThrow({ where: { personId: p.id } });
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
    // CP-3119: cada aviso pausado deja su fila de auditoría.
    const pausa = await restoreAudits(aviso.id, 'properties.restore-cascade');
    expect(pausa).toHaveLength(1);
    expect(pausa[0]).toMatchObject({ action: 'UPDATE', entity: 'PropertyListing' });
    expect((pausa[0].changes as any)).toMatchObject({ before: { status: 'Publicado' }, after: { status: 'Pausado' } });
    // Volver a publicarla es una decisión explícita.
    await publicar();
    expect(idsOf((await http().get(`/api/public/${slug}/properties`).expect(200)).body)).toEqual([casa.id]);
  });

  it('CP-3099 — un interesado cuya etapa se eliminó moviéndolo vuelve en la etapa de destino; la etapa no se elimina sin moverlo', async () => {
    const user = await admin('cp3099');
    const token = user.accessToken;
    const p = await persona(token, 'Etapa');
    const lead = await interesado(token, p.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    const pipeline = (await http().get(`/api/pipelines/${lead.pipelineId}`).set(auth(token)).expect(200)).body;
    const target = pipeline.stages.find((s: any) => s.id !== lead.currentStageId);
    // Un interesado eliminado no impide eliminar el embudo (CP-3590), pero sí la etapa sin decir a dónde moverlo.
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

  it('CP-3101 — el alta con el CUIT o el DNI de una persona eliminada se bloquea con su id; el de una viva también (PERSON_DNI_EXISTS, CP-3644)', async () => {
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
    // Desde el control de duplicados (CP-3644) el DNI de una persona viva también bloquea, con su id.
    const repetida = await http().post('/api/persons').set(auth(token)).send({ firstName: 'Repetida', lastName: 'Prueba', dni: '27111222' }).expect(409);
    expect(repetida.body.error).toBe('PERSON_DNI_EXISTS');

    // Restaurada, el alta con su CUIT es el conflicto de siempre.
    await http().post(`/api/persons/${vieja.id}/restore`).set(auth(token)).expect(200);
    const viva = await http().post('/api/persons').set(auth(token)).send({ firstName: 'N', lastName: 'X', cuit: '20123456786' }).expect(409);
    expect(viva.body).toMatchObject({ error: 'PERSON_CUIT_EXISTS', personId: vieja.id });
  });

  it('CP-3102 — dos restauraciones a la vez de dos fichas eliminadas con los mismos dígitos de CUIT: queda viva una sola', async () => {
    const user = await admin('cp3102');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const raw = rawPrisma();
    // Datos viejos: el mismo CUIT escrito de dos formas, las dos fichas eliminadas.
    const gone = { deletedAt: new Date(), isActive: false };
    const a = await legacy(tenantId, { firstName: 'Ana', lastName: 'Vieja', cuit: '20123456786', ...gone, identityConflict: false });
    const b = await legacy(tenantId, { firstName: 'Ana', lastName: 'Copia', cuit: '20-12345678-6', ...gone });

    // La barrera: el bloqueo de aviso de esos dígitos. Las dos restauraciones tienen que esperarlo.
    let pending!: Promise<request.Response[]>;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(${PERSON_CUIT_LOCK_CLASS}::int, hashtext(${tenantId} || ':cuit:' || ${app.get(PiiService).index(tenantId, 1, 'cuit', '20123456786')}))::text`;
        pending = Promise.all([
          http().post(`/api/persons/${a.id}/restore`).set(auth(token)).then((r) => r),
          http().post(`/api/persons/${b.id}/restore`).set(auth(token)).then((r) => r),
        ]);
        await waitsForLock(2);
      },
      { timeout: 20_000 },
    );
    const results = (await pending).map((r) => [r.status, r.body.error ?? null]);
    results.sort((x, y) => Number(x[0]) - Number(y[0]));
    expect(results).toEqual([
      [200, null],
      [409, 'PERSON_RESTORE_CONFLICT'],
    ]);
    const vivas = await raw.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM persons WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND "cuitBidx" IS NOT NULL`;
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

  /** Un alquiler Activo desde octubre, con depósito opcional, como el del despliegue. */
  async function alquilerActivo(token: string, propertyId: string, ownerId: string, tenantPersonId: string) {
    const res = await http()
      .post('/api/contracts')
      .set(auth(token))
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-10-01',
        endDate: '2028-10-01',
        rentAmount: '90000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.FixedPercent,
        adjustmentPeriod: AdjustmentPeriod.Semestral,
        customAdjustmentPct: '10.00',
        persons: [
          { personId: ownerId, role: PersonRole.Propietario },
          { personId: tenantPersonId, role: PersonRole.Inquilino },
        ],
        guarantees: [],
      })
      .expect(201);
    return res.body;
  }
  const REASON = 'Mutuo acuerdo entre las partes';
  const rentalState = async (propertyId: string) =>
    (await rawPrisma().propertyOperation.findFirst({ where: { propertyId, operationType: 'Alquiler' } }))?.state ?? null;
  /** Baja hecha por una versión anterior, que no tenía los bloqueos de hoy (dato del piloto). */
  const legacyDelete = (table: 'person' | 'property', id: string) =>
    table === 'person'
      ? rawPrisma().person.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } })
      : rawPrisma().property.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });

  it('CP-3114 — una propiedad eliminada con un contrato rescindido pendiente de entrega vuelve ocupada, no se puede volver a eliminar y la entrega la libera', async () => {
    const user = await admin('cp3114');
    const token = user.accessToken;
    const owner = await persona(token, 'Locadora', {}, PersonRole.Propietario);
    const inquilino = await persona(token, 'Inquilina', {}, PersonRole.Inquilino);
    const casa = await propiedad(token, 'Casa rescindida');
    const contrato = await alquilerActivo(token, casa.id, owner.id, inquilino.id);
    await http().post(`/api/contracts/${contrato.id}/terminate`).set(auth(token)).send({ terminationDate: '2026-11-10', reason: REASON }).expect(201);
    expect(await rentalState(casa.id)).toBe('Alquilado');
    // Hoy la baja se bloquea; una versión anterior la dejaba pasar.
    expect((await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(409)).body.error).toBe('PROPERTY_HAS_ACTIVE_CONTRACTS');
    await legacyDelete('property', casa.id);

    const res = await http().post(`/api/properties/${casa.id}/restore`).set(auth(token)).expect(200);
    expect(res.body.operations).toEqual([{ operationType: 'Alquiler', state: 'Alquilado' }]);
    expect((await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(409)).body.error).toBe('PROPERTY_HAS_ACTIVE_CONTRACTS');
    await http().post(`/api/contracts/${contrato.id}/handover`).set(auth(token)).send({ deliveredAt: '2026-11-25' }).expect(201);
    expect(await rentalState(casa.id)).toBe('Disponible');
    await http().delete(`/api/properties/${casa.id}`).set(auth(token)).expect(200);
  });

  it('CP-3115 — una persona eliminada con un contrato rescindido pendiente de entrega y su depósito sin devolver se restaura, y la baja vuelve a bloquearse por los dos', async () => {
    const user = await admin('cp3115');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const owner = await persona(token, 'Locadora', {}, PersonRole.Propietario);
    const inquilino = await persona(token, 'Inquilina', {}, PersonRole.Inquilino);
    const casa = await propiedad(token, 'Casa con depósito');
    const contrato = await alquilerActivo(token, casa.id, owner.id, inquilino.id);
    await rawPrisma().contractDeposit.create({
      data: { tenantId, contractId: contrato.id, amount: '90000.00', currency: 'ARS', heldBy: 'Inmobiliaria', refundRule: 'MismaMoneda', status: 'Cobrado' },
    });
    await http().post(`/api/contracts/${contrato.id}/terminate`).set(auth(token)).send({ terminationDate: '2026-11-10', reason: REASON }).expect(201);
    await legacyDelete('person', inquilino.id);

    await http().post(`/api/persons/${inquilino.id}/restore`).set(auth(token)).expect(200);
    expect((await http().delete(`/api/persons/${inquilino.id}`).set(auth(token)).expect(409)).body.error).toBe('PERSON_HAS_OPEN_CONTRACTS');
    await http().post(`/api/contracts/${contrato.id}/handover`).set(auth(token)).send({ deliveredAt: '2026-11-25' }).expect(201);
    expect((await http().delete(`/api/persons/${inquilino.id}`).set(auth(token)).expect(409)).body.error).toBe('PERSON_HAS_PENDING_DEPOSIT');
  });

  it('CP-3116 — restaurar un proveedor no le devuelve el rol a quien dejó de ser proveedor antes de eliminarse; con la persona viva devuelve perfil y rol, y lo dice', async () => {
    const user = await admin('cp3116');
    const token = user.accessToken;
    const raw = rawPrisma();
    const ex = await proveedor(token, 'Ex');
    await http().post(`/api/persons/${ex.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    expect((await http().delete(`/api/providers/${ex.id}`).set(auth(token)).expect(200)).body.scope).toBe('profile');
    await http().delete(`/api/persons/${ex.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/providers/${ex.id}/restore`).set(auth(token)).expect(404);
    expect(res.body.error).toBe('PROVIDER_NOT_FOUND');
    expect((await raw.person.findUniqueOrThrow({ where: { id: ex.id } })).deletedAt).not.toBeNull();
    expect(await raw.personRoleAssignment.count({ where: { personId: ex.id, role: PersonRole.Proveedor, deletedAt: null } })).toBe(0);
    // Desde Personas vuelve la persona, sin el perfil ni el rol.
    expect((await http().post(`/api/persons/${ex.id}/restore`).set(auth(token)).expect(200)).body.providerProfileRestored).toBe(false);
    expect(await raw.personRoleAssignment.count({ where: { personId: ex.id, role: PersonRole.Proveedor, deletedAt: null } })).toBe(0);

    const vivo = await proveedor(token, 'Vivo');
    await http().post(`/api/persons/${vivo.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    await http().delete(`/api/providers/${vivo.id}`).set(auth(token)).expect(200);
    const perfil = await http().post(`/api/providers/${vivo.id}/restore`).set(auth(token)).expect(200);
    expect(perfil.body).toMatchObject({ personRestored: false, profileRestored: true, roleRestored: true });

    const entero = await proveedor(token, 'Entero');
    await http().delete(`/api/providers/${entero.id}`).set(auth(token)).expect(200);
    const todo = await http().post(`/api/providers/${entero.id}/restore`).set(auth(token)).expect(200);
    expect(todo.body).toMatchObject({ personRestored: true, profileRestored: true, roleRestored: false });
  });

  it('CP-3117 — si una unión mueve al interesado a otra persona mientras se restaura, la restauración bloquea a la persona correcta y ve su baja', async () => {
    const user = await admin('cp3117');
    const token = user.accessToken;
    const raw = rawPrisma();
    const b = await persona(token, 'Original');
    const a = await persona(token, 'Destino');
    const lead = await interesado(token, b.id);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);

    let pending!: Promise<request.Response>;
    await raw.$transaction(
      async (holdA) => {
        await holdA.$queryRaw`SELECT id FROM persons WHERE id = ${a.id} FOR NO KEY UPDATE`;
        await raw.$transaction(
          async (holdB) => {
            // La restauración leyó a B y espera su bloqueo; mientras tanto el interesado pasa a A.
            await holdB.$queryRaw`SELECT id FROM persons WHERE id = ${b.id} FOR UPDATE`;
            pending = http().post(`/api/leads/${lead.id}/restore`).set(auth(token)).then((r) => r);
            await waitsForLock();
            await holdB.lead.update({ where: { id: lead.id }, data: { personId: a.id } });
          },
          { timeout: 20_000 },
        );
        // Con B ya libre, la restauración tiene que volver a esperar, ahora por A, y ver su baja.
        await waitsForLock();
        await holdA.person.update({ where: { id: a.id }, data: { deletedAt: new Date(), isActive: false } });
      },
      { timeout: 30_000 },
    );
    const res = await pending;
    expect([res.status, res.body.error, res.body.personId]).toEqual([409, 'LEAD_PERSON_DELETED', a.id]);
    expect((await raw.lead.findUniqueOrThrow({ where: { id: lead.id } })).deletedAt).not.toBeNull();
  });

  it('CP-3118 — el perfil de proveedor sin el rol (pausado, forma vieja de dejar de ser proveedor) vuelve como estaba pero no se informa como proveedor', async () => {
    const user = await admin('cp3118');
    const token = user.accessToken;
    const raw = rawPrisma();
    const p = await proveedor(token, 'Sin rol');
    await raw.personRoleAssignment.deleteMany({ where: { personId: p.id, role: PersonRole.Proveedor } });
    await raw.providerProfile.update({ where: { personId: p.id }, data: { isActive: false } });
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200);
    expect(res.body).toMatchObject({ providerProfileRestored: false, providerProfilePaused: false });
    expect(await raw.providerProfile.findUniqueOrThrow({ where: { personId: p.id } })).toMatchObject({ deletedAt: null, isActive: false });
  });

  it('CP-3120 — la importación por lotes rechaza en la actualización el DNI o el CUIT de una persona eliminada, con el id para restaurarla', async () => {
    const user = await admin('cp3120');
    const token = user.accessToken;
    await persona(token, 'Existente', { externalRef: 'P-EXISTE' });
    const vieja = await persona(token, 'Vieja', { dni: '28999888', cuit: '20123456786' });
    await http().delete(`/api/persons/${vieja.id}`).set(auth(token)).expect(200);
    const importar = (row: Record<string, unknown>) =>
      http()
        .post('/api/import/batches')
        .set(auth(token))
        .send({ dryRun: false, persons: [{ externalRef: 'P-EXISTE', firstName: 'Existente', lastName: 'Prueba', ...row }], properties: [], contracts: [] })
        .expect(201);
    for (const [field, row] of [
      ['dni', { dni: '28999888' }],
      ['cuit', { cuit: '20-12345678-6' }],
    ] as const) {
      const lote = await importar(row);
      const error = lote.body.rows.find((r: any) => r.externalRef === 'P-EXISTE').errors[0];
      expect(error).toMatchObject({ code: 'DUPLICATE_KEY', field });
      expect(error.message).toContain('eliminada');
      expect(error.message).toContain(vieja.id);
    }
  });

  it('CP-3121 — la unión no le copia a la conservada un DNI que ya es de una persona eliminada (no unida) y lo informa', async () => {
    const user = await admin('cp3121');
    const token = user.accessToken;
    const keep = await persona(token, 'Conservada');
    const dup = await persona(token, 'Duplicada', { dni: '28999888', phone: '351000000' });
    const otra = await anterior(token, 'Otra', { dni: '28999888' });
    await http().delete(`/api/persons/${otra.id}`).set(auth(token)).expect(200);

    const res = await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
    expect(res.body.fillSkipped).toEqual([{ field: 'dni', conflictingPersonId: otra.id }]);
    const kept = await rawPrisma().person.findUniqueOrThrow({ where: { id: keep.id } });
    expect(kept.dni).toBeNull();
    expect(kept.phone).toBe('351000000');
  });

  it('CP-3122 — las rutas de restauración y las lecturas de interesados y proveedores enmascaran DNI, CUIT y cuentas a quien la política se los oculta', async () => {
    const user = await admin('cp3122');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const gerente = await withRole(tenantId, 'cp3122', UserRole.Gerente);
    const ventas = await withRole(tenantId, 'cp3122', UserRole.Ventas);
    const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
    await http()
      .put('/api/tenants/me/read-policy')
      .set(auth(token))
      .send({ ...policy, 'persons.document': [UserRole.Admin], 'persons.bankAccounts': [UserRole.Admin] })
      .expect(200);

    const p = await persona(token, 'Documentada', { dni: '28999888', cuit: '20123456786', bankName: 'Banco', cbu: '0170000040000000123456' });
    const lead = await interesado(token, p.id);
    const prov = await proveedor(token, 'Documentado', { cuit: '20111111112' });
    const hidden = (body: unknown) => {
      const text = JSON.stringify(body);
      expect(text).not.toContain('28999888');
      expect(text).not.toContain('12345678');
      expect(text).not.toContain('11111111');
      expect(text).not.toContain('0170000040000000123456');
    };
    hidden((await http().get(`/api/leads/${lead.id}`).set(auth(ventas)).expect(200)).body);
    hidden((await http().get('/api/leads').set(auth(ventas)).expect(200)).body);
    hidden((await http().get(`/api/providers/${prov.id}`).set(auth(ventas)).expect(200)).body);
    hidden((await http().get('/api/providers').set(auth(ventas)).expect(200)).body);
    expect((await http().get(`/api/leads/${lead.id}`).set(auth(token)).expect(200)).body.person.dni).toBe('28999888');
    expect((await http().get(`/api/providers/${prov.id}`).set(auth(token)).expect(200)).body.cuit).toBe('20-11111111-2');

    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    hidden((await http().post(`/api/leads/${lead.id}/restore`).set(auth(ventas)).expect(200)).body);
    await http().delete(`/api/leads/${lead.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    hidden((await http().post(`/api/persons/${p.id}/restore`).set(auth(gerente)).expect(200)).body);
    await http().delete(`/api/providers/${prov.id}`).set(auth(token)).expect(200);
    hidden((await http().post(`/api/providers/${prov.id}/restore`).set(auth(gerente)).expect(200)).body);
    // Con permiso, la restauración trae los datos.
    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);
    expect((await http().post(`/api/persons/${p.id}/restore`).set(auth(token)).expect(200)).body.person.dni).toBe('28999888');
  });

  it('CP-3123 — el 409 del alta con el CUIT o el DNI de una eliminada no lleva su id a quien no puede leer documentos', async () => {
    const user = await admin('cp3123');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const ventas = await withRole(tenantId, 'cp3123', UserRole.Ventas);
    const vieja = await persona(token, 'Vieja', { dni: '28999888', cuit: '20123456786' });
    await http().delete(`/api/persons/${vieja.id}`).set(auth(token)).expect(200);
    const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
    await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin, UserRole.Gerente] }).expect(200);

    for (const body of [{ cuit: '20123456786' }, { dni: '28999888' }]) {
      const res = await http().post('/api/persons').set(auth(ventas)).send({ firstName: 'N', lastName: 'X', ...body }).expect(409);
      expect(res.body.error).toMatch(/^PERSON_(CUIT|DNI)_BELONGS_TO_DELETED$/);
      expect(res.body.personId).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain(vieja.id);
      const prov = await http().post('/api/providers').set(auth(ventas)).send({ firstName: 'N', lastName: 'X', rubros: ['Gas'], coverageZones: ['CABA'], ...body }).expect(409);
      expect(prov.body.personId).toBeUndefined();
    }
    const admin409 = await http().post('/api/persons').set(auth(token)).send({ firstName: 'N', lastName: 'X', dni: '28999888' }).expect(409);
    expect(admin409.body.personId).toBe(vieja.id);
  });

  it('CP-3124 — la entrega de un rescindido con la propiedad eliminada se turna con la propiedad y la libera', async () => {
    const user = await admin('cp3124');
    const token = user.accessToken;
    const raw = rawPrisma();
    const owner = await persona(token, 'Locadora', {}, PersonRole.Propietario);
    const inquilino = await persona(token, 'Inquilina', {}, PersonRole.Inquilino);
    const casa = await propiedad(token, 'Casa eliminada');
    const contrato = await alquilerActivo(token, casa.id, owner.id, inquilino.id);
    await http().post(`/api/contracts/${contrato.id}/terminate`).set(auth(token)).send({ terminationDate: '2026-11-10', reason: REASON }).expect(201);
    await legacyDelete('property', casa.id);

    let pending!: Promise<request.Response>;
    await raw.$transaction(
      async (tx) => {
        // Una restauración (o cualquiera que tome la fila de la propiedad) la tiene: la entrega espera.
        await tx.$queryRaw`SELECT id FROM properties WHERE id = ${casa.id} FOR UPDATE`;
        pending = http().post(`/api/contracts/${contrato.id}/handover`).set(auth(token)).send({ deliveredAt: '2026-11-25' }).then((r) => r);
        await waitsForLock();
      },
      { timeout: 20_000 },
    );
    expect((await pending).status).toBe(201);
    expect(await rentalState(casa.id)).toBe('Disponible');
  });

  it('CP-3125 — una persona unida antes de que existiera mergedIntoId (solo la nota «Unida con …») no se restaura', async () => {
    const user = await admin('cp3125');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const raw = rawPrisma();
    const keep = await persona(token, 'Conservada');
    const vieja = await raw.person.create({
      data: {
        tenantId,
        firstName: 'Unida',
        lastName: 'Vieja',
        deletedAt: new Date(),
        isActive: false,
        notes: `Cliente de 2019\nUnida con Prueba, Conservada (${keep.id}) el 2026-10-01`,
      },
    });
    const res = await http().post(`/api/persons/${vieja.id}/restore`).set(auth(token)).expect(409);
    expect(res.body).toMatchObject({ error: 'PERSON_MERGED', mergedIntoId: keep.id, mergedInto: { id: keep.id, name: 'Conservada Prueba' } });
    // Una nota que solo menciona la unión, sin el formato de la unión, no alcanza: se restaura.
    const ambigua = await raw.person.create({
      data: { tenantId, firstName: 'Nota', lastName: 'Libre', deletedAt: new Date(), isActive: false, notes: 'Unida con su hermana en el contrato' },
    });
    await http().post(`/api/persons/${ambigua.id}/restore`).set(auth(token)).expect(200);
  });

  it('CP-3129 — la unión en cadena pasa el DNI a la conservada (las ya unidas no cuentan) y copia un DNI que también tiene otra viva, informándolo', async () => {
    const user = await admin('cp3129');
    const token = user.accessToken;
    const raw = rawPrisma();
    const merge = (keepId: string, mergeId: string) =>
      http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId, mergeIds: [mergeId] }).expect(201);

    // D le pasa su DNI a B; después B se une con A: A tiene que quedar con ese DNI (D, ya unida, no es «otra persona»).
    const d = await persona(token, 'Dora', { dni: '28999888' });
    const b = await persona(token, 'Berta');
    const a = await persona(token, 'Ana');
    await merge(b.id, d.id);
    expect((await raw.person.findUniqueOrThrow({ where: { id: b.id } })).dni).toBe('28999888');
    const chain = await merge(a.id, b.id);
    expect(chain.body.fillSkipped).toEqual([]);
    expect((await raw.person.findUniqueOrThrow({ where: { id: a.id } })).dni).toBe('28999888');

    // El DNI no es único entre vivas: se copia y se informa con quién se comparte. El CUIT sí se saltea si choca.
    const keep = await persona(token, 'Conservada');
    const dup = await persona(token, 'Duplicada', { dni: '30111222' });
    const viva = await anterior(token, 'Viva', { dni: '30111222' });
    const shared = await merge(keep.id, dup.id);
    expect(shared.body.fillSkipped).toEqual([]);
    expect(shared.body.fillShared).toEqual([{ field: 'dni', sharedWithPersonId: viva.id }]);
    expect((await raw.person.findUniqueOrThrow({ where: { id: keep.id } })).dni).toBe('30111222');
  });

  it('CP-3130 — un rol al que la política le oculta los documentos no borra ni cambia a ciegas el DNI ni el CUIT al editar (403 DOCUMENT_READ_REQUIRED); sí puede cargar uno en una ficha sin él, y quien los ve los borra', async () => {
    const user = await admin('cp3130');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const ventas = await withRole(tenantId, 'cp3130', UserRole.Ventas);
    const raw = rawPrisma();
    const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
    await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin] }).expect(200);

    const p = await persona(token, 'Documentada', { dni: '28999888', cuit: '20123456786' });
    const prov = await proveedor(token, 'Documentado', { cuit: '20111111112', dni: '27333444' });
    // Regla 22: vaciar o cambiar un documento ya cargado sin poder leerlo es 403; repetir el mismo valor también (no se compara).
    for (const body of [{ cuit: '' }, { cuit: null, dni: null }, { dni: '' }, { dni: '30111222' }, { dni: '28.999.888' }]) {
      const person = await http().patch(`/api/persons/${p.id}`).set(auth(ventas)).send({ notes: 'editada', ...body });
      expect([person.status, person.body.error]).toEqual([403, 'DOCUMENT_READ_REQUIRED']);
      const provider = await http().patch(`/api/providers/${prov.id}`).set(auth(ventas)).send({ notes: 'editado', ...body });
      expect([provider.status, provider.body.error]).toEqual([403, 'DOCUMENT_READ_REQUIRED']);
    }
    await http().patch(`/api/persons/${p.id}`).set(auth(ventas)).send({ notes: 'editada' }).expect(200);
    await http().patch(`/api/providers/${prov.id}`).set(auth(ventas)).send({ notes: 'editado' }).expect(200);
    expect(await raw.person.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ dni: '28999888', cuit: '20-12345678-6', notes: 'editada' });
    expect(await raw.person.findUniqueOrThrow({ where: { id: prov.id } })).toMatchObject({ dni: '27333444', cuit: '20-11111111-2' });

    // En una ficha sin documento sí se puede escribir uno nuevo.
    const sinDni = await persona(token, 'Sindni');
    await http().patch(`/api/persons/${sinDni.id}`).set(auth(ventas)).send({ dni: '30111222' }).expect(200);
    expect((await raw.person.findUniqueOrThrow({ where: { id: sinDni.id } })).dni).toBe('30111222');
    // Quien ve los documentos los borra como siempre.
    await http().patch(`/api/persons/${p.id}`).set(auth(token)).send({ cuit: null, dni: null }).expect(200);
    expect(await raw.person.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ dni: null, cuit: null });
    await http().patch(`/api/providers/${prov.id}`).set(auth(token)).send({ cuit: null }).expect(200);
    expect((await raw.person.findUniqueOrThrow({ where: { id: prov.id } })).cuit).toBeNull();
  });

  it('CP-3131 — a quien no puede leer documentos la búsqueda no lo deja confirmar un DNI o un CUIT, ni la calidad de datos se los muestra', async () => {
    const user = await admin('cp3131');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    const ventas = await withRole(tenantId, 'cp3131', UserRole.Ventas);
    const gerente = await withRole(tenantId, 'cp3131', UserRole.Gerente);
    const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
    await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin] }).expect(200);

    const p = await persona(token, 'Buscada', { dni: '28999888', cuit: '20123456786' });
    await anterior(token, 'Gemela', { dni: '28999888' });
    const borrada = await persona(token, 'Borrada', { cuit: '20111111112' });
    await http().delete(`/api/persons/${borrada.id}`).set(auth(token)).expect(200);
    const search = (who: string, q: string, extra = '') =>
      http().get(`/api/persons?search=${encodeURIComponent(q)}${extra}`).set(auth(who)).expect(200);

    for (const q of ['28999888', '20123456786', '20-12345678-6', '12345678']) {
      expect(idsOf((await search(ventas, q)).body)).toEqual([]);
    }
    expect(idsOf((await search(ventas, '20-11111111-2', '&deleted=include')).body)).toEqual([]);
    // Por nombre sigue encontrando; quien ve los documentos busca también por ellos.
    expect(idsOf((await search(ventas, 'Buscada')).body)).toEqual([p.id]);
    expect(idsOf((await search(token, '20-12345678-6')).body)).toEqual([p.id]);
    expect(idsOf((await search(token, '20-11111111-2', '&deleted=include')).body)).toEqual([borrada.id]);

    // Calidad de datos: el hallazgo del DNI repetido no trae el número a quien no lo puede leer.
    const hidden = (await http().get('/api/data-quality/duplicate-dni').set(auth(gerente)).expect(200)).body;
    expect(hidden.total).toBe(1);
    expect(JSON.stringify(hidden)).not.toContain('28999888');
    const shown = (await http().get('/api/data-quality/duplicate-dni').set(auth(token)).expect(200)).body;
    expect(JSON.stringify(shown)).toContain('28999888');
  });
});
