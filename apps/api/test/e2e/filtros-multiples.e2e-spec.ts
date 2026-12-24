import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  PersonRole,
  PropertyType,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
  LeadSource,
  TicketPriority,
} from '@realfy/shared';

const PASSWORD = 'Password123!';

/** Filtros de varias opciones en el resto de los listados y búsquedas sin acentos en los que faltaban. */
describe('Filtros múltiples en todos los listados (e2e)', () => {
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
  const q = (s: string) => encodeURIComponent(s);
  const rows = (res: request.Response): any[] => res.body.items ?? res.body.data;
  const ids = (res: request.Response) => rows(res).map((i) => i.id).sort();

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: 'Prueba' });
    return { token: admin.accessToken as string, userId: admin.user.id as string };
  }

  async function person(token: string, firstName: string, lastName: string, role: PersonRole) {
    const id = (await post(token, '/persons', { firstName, lastName }).expect(201)).body.id as string;
    await post(token, `/persons/${id}/roles`, { role }).expect(201);
    return id;
  }

  async function contract(token: string, title: string, lessor: string, tenant: string) {
    const property = (await post(token, '/properties', { title, type: PropertyType.Departamento, street: 'Avenida Córdoba', city: 'Neuquén' }).expect(201)).body;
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
    }).expect(201);
    return res.body.id as string;
  }

  it('CP-4920 — reclamos: varios estados, prioridades y responsables a la vez; título y descripción sin acentos', async () => {
    const a = await agency('fm-1');
    const b = await agency('fm-1-otra');
    const propertyOf = new Map<string, string>();
    for (const { token } of [a, b]) {
      const property = await post(token, '/properties', { title: 'Depto', type: PropertyType.Departamento, street: 'Calle Uno', city: 'Neuquén' }).expect(201);
      propertyOf.set(token, property.body.id);
    }
    const ticket = async (token: string, title: string, priority: TicketPriority, extra: object = {}) =>
      (await post(token, '/tickets', { propertyId: propertyOf.get(token), title, priority, ...extra }).expect(201)).body.id as string;
    const alta = await ticket(a.token, 'Pérdida de agua', TicketPriority.Alta, { assignedToUserId: a.userId });
    const baja = await ticket(a.token, 'Cerradura', TicketPriority.Baja, { description: 'El portón quedó trabado' });
    await ticket(a.token, 'Pintura', TicketPriority.Media);
    await ticket(b.token, 'Pérdida de gas', TicketPriority.Alta);

    expect(ids(await get(a.token, '/tickets?priority=Alta,Baja').expect(200))).toEqual([alta, baja].sort());
    expect(ids(await get(a.token, '/tickets?priority=Alta&priority=Baja').expect(200))).toEqual([alta, baja].sort());
    expect(ids(await get(a.token, '/tickets?priority=Alta').expect(200))).toEqual([alta]);
    expect(ids(await get(a.token, `/tickets?assignedToUserId=${a.userId},${b.userId}`).expect(200))).toEqual([alta]);
    expect(rows(await get(a.token, '/tickets?status=Abierto,Asignado').expect(200))).toHaveLength(3);
    expect(rows(await get(a.token, '/tickets?open=true&status=Resuelto,Cerrado').expect(200))).toHaveLength(0);
    expect(ids(await get(a.token, `/tickets?q=${q('PERDIDA')}`).expect(200))).toEqual([alta]);
    expect(ids(await get(a.token, `/tickets?q=${q('porton')}`).expect(200))).toEqual([baja]);
    expect(rows(await get(a.token, `/tickets?q=${q('%')}`).expect(200))).toHaveLength(0);
    for (const bad of ['priority=Alta,Ninguna', 'status=Inventado', 'categoryId=x', 'assignedToUserId=x']) {
      await get(a.token, `/tickets?${bad}`).expect(400);
    }
  });

  it('CP-4921 — interesados: varios orígenes, estados, etapas y responsables, sin ver los de otra inmobiliaria', async () => {
    const a = await agency('fm-2');
    const b = await agency('fm-2-otra');
    const stagesOf = async (token: string) => (await get(token, '/pipelines').expect(200)).body as { id: string; stages: { id: string }[] }[];
    const lead = async (token: string, name: string, source: LeadSource) => {
      const [pipeline] = await stagesOf(token);
      const body = { firstName: name, lastName: 'Prueba', email: `${name.toLowerCase()}@correo.test`, pipelineId: pipeline.id, source };
      return (await post(token, '/leads', body).expect(201)).body;
    };
    const web = await lead(a.token, 'Web', LeadSource.WebInquiry);
    const [first, second] = Object.values(LeadSource).filter((s) => s !== LeadSource.WebInquiry);
    const other = await lead(a.token, 'Otro', first);
    await lead(a.token, 'Fuera', second);
    await lead(b.token, 'Ajeno', LeadSource.WebInquiry);

    expect(ids(await get(a.token, `/leads?source=${LeadSource.WebInquiry},${first}`).expect(200))).toEqual([web.id, other.id].sort());
    expect(rows(await get(a.token, '/leads?status=Nuevo,Contactado').expect(200))).toHaveLength(3);
    const stageIds = (await stagesOf(a.token))[0].stages.map((s) => s.id);
    expect(rows(await get(a.token, `/leads?currentStageId=${stageIds.join(',')}`).expect(200))).toHaveLength(3);
    for (const bad of ['source=Paloma', 'currentStageId=x', 'assignedToUserId=x,y', 'status=Nuevo,Nada']) {
      await get(a.token, `/leads?${bad}`).expect(400);
    }
  });

  it('CP-4922 — los demás listados aceptan dos opciones, una sola, y rechazan una inválida', async () => {
    const { token, userId } = await agency('fm-3');
    const cases: [string, string, string][] = [
      ['/liquidaciones', 'status', 'Borrador,Pendiente'],
      ['/renditions', 'status', 'Borrador,Aprobada'],
      ['/invoices', 'type', 'FacturaA,FacturaB'],
      ['/fees', 'status', 'Pendiente,Pagado'],
      ['/fees', 'payerRole', 'Locador,Inquilino'],
      ['/fees/installments', 'status', 'Pendiente,Pagada'],
      ['/sales-operations', 'status', 'Reservada,Boleto'],
      ['/collection-cases', 'stage', 'Recordatorio,Judicial'],
      ['/cash-movements', 'category', 'AlquilerCobrado,Gasto'],
      ['/conversations', 'status', 'Nueva,Resuelta'],
      ['/conversations', 'channel', 'Email,Telefono'],
      ['/conversations', 'assignee', `me,none,${userId}`],
      ['/audit-logs', 'action', 'CREATE,UPDATE'],
      ['/audit-logs', 'entity', 'Person,Contract'],
      ['/bills-intake/documents', 'status', 'RequiereRevision,Procesada'],
      ['/follow-ups', 'light', 'red,yellow'],
      ['/follow-ups', 'status', 'Abierto,Cerrado'],
      ['/charges', 'status', 'Pendiente,Anulado'],
      ['/charges', 'chargedTo', 'Inquilino,Locador'],
      ['/owner-statements', 'status', 'Borrador,Emitido'],
      ['/outbox', 'channel', 'Email,WhatsApp'],
      ['/invoices/pending', 'status', 'Pendiente,Fallido'],
    ];
    const failures: string[] = [];
    for (const [path, name, value] of cases) {
      const values = value.split(',');
      for (const query of [`${name}=${value}`, values.map((v) => `${name}=${v}`).join('&'), `${name}=${values[0]}`]) {
        const res = await get(token, `${path}?${query}`);
        if (res.status !== 200) failures.push(`${path}?${query} -> ${res.status} ${JSON.stringify(res.body.details ?? res.body.message)}`);
      }
      // En auditoría el nombre de entidad es libre: no hay un valor que sea inválido por sí mismo.
      if (name === 'entity') continue;
      const bad = await get(token, `${path}?${name}=${values[0]},Inventado`);
      if (bad.status !== 400) failures.push(`${path}?${name}=Inventado -> ${bad.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('CP-4923 — auditoría: dos entidades a la vez traen la suma de las dos, solo de la propia inmobiliaria', async () => {
    const a = await agency('fm-4');
    const b = await agency('fm-4-otra');
    await person(a.token, 'Ana', 'Auditada', PersonRole.Inquilino);
    await post(a.token, '/properties', { title: 'Uno', type: PropertyType.Casa }).expect(201);
    await post(b.token, '/properties', { title: 'Ajena', type: PropertyType.Casa }).expect(201);
    const total = async (query: string) => (await get(a.token, `/audit-logs?limit=100&${query}`).expect(200)).body.total as number;
    const entities = (await get(a.token, '/audit-logs/entities').expect(200)).body as string[];
    const [first, second] = entities;
    expect(entities.length).toBeGreaterThan(1);
    expect(await total(`entity=${first},${second}`)).toBe((await total(`entity=${first}`)) + (await total(`entity=${second}`)));
  });

  it('CP-4924 — contratos y locadores: «Gomez» encuentra «Gómez» y la dirección sin acentos, sin ver otra inmobiliaria', async () => {
    const a = await agency('fm-5');
    const b = await agency('fm-5-otra');
    const seed = async (token: string, lastName: string) => {
      const lessor = await person(token, 'Olga', lastName, PersonRole.Propietario);
      const tenant = await person(token, 'Inés', 'Muñoz', PersonRole.Inquilino);
      return { lessor, id: await contract(token, `Depto ${lastName}`, lessor, tenant) };
    };
    const mine = await seed(a.token, 'Gómez');
    await seed(b.token, 'Gómez');

    for (const s of ['Gomez', 'GÓMEZ', 'munoz', 'cordoba neuquen']) {
      expect(ids(await get(a.token, `/contracts?search=${q(s)}`).expect(200))).toEqual([mine.id]);
    }
    expect((await get(a.token, '/contracts?search=gomes').expect(200)).body.total).toBe(0);
    const owners = (await get(a.token, '/owners/balances?search=Gomez').expect(200)).body;
    expect(owners.items.map((i: any) => i.personId)).toEqual([mine.lessor]);
  });

  it('CP-4925 — plantillas, bandeja y ciudad de la propiedad se buscan sin acentos, solo en la propia inmobiliaria', async () => {
    const a = await agency('fm-6');
    const b = await agency('fm-6-otra');
    for (const { token } of [a, b]) {
      await post(token, '/email-templates', { name: 'Notificación', subject: 'Vencimiento próximo', body: 'Hola' }).expect(201);
      await post(token, '/conversations/calls', { name: 'Raúl Demo', phone: '351 555-0113', summary: 'Consulta' }).expect(201);
      await post(token, '/properties', { title: 'Casa', type: PropertyType.Casa, city: 'Río Cuarto' }).expect(201);
    }
    for (const path of [
      `/email-templates?search=${q('notificacion')}`,
      `/email-templates?search=${q('PROXIMO')}`,
      `/conversations?search=${q('raul')}`,
      `/properties?city=${q('rio cuarto')}`,
    ]) {
      expect(rows(await get(a.token, path).expect(200))).toHaveLength(1);
    }
  });
});
