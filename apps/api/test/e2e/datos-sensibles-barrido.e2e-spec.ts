import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { writeFileSync } from 'node:fs';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  DATA_QUALITY_CHECKS,
  DEFAULT_READ_POLICY,
  GuaranteeStatus,
  GuaranteeType,
  LeadSource,
  PersonRole,
  PropertyType,
  RendicionStatus,
  UserRole,
} from '@realfy/shared';
import { cleanDatabase, createUserDirect, loginUser, registerUser } from '../helpers/test-utils';
import { concretePaths, discoverRoutes, pdfDefinitionText, responseText, roleReaches, SweptRoute } from '../helpers/route-sweep';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PdfRendererService } from '../../src/common/pdf/pdf-renderer.service';
import { REPORT_KEYS } from '../../src/modules/reports/report-registry';

/**
 * Regresión de datos sensibles: con una inmobiliaria cuya política de lectura le oculta los documentos (DNI, CUIT) y
 * los datos bancarios (CBU, alias, banco) a los roles que no son Admin ni Gerente, se recorren TODAS las rutas GET que
 * el registro de roles le permite a cada uno de esos roles (también las exportaciones y los PDF) y falla si un valor
 * centinela de una persona aparece en cualquier respuesta, salvo en las excepciones legítimas por diseño de
 * {@link BY_DESIGN}, cada una con su motivo. Una ruta nueva entra sola: sale del registro `route-roles.golden.json`.
 */

const PASSWORD = 'Password123!';

type Kind = 'cuit' | 'dni' | 'cbu' | 'alias' | 'banco';

/** Tres personas con datos inconfundibles y ficticios (prefijo 99, banco 999). */
const SENTINELS = [
  { n: 1, dni: '99001111', cuit: '27-99001111-2', cbu: '9998880000000000000001', alias: 'CENTINELA.UNO.ALIAS', bank: 'Banco Centinela Uno' },
  { n: 2, dni: '99002222', cuit: '20-99002222-5', cbu: '9998880000000000000002', alias: 'CENTINELA.DOS.ALIAS', bank: 'Banco Centinela Dos' },
  { n: 3, dni: '99003333', cuit: '20-99003333-2', cbu: '9998880000000000000003', alias: 'CENTINELA.TRES.ALIAS', bank: 'Banco Centinela Tres' },
] as const;

const dotted = (dni: string) => `${dni.slice(0, 2)}.${dni.slice(2, 5)}.${dni.slice(5)}`;

/** Formas en que cada dato puede salir escrito. El CUIT se busca antes que el DNI (lo contiene). */
const FORMS: Array<{ kind: Kind; person: number; forms: string[] }> = [
  ...SENTINELS.map((s) => ({ kind: 'cuit' as Kind, person: s.n, forms: [s.cuit, s.cuit.replace(/-/g, '')] })),
  ...SENTINELS.map((s) => ({ kind: 'cbu' as Kind, person: s.n, forms: [s.cbu] })),
  ...SENTINELS.map((s) => ({ kind: 'dni' as Kind, person: s.n, forms: [s.dni, dotted(s.dni)] })),
  ...SENTINELS.map((s) => ({ kind: 'alias' as Kind, person: s.n, forms: [s.alias] })),
  ...SENTINELS.map((s) => ({ kind: 'banco' as Kind, person: s.n, forms: [s.bank] })),
];

/** Datos centinela que aparecen en un texto, como `cuit:2`, `cbu:1`... */
function findSentinels(text: string): string[] {
  let rest = text;
  const found = new Set<string>();
  for (const { kind, person, forms } of FORMS) {
    for (const form of forms) {
      if (rest.includes(form)) {
        found.add(`${kind}:${person}`);
        rest = rest.split(form).join('[x]');
      }
    }
  }
  return [...found].sort();
}

/**
 * Rutas que entregan un dato sensible a un rol sin lectura por diseño. Clave: `MÉTODO /api/ruta/:param`. Cada una
 * dice qué datos puede entregar y por qué; el responsable de producto las valida (docs/api.md, «Quién ve qué dato
 * sensible y por qué»).
 */
const FISCAL = 'CUIT del emisor y del receptor: datos fiscales del comprobante y del Libro IVA; los gobierna el recurso invoices';
const AGENCY = 'El CUIT de estas respuestas es el de la inmobiliaria, no el de una persona';
const BY_DESIGN: Record<string, { kinds: Kind[]; reason: string }> = {
  'GET /api/invoices': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/invoices/:id': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/invoices/:id/pdf': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/invoices/issuers': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/invoices/libro-iva': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/invoices/libro-iva/:id/download': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/dashboard/fiscal': { kinds: ['cuit'], reason: FISCAL },
  'GET /api/tenants/me': { kinds: ['cuit'], reason: AGENCY },
  'GET /api/tenants/me/read-policy': { kinds: ['cuit'], reason: AGENCY },
  'GET /api/tenants/me/operational-defaults': { kinds: ['cuit'], reason: AGENCY },
  'GET /api/tenants/me/read-access': { kinds: ['cuit'], reason: AGENCY },
};

/** Valores de consulta que se agregan si la ruta rechaza el pedido sin ellos (400/422). */
const FALLBACK_QUERY = 'from=2026-01-01&to=2026-12-31&period=2026-01&month=1&year=2026&dateFrom=2026-01-01&dateTo=2026-12-31';

interface Hit {
  route: string;
  url: string;
  status: number;
  found: string[];
}

describe('Barrido de datos sensibles por rol (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<UserRole, string>;
  let tenantId = '';
  let slug = '';
  const ids: Record<string, string[]> = {};
  const people: Array<{ id: string; lastName: string }> = [];
  let portalToken = '';
  const routes = discoverRoutes().filter((r) => r.method === 'GET');

  /** Los PDF de prueba llevan el texto de su definición: así el barrido ve lo que imprimiría el PDF real. */
  const pdfRenderer = {
    render: async (definition: Record<string, unknown>) =>
      Buffer.from(`%PDF-1.4\n${pdfDefinitionText(definition).join('\n')}`, 'utf8'),
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const post = (token: string, path: string, body: unknown) =>
    request(app.getHttpServer()).post(`/api${path}`).set(auth(token)).send(body as object);
  const get = (token: string, path: string) => request(app.getHttpServer()).get(`/api${path}`).set(auth(token));

  const rawBody = (res: request.Response): Buffer =>
    Buffer.isBuffer(res.body) ? res.body : Buffer.from(typeof res.text === 'string' ? res.text : JSON.stringify(res.body ?? ''));

  async function fetchRaw(url: string, token?: string): Promise<{ status: number; body: Buffer }> {
    const req = request(app.getHttpServer()).get(url).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    if (token) req.set(auth(token));
    try {
      const res = await req.timeout(20000);
      return { status: res.status, body: rawBody(res) };
    } catch {
      return { status: 0, body: Buffer.alloc(0) };
    }
  }

  /** Recorre las rutas dadas con el token y devuelve, por ruta, los datos centinela que aparecieron. */
  async function sweep(
    list: SweptRoute[],
    token: string | undefined,
    statuses: Record<string, number> = {},
  ): Promise<{ hits: Hit[]; ok: number }> {
    const byParam: Record<string, string[]> = {
      slug: [slug],
      type: [...REPORT_KEYS],
      check: DATA_QUALITY_CHECKS.map((c) => c.id),
      seq: ['1'],
      cuit: ['20-12345678-6'],
      personId: ids.persons,
      contractId: ids.contracts,
      propertyId: ids.properties,
      leadId: ids.leads,
      ticketId: ids.tickets,
    };
    const fallback = [...new Set(Object.values(ids).flat())];
    const hits: Hit[] = [];
    let ok = 0;
    for (const route of list) {
      for (const path of concretePaths(route.path, byParam, ids, fallback)) {
        let res = await fetchRaw(path, token);
        if (res.status === 400 || res.status === 422) res = await fetchRaw(`${path}?${FALLBACK_QUERY}`, token);
        if (res.status >= 200 && res.status < 300) ok++;
        statuses[path] = res.status;
        const found = findSentinels(responseText(res.body));
        if (found.length) hits.push({ route: `${route.method} ${route.path}`, url: path, status: res.status, found });
      }
    }
    return { hits, ok };
  }

  /** Lo que queda de los hallazgos después de las excepciones legítimas por diseño. */
  function leaks(hits: Hit[]): Hit[] {
    return hits
      .map((h) => {
        const allowed = BY_DESIGN[h.route]?.kinds ?? [];
        return { ...h, found: h.found.filter((f) => !allowed.includes(f.split(':')[0] as Kind)) };
      })
      .filter((h) => h.found.length > 0);
  }

  const report: Record<string, unknown> = {};

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [(await import('../../src/app.module')).AppModule],
    })
      .overrideProvider(PdfRendererService)
      .useValue(pdfRenderer)
      .compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = moduleFixture.get(PrismaService);
    await cleanDatabase(prisma);

    const admin = await registerUser(app, { email: 'admin@barrido.test', password: PASSWORD, firstName: 'Admin', lastName: 'Barrido' });
    tenantId = admin.user.tenantId;
    tokens[UserRole.Admin] = admin.accessToken;
    for (const role of Object.values(UserRole).filter((r) => r !== UserRole.Admin)) {
      const email = `${role.toLowerCase()}@barrido.test`;
      await createUserDirect(prisma, tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    slug = 'barrido-sensible';
    await prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { slug } });
    const A = tokens[UserRole.Admin];

    // ── Personas centinela: 1 inquilina, 2 locador y proveedor, 3 garante.
    const names = ['Inquilina', 'Locador', 'Garante'];
    for (const s of SENTINELS) {
      const res = await post(A, '/persons', {
        firstName: 'Centinela',
        lastName: `${names[s.n - 1]} Sensible`,
        email: `centinela${s.n}@barrido.test`,
        phone: `+54911000000${s.n}`,
        dni: s.dni,
        cuit: s.cuit,
        bankName: s.bank,
        cbu: s.cbu,
        bankAlias: s.alias,
      }).expect(201);
      people.push({ id: res.body.id, lastName: res.body.lastName });
    }
    const [p1, p2, p3] = people.map((p) => p.id);
    // Una cuarta ficha con el DNI y el CBU de la 1: calidad de datos los informa como repetidos.
    const duplicate = await post(A, '/persons', {
      firstName: 'Centinela',
      lastName: 'Repetida Sensible',
      dni: SENTINELS[0].dni,
      bankName: SENTINELS[0].bank,
      cbu: SENTINELS[0].cbu,
    }).expect(201);
    await post(A, `/persons/${p1}/roles`, { role: PersonRole.Inquilino }).expect(201);
    await post(A, `/persons/${p2}/roles`, { role: PersonRole.Propietario }).expect(201);
    await post(A, `/persons/${p3}/roles`, { role: PersonRole.Garante }).expect(201);
    await post(A, `/persons/${p2}/roles`, { role: PersonRole.Proveedor }).expect(201);
    await prisma.baseClient.providerProfile.create({ data: { tenantId, personId: p2, rubros: ['Plomeria'], coverageZones: ['CABA'] } as never });

    const property = await post(A, '/properties', {
      title: 'Depto del barrido',
      type: PropertyType.Departamento,
      street: 'Calle Ficticia',
      number: '100',
      city: 'Buenos Aires',
      province: 'CABA',
      price: 100000,
      currency: 'ARS',
    }).expect(201);
    const propertyId = property.body.id;
    await prisma.baseClient.propertyOwnership.create({ data: { tenantId, propertyId, personId: p2, sharePct: '100' } });

    const contract = await post(A, '/contracts', {
      propertyId,
      contractType: ContractType.Alquiler,
      status: ContractStatus.Activo,
      startDate: '2026-01-01T00:00:00.000Z',
      endDate: '2028-01-01T00:00:00.000Z',
      rentAmount: '150000.00',
      rentCurrency: 'ARS',
      depositAmount: '150000.00',
      depositCurrency: 'ARS',
      adjustmentType: AdjustmentType.IPC,
      adjustmentPeriod: AdjustmentPeriod.Trimestral,
      persons: [
        { personId: p2, role: PersonRole.Propietario },
        { personId: p1, role: PersonRole.Inquilino },
        { personId: p3, role: PersonRole.Garante },
      ],
      guarantees: [
        { type: GuaranteeType.Seguro_de_caucion, status: GuaranteeStatus.Vigente, description: 'Póliza', amount: '1000.00', currency: 'ARS' },
      ],
    }).expect(201);
    const contractId = contract.body.id;
    const account = await prisma.baseClient.personBankAccount.findFirstOrThrow({ where: { personId: p2 } });
    await prisma.baseClient.contractLessor.updateMany({ where: { contractId }, data: { bankAccountId: account.id, payeePersonId: p2 } });

    // ── Liquidación enviada y cobrada (recibo, caja, cuenta corriente del locador).
    await post(A, '/liquidaciones/generate', { month: 1, year: 2026 }).expect(201);
    const liqs = (await get(A, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as Array<{ id: string }>;
    const liqId = liqs[0].id;
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(A, `/liquidaciones/${liqId}/transition`, { status }).expect(200);
    }
    const paid = await post(A, `/liquidaciones/${liqId}/payments`, {
      method: 'Transferencia',
      paidAt: '2026-01-08T12:00:00.000Z',
      amount: '150000',
    });
    const paymentId: string | undefined = paid.body?.registeredPayment?.id;

    // ── Interesado, ticket con presupuesto del proveedor, poder, rendición vieja, comprobante, venta, llaves, mora.
    const pipelines = (await get(A, '/pipelines').expect(200)).body as Array<{ id: string }>;
    const lead = await post(A, '/leads', { personId: p1, pipelineId: pipelines[0].id, source: LeadSource.PhoneCall }).expect(201);
    const ticket = await post(A, '/tickets', { propertyId, contractId, title: 'Pérdida de agua', priority: 'Media' }).expect(201);
    await prisma.baseClient.ticket.update({ where: { id: ticket.body.id }, data: { providerId: p2 } });
    const quote = await prisma.baseClient.ticketQuote.create({ data: { tenantId, ticketId: ticket.body.id, providerId: p2, amount: '5000' } });
    const power = await prisma.baseClient.powerOfAttorney.create({
      data: { tenantId, principalId: p2, agentId: p3, validFrom: new Date('2026-01-01') },
    });
    const rendicion = await prisma.baseClient.ownerRendicion.create({
      data: {
        tenantId,
        contractId,
        ownerId: p2,
        period: new Date('2026-01-01'),
        status: RendicionStatus.Depositada,
        rentCollected: '150000.00',
        commissionAmount: '0.00',
        adminFeeAmount: '0.00',
        deductionTotal: '0.00',
        netDeposit: '150000.00',
      },
    });
    const issuer = await prisma.baseClient.arcaIssuer.create({
      data: { tenantId, cuit: SENTINELS[1].cuit.replace(/-/g, ''), businessName: 'Centinela Locador Sensible', fiscalCondition: 'Monotributista', personId: p2 } as never,
    });
    const comprobante = await prisma.baseClient.comprobante.create({
      data: {
        tenantId,
        issuerId: issuer.id,
        type: 'FacturaC',
        cbteTipo: 11,
        puntoDeVenta: 1,
        numero: 1,
        environment: 'simulado',
        cbteFch: new Date('2026-01-08'),
        docTipo: 80,
        docNro: SENTINELS[0].cuit.replace(/-/g, ''),
        impTotal: '150000',
        impNeto: '150000',
        impIva: '0',
        impExento: '0',
        currency: 'ARS',
        cae: '12345678901234',
        caeFchVto: new Date('2026-01-18'),
        emittedAt: new Date('2026-01-08'),
      } as never,
    });
    const sale = await prisma.baseClient.salesOperation.create({ data: { tenantId, propertyId } });
    await prisma.baseClient.salesParty.create({ data: { tenantId, salesOpId: sale.id, role: 'Comprador', personId: p1 } as never });
    const keySet = await prisma.baseClient.keySet.create({ data: { tenantId, propertyId, label: 'Juego 1', holderPersonId: p1 } as never });
    const collection = await prisma.baseClient.collectionCase.create({
      data: { tenantId, contractId, overdueSince: new Date('2026-01-11'), openedOn: new Date('2026-01-20') } as never,
    });
    const admins = await prisma.baseClient.user.findFirstOrThrow({ where: { tenantId, role: UserRole.Admin } });
    await prisma.baseClient.tenantScore.create({ data: { tenantId, personId: p1, scoredByUserId: admins.id } as never });

    await post(A, '/owner-statements/generate?period=2026-01', {}).expect(200);
    const followUps = await prisma.baseClient.contractFollowUp.findMany({ where: { contractId }, select: { id: true } });
    const receipts = await prisma.baseClient.receipt.findMany({ where: { tenantId }, select: { id: true } });
    const accounts = await prisma.baseClient.financialAccount.findMany({ where: { tenantId }, select: { id: true } });
    const statements = await prisma.baseClient.ownerStatement.findMany({ where: { tenantId }, select: { id: true } });

    Object.assign(ids, {
      persons: [...people.map((p) => p.id), duplicate.body.id],
      owners: [p2],
      providers: [p2],
      contracts: [contractId],
      properties: [propertyId],
      liquidaciones: [liqId],
      payments: paymentId ? [paymentId] : [],
      leads: [lead.body.id],
      tickets: [ticket.body.id],
      quotes: [quote.id],
      powers: [power.id],
      renditions: [rendicion.id],
      invoices: [comprobante.id],
      issuers: [issuer.id],
      'sales-operations': [sale.id],
      keys: [keySet.id],
      'collection-cases': [collection.id],
      'follow-ups': followUps.map((f) => f.id),
      'financial-accounts': accounts.map((a) => a.id),
      'owner-statements': statements.map((s) => s.id),
      receipts: receipts.map((r) => r.id),
    });

    // ── Portal de la inquilina (persona 1).
    const invite = await post(A, `/persons/${p1}/portal-invite`, {}).expect(201);
    const set = await request(app.getHttpServer())
      .post('/api/portal/auth/set-password')
      .send({ token: invite.body.token, password: 'PortalPass123!' })
      .expect(200);
    portalToken = set.body.tokens.accessToken;
  }, 120000);

  afterAll(async () => {
    if (process.env.BARRIDO_INFORME) writeFileSync(process.env.BARRIDO_INFORME, JSON.stringify(report, null, 2));
    await cleanDatabase(prisma);
    await app.close();
  });

  const staffRoutes = () => routes.filter((r) => !r.portal);

  it('CP-3240 — con la política por defecto el Admin ve los centinelas: el barrido no es vacío', async () => {
    const statuses: Record<string, number> = {};
    const { hits, ok } = await sweep(staffRoutes(), tokens[UserRole.Admin], statuses);
    report.admin = hits;
    report.adminStatuses = statuses;
    expect(ok).toBeGreaterThan(100);
    const exposing = new Set(hits.map((h) => h.route));
    expect(exposing).toContain('GET /api/persons/:id');
    expect(exposing).toContain('GET /api/persons/export/csv');
    expect(hits.flatMap((h) => h.found)).toEqual(expect.arrayContaining(['dni:1', 'cuit:2', 'cbu:2', 'alias:3', 'banco:1']));
  }, 600000);

  /** Política de la prueba: documentos y datos bancarios, solo Admin y Gerente. */
  const restrict = () =>
    request(app.getHttpServer())
      .put('/api/tenants/me/read-policy')
      .set(auth(tokens[UserRole.Admin]))
      .send({
        ...DEFAULT_READ_POLICY,
        'persons.document': [UserRole.Admin, UserRole.Gerente],
        'persons.bankAccounts': [UserRole.Admin, UserRole.Gerente],
      })
      .expect(200);

  it('CP-3241 — ningún rol sin lectura recibe un DNI, CUIT, CBU, alias o banco en una ruta GET que el registro le permite', async () => {
    await restrict();

    const restricted = [UserRole.Ventas, UserRole.Lectura, UserRole.Liquidaciones, UserRole.Soporte, UserRole.Marketing];
    const all: Record<string, Hit[]> = {};
    for (const role of restricted) {
      const { hits } = await sweep(staffRoutes().filter((r) => roleReaches(r, role)), tokens[role]);
      all[role] = hits;
    }
    report.restricted = all;
    const found = Object.fromEntries(Object.entries(all).map(([role, hits]) => [role, leaks(hits).map((h) => `${h.route} [${h.url}] → ${h.found.join(', ')}`)]));
    expect(found).toEqual(Object.fromEntries(restricted.map((r) => [r, []])));

    // Los que sí pueden leer siguen viendo todo.
    const gerente = await get(tokens[UserRole.Gerente], `/persons/${ids.persons[0]}`).expect(200);
    expect(gerente.body.dni).toBe(SENTINELS[0].dni);
  }, 1200000);

  it('CP-3247 — con la política que le oculta todo al Gerente, tampoco las rutas de gestión le entregan un centinela', async () => {
    await request(app.getHttpServer())
      .put('/api/tenants/me/read-policy')
      .set(auth(tokens[UserRole.Admin]))
      .send({ ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin], 'persons.bankAccounts': [UserRole.Admin] })
      .expect(200);
    try {
      const { hits } = await sweep(staffRoutes().filter((r) => roleReaches(r, UserRole.Gerente)), tokens[UserRole.Gerente]);
      report.gerente = hits;
      expect(leaks(hits).map((h) => `${h.route} [${h.url}] → ${h.found.join(', ')}`)).toEqual([]);
      const admin = await get(tokens[UserRole.Admin], `/persons/${ids.persons[1]}`).expect(200);
      expect(admin.body.cuit).toBe(SENTINELS[1].cuit);
    } finally {
      await restrict();
    }
  }, 900000);

  it('CP-3242 — el portal de la inquilina no muestra datos sensibles de otras personas', async () => {
    const { hits, ok } = await sweep(routes.filter((r) => r.portal), portalToken);
    report.portal = hits;
    expect(ok).toBeGreaterThan(2);
    const others = hits
      .map((h) => ({ ...h, found: h.found.filter((f) => !f.endsWith(':1')) }))
      .filter((h) => h.found.length > 0)
      .map((h) => `${h.route} → ${h.found.join(', ')}`);
    expect(others).toEqual([]);
  }, 300000);

  it('CP-3243 — el micrositio público no muestra ningún dato sensible', async () => {
    const publicRoutes = routes.filter((r) => r.isPublic && !r.portal && r.path.startsWith('/api/public'));
    expect(publicRoutes.length).toBeGreaterThan(0);
    const { hits } = await sweep(publicRoutes, undefined);
    report.public = hits;
    expect(hits.map((h) => `${h.route} → ${h.found.join(', ')}`)).toEqual([]);
  }, 300000);

  it('CP-3244 — cada excepción legítima es una ruta GET que la declara con @UnmaskedReads y el mismo motivo, y viceversa', () => {
    const declared = Object.fromEntries(routes.filter((r) => r.unmaskedReason).map((r) => [`${r.method} ${r.path}`, r.unmaskedReason]));
    const listed = Object.fromEntries(Object.entries(BY_DESIGN).map(([route, { reason }]) => [route, reason]));
    expect(listed).toEqual(declared);
    for (const { reason, kinds } of Object.values(BY_DESIGN)) {
      expect(reason.length).toBeGreaterThan(20);
      expect(kinds.length).toBeGreaterThan(0);
    }
  });

  describe('altas y cambios que podrían confirmar de quién es un documento', () => {
    beforeAll(async () => {
      await restrict();
    });

    const containsPerson = (body: unknown, person: { id: string; lastName: string }) => {
      const text = JSON.stringify(body ?? '');
      return text.includes(person.id) || text.includes(person.lastName);
    };

    it('CP-3245 — dar de alta un proveedor con el CUIT de otra persona no le dice a Ventas quién es ni le devuelve sus datos', async () => {
      const target = people[0];
      const res = await post(tokens[UserRole.Ventas], '/providers', {
        firstName: 'Supuesto',
        lastName: 'Proveedor',
        cuit: SENTINELS[0].cuit,
        rubros: ['Electricidad'],
        coverageZones: ['CABA'],
      });
      expect([res.status, containsPerson(res.body, target), findSentinels(JSON.stringify(res.body))]).toEqual([409, false, []]);
    });

    it('CP-3246 — el 409 por un CUIT de otra persona viva no identifica a esa persona para Ventas', async () => {
      const target = people[1];
      const created = await post(tokens[UserRole.Ventas], '/persons', { firstName: 'Otra', lastName: 'Persona', cuit: SENTINELS[1].cuit });
      expect(created.status).toBe(409);
      expect(created.body.error).toBe('PERSON_CUIT_EXISTS');
      expect(containsPerson(created.body, target)).toBe(false);

      const other = await post(tokens[UserRole.Ventas], '/persons', { firstName: 'Otra', lastName: 'Persona' }).expect(201);
      const changed = await request(app.getHttpServer())
        .patch(`/api/persons/${other.body.id}`)
        .set(auth(tokens[UserRole.Ventas]))
        .send({ cuit: SENTINELS[1].cuit });
      expect(changed.status).toBe(409);
      expect(containsPerson(changed.body, target)).toBe(false);
    });

    it('CP-3259 — quien sí lee documentos recibe el 409 con el id, y reutiliza a la persona al darla de alta como proveedor', async () => {
      const taken = await post(tokens[UserRole.Gerente], '/persons', { firstName: 'Otra', lastName: 'Persona', cuit: SENTINELS[1].cuit });
      expect(taken.status).toBe(409);
      expect(taken.body).toMatchObject({ error: 'PERSON_CUIT_EXISTS', personId: people[1].id });

      const reused = await post(tokens[UserRole.Gerente], '/providers', {
        firstName: 'Supuesto',
        lastName: 'Proveedor',
        cuit: SENTINELS[2].cuit,
        rubros: ['Pintura'],
        coverageZones: ['CABA'],
      }).expect(201);
      expect(reused.body).toMatchObject({ id: people[2].id, reused: true, cuit: SENTINELS[2].cuit, dni: SENTINELS[2].dni });

      const again = await post(tokens[UserRole.Ventas], '/providers', {
        firstName: 'Supuesto',
        lastName: 'Proveedor',
        cuit: SENTINELS[2].cuit,
        rubros: ['Pintura'],
        coverageZones: ['CABA'],
      });
      expect(again.status).toBe(409);
      expect(containsPerson(again.body, people[2])).toBe(false);
      const asGerente = await post(tokens[UserRole.Gerente], '/providers', {
        firstName: 'Supuesto',
        lastName: 'Proveedor',
        cuit: SENTINELS[2].cuit,
        rubros: ['Pintura'],
        coverageZones: ['CABA'],
      });
      expect(asGerente.body).toMatchObject({ error: 'PROVIDER_ALREADY_EXISTS', providerId: people[2].id });
    });
  });

  describe('cada arreglo, de los dos lados de la política', () => {
    beforeAll(async () => {
      await restrict();
    });

    const exportText = async (role: UserRole, path: string) => responseText((await fetchRaw(`/api${path}`, tokens[role])).body);

    it('CP-3260 — la exportación de personas: Ventas no recibe las columnas de CUIT y cuenta y el archivo lo dice; el Gerente recibe todo', async () => {
      const csv = await exportText(UserRole.Ventas, '/persons/export/csv');
      expect(csv.split('\r\n')[0]).not.toContain('CUIT');
      expect(csv.split('\r\n')[0]).not.toContain('CBU');
      expect(csv).toContain('Centinela');
      expect(csv).toContain('Columnas omitidas por la política de lectura de tu rol: CUIT/CUIL, Banco, CBU, Alias Bancario');
      expect(findSentinels(csv)).toEqual([]);

      const xlsx = await exportText(UserRole.Ventas, '/persons/export/excel');
      expect(xlsx).toContain('Información');
      expect(xlsx).toContain('Omitida: CBU');
      expect(findSentinels(xlsx)).toEqual([]);

      const full = await exportText(UserRole.Gerente, '/persons/export/csv');
      expect(full.split('\r\n')[0]).toContain('CUIT/CUIL');
      expect(full).not.toContain('Columnas omitidas');
      expect(findSentinels(full)).toEqual(expect.arrayContaining(['cuit:1', 'cbu:2', 'alias:3', 'banco:1']));
    });

    it('CP-3261 — contrato, liquidación e interesado: la cuenta del locador (también su alias) y los documentos de las partes se ocultan a Ventas y no al Gerente', async () => {
      const [contractId] = ids.contracts;
      const ventas = await get(tokens[UserRole.Ventas], `/contracts/${contractId}`).expect(200);
      expect(ventas.body.lessors[0].bankAccount).toBeNull();
      expect(ventas.body.lessors[0].bankAccountId).toEqual(expect.any(String));
      const gerente = await get(tokens[UserRole.Gerente], `/contracts/${contractId}`).expect(200);
      expect(gerente.body.lessors[0].bankAccount).toMatchObject({ cbu: SENTINELS[1].cbu, alias: SENTINELS[1].alias });

      const liq = (await get(tokens[UserRole.Ventas], `/liquidaciones/${ids.liquidaciones[0]}`).expect(200)).body;
      expect(findSentinels(JSON.stringify(liq))).toEqual([]);
      expect(JSON.stringify(liq)).toContain('Centinela');
      const liqG = (await get(tokens[UserRole.Gerente], `/liquidaciones/${ids.liquidaciones[0]}`).expect(200)).body;
      expect(findSentinels(JSON.stringify(liqG))).toEqual(expect.arrayContaining(['dni:1', 'cuit:2']));

      const lead = (await get(tokens[UserRole.Ventas], `/leads/${ids.leads[0]}`).expect(200)).body;
      expect(lead.person).toMatchObject({ firstName: 'Centinela', dni: null, cuit: null });
      const leadG = (await get(tokens[UserRole.Gerente], `/leads/${ids.leads[0]}`).expect(200)).body;
      expect(leadG.person).toMatchObject({ dni: SENTINELS[0].dni, cuit: SENTINELS[0].cuit });
    });

    it('CP-3262 — las variables de la vista previa del documento no traen documentos para Ventas y sí para el Gerente', async () => {
      const [contractId] = ids.contracts;
      const ventas = (await get(tokens[UserRole.Ventas], `/contracts/${contractId}/template-variables`).expect(200)).body;
      expect(findSentinels(JSON.stringify(ventas))).toEqual([]);
      expect(JSON.stringify(ventas)).toContain('Centinela');
      const gerente = (await get(tokens[UserRole.Gerente], `/contracts/${contractId}/template-variables`).expect(200)).body;
      expect(findSentinels(JSON.stringify(gerente))).toEqual(expect.arrayContaining(['cuit:1', 'cuit:2', 'cuit:3']));
    });

    it('CP-3263 — el estado de cuenta del locador (pantalla y PDF) no trae su CUIT para Liquidaciones sin lectura de documentos y sí para el Admin', async () => {
      const statementId = ids['owner-statements'][0];
      expect(statementId).toEqual(expect.any(String));
      const liq = await exportText(UserRole.Liquidaciones, `/owner-statements/${statementId}/pdf`);
      expect(liq).toContain('Centinela');
      expect(findSentinels(liq)).toEqual([]);
      const json = (await get(tokens[UserRole.Liquidaciones], `/owner-statements/${statementId}`).expect(200)).body;
      expect(json.person).toMatchObject({ cuit: null, dni: null });
      const admin = await exportText(UserRole.Admin, `/owner-statements/${statementId}/pdf`);
      expect(admin).toContain(`CUIT ${SENTINELS[1].cuit}`);
    });

    it('CP-3264 — las rutas fiscales siguen mostrando el CUIT del receptor y del emisor a quien la política deja leer facturas', async () => {
      const list = (await get(tokens[UserRole.Ventas], '/invoices').expect(200)).body;
      expect(findSentinels(JSON.stringify(list))).toEqual(['cuit:1']);
      const issuers = (await get(tokens[UserRole.Ventas], '/invoices/issuers').expect(200)).body;
      expect(findSentinels(JSON.stringify(issuers))).toEqual(['cuit:2']);
    });
  });
});
