import { CallHandler, Controller, ExecutionContext, Get, INestApplication } from '@nestjs/common';
import { tap } from 'rxjs';
import { Test, TestingModule } from '@nestjs/testing';
import { ClsService } from 'nestjs-cls';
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
import { assumeEmailProof, cleanDatabase, createUserDirect, loginUser, registerUser, portalSessionTokens } from '../helpers/test-utils';
import { concretePaths, discoverRoutes, pdfDefinitionText, responseText, roleReaches, SweptRoute } from '../helpers/route-sweep';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PdfRendererService } from '../../src/common/pdf/pdf-renderer.service';
import { S3Service } from '../../src/common/media/s3.service';
import { FileService } from '../../src/common/files/file.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { plainPdf } from '../../src/common/files/pdf-samples.testing';
import { FakeObjectStorage } from '../helpers/fake-object-storage';
import { NotPersonData } from '../../src/common/read-policy/read-resource.decorator';
import { REPORT_KEYS } from '../../src/modules/reports/report-registry';
import { byCode } from '../../src/common/compare';

/**
 * Regresión de datos sensibles: con una inmobiliaria cuya política de lectura le oculta los documentos (DNI, CUIT) y
 * los datos bancarios (CBU, alias, banco) a los roles que no son Admin ni Gerente, se recorren TODAS las rutas GET que
 * el registro de roles le permite a cada uno de esos roles (también las exportaciones y los PDF) y falla si un valor
 * centinela de una persona aparece en cualquier respuesta, salvo en las excepciones legítimas por diseño de
 * {@link BY_DESIGN}, cada una con su motivo. Una ruta nueva entra sola: sale del registro `route-roles.golden.json`.
 */

const PASSWORD = 'Password123!';

type Kind = 'cuit' | 'dni' | 'cbu' | 'alias' | 'banco' | 'archivo';

/** Personas con datos inconfundibles y ficticios (prefijo 99, banco 999). Las tres primeras son las del barrido; la 4 y
 * la 5 las cargan los roles restringidos en las pruebas de escritura. */
const SENTINELS = [
  { n: 1, dni: '99001111', cuit: '27-99001111-2', cbu: '9998880000000000000001', alias: 'CENTINELA.UNO.ALIAS', bank: 'Banco Centinela Uno' },
  { n: 2, dni: '99002222', cuit: '20-99002222-5', cbu: '9998880000000000000002', alias: 'CENTINELA.DOS.ALIAS', bank: 'Banco Centinela Dos' },
  { n: 3, dni: '99003333', cuit: '20-99003333-2', cbu: '9998880000000000000003', alias: 'CENTINELA.TRES.ALIAS', bank: 'Banco Centinela Tres' },
  { n: 4, dni: '99004444', cuit: '27-99004444-4', cbu: '9998880000000000000004', alias: 'CENTINELA.CUATRO.ALIAS', bank: 'Banco Centinela Cuatro' },
  { n: 5, dni: '99005555', cuit: '20-99005555-7', cbu: '9998880000000000000005', alias: 'CENTINELA.CINCO.ALIAS', bank: 'Banco Centinela Cinco' },
] as const;
const FIXTURE = SENTINELS.slice(0, 3);

/**
 * Nombre original de un documento de la persona 1 guardado en el almacén de archivos (ADR-0024). Lo leen solo los
 * roles con `persons.files`: el almacén no lo entrega a los demás y el enmascarado por defecto lo tapa.
 */
const FILE_NAME_SENTINEL = 'DOCUMENTO.CENTINELA.UNO';

const dotted = (dni: string) => `${dni.slice(0, 2)}.${dni.slice(2, 5)}.${dni.slice(5)}`;

/** Formas en que cada dato puede salir escrito. El CUIT se busca antes que el DNI (lo contiene). */
const FORMS: Array<{ kind: Kind; person: number; forms: string[] }> = [
  ...SENTINELS.map((s) => ({ kind: 'cuit' as Kind, person: s.n, forms: [s.cuit, s.cuit.replace(/-/g, '')] })),
  ...SENTINELS.map((s) => ({ kind: 'cbu' as Kind, person: s.n, forms: [s.cbu] })),
  ...SENTINELS.map((s) => ({ kind: 'dni' as Kind, person: s.n, forms: [s.dni, dotted(s.dni)] })),
  ...SENTINELS.map((s) => ({ kind: 'alias' as Kind, person: s.n, forms: [s.alias] })),
  ...SENTINELS.map((s) => ({ kind: 'banco' as Kind, person: s.n, forms: [s.bank] })),
  { kind: 'archivo', person: 1, forms: [FILE_NAME_SENTINEL] },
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
  return [...found].sort(byCode);
}

/**
 * Rutas que entregan un dato sensible a un rol sin lectura por diseño. Clave: `MÉTODO /api/ruta/:param`. Cada una
 * dice qué datos puede entregar y por qué; el responsable de producto las valida (docs/api.md, «Quién ve qué dato
 * sensible y por qué»).
 */
const FISCAL = 'CUIT del emisor y del receptor: datos fiscales del comprobante y del Libro IVA; los gobierna el recurso invoices';
const AGENCY = 'El CUIT de estas respuestas es el de la inmobiliaria, no el de una persona';
/**
 * Lo que puede entregar una ruta `@NotPersonData`: el CUIT de la inmobiliaria nunca es un centinela, así que cualquier
 * centinela en una ruta así es el dato de una persona en una ruta mal marcada.
 */
const AGENCY_KINDS: Kind[] = [];
/** El receptor de un comprobante es un CUIT o, para un consumidor final, un DNI. */
const FISCAL_KINDS: Kind[] = ['cuit', 'dni'];
const BY_DESIGN: Record<string, { kinds: Kind[]; reason: string }> = {
  'DELETE /api/invoices/issuers/:id': { kinds: FISCAL_KINDS, reason: FISCAL },
  'DELETE /api/invoices/pdv/:id': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/dashboard/fiscal': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/:id': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/:id/pdf': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/emission-attempts': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/issuers': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/issuers/:id/pdv': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/libro-iva': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/libro-iva/:id/download': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/invoices/pending': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/owner-statements/:id/invoices': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/payments/:id/invoices': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/persons/:id/invoicing-settings': { kinds: FISCAL_KINDS, reason: FISCAL },
  'GET /api/tenants/me': { kinds: AGENCY_KINDS, reason: AGENCY },
  'GET /api/tenants/me/operational-defaults': { kinds: AGENCY_KINDS, reason: AGENCY },
  'GET /api/tenants/me/read-access': { kinds: AGENCY_KINDS, reason: AGENCY },
  'GET /api/tenants/me/read-policy': { kinds: AGENCY_KINDS, reason: AGENCY },
  'PATCH /api/invoices/issuers/:id': { kinds: FISCAL_KINDS, reason: FISCAL },
  'PATCH /api/tenants/:id': { kinds: AGENCY_KINDS, reason: AGENCY },
  'POST /api/invoices/:id/void': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emission-attempts/:id/close': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emission-attempts/:id/release': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emission-attempts/:id/retry': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emission-attempts/:id/save-without-reference': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emit': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/emit-nc': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/issuers': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/issuers/:id/pdv': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/issuers/:id/sync-pdv': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/issuers/:id/verify-delegation': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/libro-iva/:id/present': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/libro-iva/generate': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/numbering/sync': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/pending/run': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/invoices/preview': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/owner-statements/:id/invoices': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/payments/:id/invoices': { kinds: FISCAL_KINDS, reason: FISCAL },
  'POST /api/persons/:id/invoicing-issuer': { kinds: FISCAL_KINDS, reason: FISCAL },
  'PUT /api/persons/:id/invoicing-settings': { kinds: FISCAL_KINDS, reason: FISCAL },
  'PUT /api/tenants/me/operational-defaults': { kinds: AGENCY_KINDS, reason: AGENCY },
  'PUT /api/tenants/me/read-policy': { kinds: AGENCY_KINDS, reason: AGENCY },
};

/**
 * Rutas GET del personal que el barrido NO alcanza: con el token de Admin ninguna combinación de parámetros respondió
 * 2xx, así que no se sabe qué entregarían. Cada una con su motivo; una ruta nueva que el barrido no sabe recorrer hace
 * fallar CP-3240 en lugar de pasar como limpia.
 */
const UNREACHED: Record<string, string> = {
  'GET /api/invoices/padron/:cuit': 'consulta del padrón de ARCA: sin certificado de la inmobiliaria ni conexión a ARCA no responde; devuelve el registro público de ARCA, no datos de la base',
  'GET /api/invoices/param-cache/:type': 'parámetros de ARCA (tipos de comprobante, alícuotas): sin certificado no responde y no lleva datos de personas',
  'GET /api/liquidaciones/generate/:jobId': 'estado de una generación de liquidaciones: sin un id de trabajo real responde 404 y solo devuelve avance y totales, nunca datos de personas',
  'GET /api/webhooks/whatsapp': 'verificación del webhook de Meta: responde 403 sin el token de verificación y nunca devuelve datos',
};

/** Valores de consulta que se agregan si la ruta rechaza el pedido sin ellos (400/422). */
const FALLBACK_QUERY = 'from=2026-01-01&to=2026-12-31&period=2026-01&month=1&year=2026&dateFrom=2026-01-01&dateTo=2026-12-31';

/** Un valor que el enmascarado no recorre (instancia de clase, Map, Set, objeto con toJSON) con un dato centinela. */
interface OpaqueHit {
  route: string;
  type: string;
  found: string[];
}

const RECORRIDOS_SIN_DATOS = new Set(['Date', 'Decimal', 'Buffer', 'StreamableFile', 'Uint8Array']);

function opaqueText(value: object): string {
  try {
    if (value instanceof Map) return JSON.stringify([...value.entries()]);
    if (value instanceof Set) return JSON.stringify([...value.values()]);
    return JSON.stringify(value) + JSON.stringify(Object.assign({}, value));
  } catch {
    return '';
  }
}

/** Recorre lo que devuelve el controlador (antes de serializar) y anota los valores opacos con datos centinela. */
function findOpaque(value: unknown, route: string, out: OpaqueHit[], seen = new Set<object>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) findOpaque(item, route, out, seen);
    return;
  }
  const proto = Object.getPrototypeOf(value);
  const plain = proto === Object.prototype || proto === null;
  const custom = typeof (value as { toJSON?: unknown }).toJSON === 'function';
  if (plain && !custom) {
    for (const v of Object.values(value)) findOpaque(v, route, out, seen);
    return;
  }
  const type = plain ? 'objeto con toJSON' : (proto?.constructor?.name ?? 'sin prototipo');
  if (RECORRIDOS_SIN_DATOS.has(type)) return;
  const found = findSentinels(opaqueText(value));
  if (found.length) out.push({ route, type, found });
}

interface Hit {
  route: string;
  url: string;
  status: number;
  found: string[];
}

/** Lo que devuelve la ruta de mentira de CP-3280: el CUIT y el nombre de una persona. */
const lookalike = { current: null as unknown };

/** Una ruta mal marcada como de la inmobiliaria: entrega el CUIT de una persona sin el enmascarado. */
@NotPersonData(AGENCY)
@Controller('prueba-datos-de-la-inmobiliaria')
class AgencyDataLookalikeController {
  @Get()
  get() {
    return lookalike.current;
  }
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
  const allRoutes = discoverRoutes();
  const routes = allRoutes.filter((r) => r.method === 'GET');

  /** Los PDF de prueba llevan el texto de su definición: así el barrido ve lo que imprimiría el PDF real. */
  const pdfRenderer = {
    render: async (definition: Record<string, unknown>) =>
      Buffer.from(`%PDF-1.4\n${pdfDefinitionText(definition).join('\n')}`, 'utf8'),
  };

  /** Almacenamiento en memoria: el Libro IVA y los archivos se guardan y se vuelven a leer sin un bucket. */
  const stored = new Map<string, Buffer>();
  const memoryS3 = {
    onModuleInit: async () => undefined,
    ensureBucket: async () => undefined,
    upload: async (key: string, body: Buffer) => void stored.set(key, Buffer.from(body)),
    getObject: async (key: string) => stored.get(key) ?? Buffer.alloc(0),
    delete: async (key: string) => void stored.delete(key),
    getPresignedUrl: async (key: string) => `https://storage.test/${key}`,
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
    reached: Set<string> = new Set(),
  ): Promise<{ hits: Hit[]; ok: number }> {
    const byParam: Record<string, string[]> = {
      slug: [slug],
      type: [...REPORT_KEYS],
      check: DATA_QUALITY_CHECKS.map((c) => c.id),
      seq: ['1', '2'],
      actionId: ids.actions,
      valuationId: ids.valuations,
      cuit: ['20-12345678-6'],
      personId: ids.persons,
      contractId: ids.contracts,
      propertyId: ids.properties,
      leadId: ids.leads,
      ticketId: ids.tickets,
    };
    const fallback = [...new Set(Object.values(ids).flat())];
    // Consultas que algunas rutas exigen: el contrato, la persona (el locador), la propiedad y el tipo de honorario.
    const query = [
      FALLBACK_QUERY,
      `contractId=${ids.contracts[0]}`,
      `personId=${ids.persons[1]}`,
      `ownerId=${ids.persons[1]}`,
      `propertyId=${ids.properties[0]}`,
      'kind=AltaAlquiler',
    ].join('&');
    const hits: Hit[] = [];
    let ok = 0;
    for (const route of list) {
      for (const path of concretePaths(route.path, byParam, ids, fallback)) {
        let res = await fetchRaw(path, token);
        if (res.status === 400 || res.status === 422) res = await fetchRaw(`${path}?${query}`, token);
        if (res.status >= 200 && res.status < 300) {
          ok++;
          reached.add(`${route.method} ${route.path}`);
        }
        statuses[path] = res.status;
        const found = findSentinels(responseText(res.body));
        if (found.length) hits.push({ route: `${route.method} ${route.path}`, url: path, status: res.status, found });
      }
    }
    return { hits, ok };
  }

  /** Lo que queda de los hallazgos después de las excepciones legítimas por diseño. */
  function leaks(hits: Hit[], exceptions: Record<string, { kinds: Kind[] }> = BY_DESIGN): Hit[] {
    return hits
      .map((h) => {
        const allowed = exceptions[h.route]?.kinds ?? [];
        return { ...h, found: h.found.filter((f) => !allowed.includes(f.split(':')[0] as Kind)) };
      })
      .filter((h) => h.found.length > 0);
  }

  const report: Record<string, unknown> = {};
  const opaque: OpaqueHit[] = [];
  /** Interceptor de la prueba: mira la respuesta de cada ruta antes de que se serialice. */
  const probe = {
    intercept: (context: ExecutionContext, next: CallHandler) => {
      const req = context.switchToHttp().getRequest() as { method: string; route?: { path?: string } };
      const route = `${req.method} ${req.route?.path ?? '?'}`;
      return next.handle().pipe(
        tap((body: unknown) => findOpaque(body, route, opaque)),
      );
    },
  };

  beforeAll(async () => {
    // Esta prueba arma su propia aplicación: las cuentas que abre con un enlace copiado tienen que quedar activas.
    assumeEmailProof();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [(await import('../../src/app.module')).AppModule],
      controllers: [AgencyDataLookalikeController],
    })
      .overrideProvider(PdfRendererService)
      .useValue(pdfRenderer)
      .overrideProvider(S3Service)
      .useValue(memoryS3)
      .overrideProvider(OBJECT_STORAGE)
      .useValue(new FakeObjectStorage())
      .compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalInterceptors(probe);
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
    for (const s of FIXTURE) {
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
    // Una cuarta ficha con el DNI y el CBU de la 1: calidad de datos los informa como repetidos. El alta de hoy rechaza
    // el DNI de otra persona (CP-3644), así que el DNI se escribe directo, como en los datos cargados antes del control.
    const duplicate = await post(A, '/persons', {
      firstName: 'Centinela',
      lastName: 'Repetida Sensible',
      bankName: SENTINELS[0].bank,
      cbu: SENTINELS[0].cbu,
    }).expect(201);
    await prisma.baseClient.person.update({ where: { id: duplicate.body.id }, data: { dni: SENTINELS[0].dni } });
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

    // ── Un aviso publicado en el micrositio, de una propiedad cuyos titulares son las personas 2 y 3 (como CP-3098).
    const published = await post(A, '/properties', { title: 'Casa publicada', type: PropertyType.Casa, street: 'Calle Ficticia', number: '200', city: 'Cordoba' }).expect(201);
    await prisma.baseClient.propertyOwnership.create({ data: { tenantId, propertyId: published.body.id, personId: p2, sharePct: '50' } });
    await prisma.baseClient.propertyOwnership.create({ data: { tenantId, propertyId: published.body.id, personId: p3, sharePct: '50' } });
    const forSale = await post(A, `/properties/${published.body.id}/operations`, { operationType: 'Venta', price: 90000, currency: 'USD' }).expect(201);
    await request(app.getHttpServer())
      .patch(`/api/properties/${published.body.id}/operations/${forSale.body.id}/state`)
      .set(auth(A))
      .send({ toState: 'Disponible' })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/properties/${published.body.id}/listings`)
      .set(auth(A))
      .send({ listings: [{ operationType: 'Venta', portal: 'micrositio', status: 'Publicado' }] })
      .expect(200);
    const onSite = (await request(app.getHttpServer()).get(`/api/public/${slug}/properties`).expect(200)).body;
    expect(JSON.stringify(onSite)).toContain(published.body.id);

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

    // ── Lo que hace falta para que el barrido alcance las rutas de detalle (ver UNREACHED).
    const letter = await prisma.baseClient.collectionAction.create({
      data: {
        tenantId,
        caseId: collection.id,
        kind: 'CartaDocumento',
        data: {
          recipientName: 'Centinela Inquilina Sensible',
          recipientAddress: 'Calle Ficticia 100',
          propertyAddress: 'Calle Ficticia 100',
          periods: '01/2026',
          amount: '$ 150.000,00',
          issuedOn: '20/01/2026',
          termDays: 5,
          extraText: '',
        },
      } as never,
    });
    const emailTemplate = await post(A, '/email-templates', { name: 'Plantilla del barrido', subject: 'Hola {{nombre}}', body: '<p>Hola {{nombre}}</p>' }).expect(201);
    await post(A, '/contract-templates/seed-defaults', {}).expect((r) => expect(r.status).toBeLessThan(300));
    const contractTemplates = (await get(A, '/contract-templates').expect(200)).body;
    const service = await post(A, '/services', {
      propertyId,
      serviceType: 'Electricidad',
      providerName: 'EPEC',
      accountNumber: '123456789',
      amount: 15000,
      currency: 'ARS',
      dueDay: 15,
    }).expect(201);
    await post(A, '/service-bills/bulk', [{ serviceId: service.body.id, period: '2026-01', amount: '1500.00' }]).expect(200);
    const bills = (await get(A, `/service-bills?serviceId=${service.body.id}`).expect(200)).body.items as Array<{ id: string }>;
    const charges = (
      await post(A, '/charges', {
        contractId,
        chargedTo: 'Inquilino',
        kind: 'Reparacion',
        description: 'Canilla de la cocina',
        amount: '8000.50',
        incurredAt: '2026-01-20',
      }).expect(201)
    ).body.items as Array<{ id: string }>;
    const fees = (
      await post(A, '/fees', {
        kind: 'AltaAlquiler',
        contractId,
        basis: 'TotalContrato',
        baseAmount: '1800000',
        pct: '5',
        currency: 'ARS',
        payers: [{ role: 'Inquilino', personId: p1 }],
        installments: 1,
        firstDueDate: '2026-02-01',
      }).expect(201)
    ).body.items as Array<{ id: string }>;
    const valuation = await post(A, `/properties/${propertyId}/valuations`, {
      valuationDate: '2026-01-15',
      value: 180000,
      currency: 'USD',
      method: 'Comparativo',
      appraiser: 'Tasador ficticio',
    }).expect(201);
    const batch = await post(A, '/import/batches', {
      dryRun: true,
      persons: [{ externalRef: 'BARRIDO-1', firstName: 'Lote', lastName: 'Ficticio' }],
    }).expect((r) => expect(r.status).toBeLessThan(300));
    const libros = await post(A, '/invoices/libro-iva/generate', { period: '2026-01', environment: 'simulado' }).expect((r) =>
      expect(r.status).toBeLessThan(300),
    );
    await post(A, `/contracts/${contractId}/renew`, { start: '2028-01-02', end: '2029-01-01', rent: '160000' }).expect(201);
    const followUps = [
      await prisma.baseClient.contractFollowUp.create({ data: { tenantId, contractId, kind: 'Renovacion', dueDate: new Date('2027-10-01') } as never }),
    ];
    const pipelineIds = pipelines.map((pl) => pl.id);
    const conversation = await prisma.baseClient.conversation.create({
      data: { tenantId, channel: 'Email', address: 'centinela1@barrido.test', counterpartName: 'Centinela Inquilina', personId: p1, lastMessageAt: new Date('2026-01-21') } as never,
    });
    const moveOut = await prisma.baseClient.moveOutSettlement.create({
      data: { tenantId, contractId, date: new Date('2026-01-25'), currency: 'ARS', items: [], totalOwed: '0', depositAvailable: '0', netAmount: '0' } as never,
    });
    stored.set('bills/barrido.pdf', Buffer.from('%PDF-1.4 boleta'));
    const billDocument = await prisma.baseClient.billDocument.create({
      data: { tenantId, channel: 'Archivo', sha256: 'barrido-sensible', storageKey: 'bills/barrido.pdf' } as never,
    });
    // Un documento de la persona 1 en el almacén de archivos, con un nombre centinela: el barrido abre el archivo y
    // sus metadatos con cada rol (GET /files/:id y /files/:id/meta).
    const adminUser = await prisma.baseClient.user.findFirstOrThrow({ where: { tenantId, role: UserRole.Admin } });
    const storedDocument = await app.get(ClsService).run(async () => {
      app.get(TenantContextService).setTenantId(tenantId);
      app.get(TenantContextService).setUserId(adminUser.id);
      return app.get(FileService).store({
        purpose: 'PersonDocument',
        ownerId: p1,
        content: plainPdf(),
        originalName: `${FILE_NAME_SENTINEL}.pdf`,
      });
    });
    // La apertura exige la fila de negocio del documento, como la que crea POST /persons/:id/documents.
    await prisma.baseClient.personDocument.create({
      data: { tenantId, personId: p1, fileId: storedDocument.id, fileName: '', mimeType: 'application/pdf' },
    });
    const receipts = await prisma.baseClient.receipt.findMany({ where: { tenantId }, select: { id: true } });
    const accounts = await prisma.baseClient.financialAccount.findMany({ where: { tenantId }, select: { id: true } });
    const statements = await prisma.baseClient.ownerStatement.findMany({ where: { tenantId }, select: { id: true } });

    Object.assign(ids, {
      persons: [...people.map((p) => p.id), duplicate.body.id],
      owners: [p2],
      providers: [p2],
      contracts: [contractId],
      properties: [propertyId, published.body.id],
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
      pipelines: pipelineIds,
      'email-templates': [emailTemplate.body.id],
      'contract-templates': ((contractTemplates.items ?? contractTemplates) as Array<{ id: string }>).map((t) => t.id).slice(0, 2),
      services: [service.body.id],
      'service-bills': bills.map((b) => b.id),
      charges: charges.map((c) => c.id),
      fees: fees.map((f) => f.id),
      valuations: [valuation.body.id],
      batches: [batch.body.id],
      'libro-iva': ((libros.body.items ?? libros.body) as Array<{ id: string }>).map((l) => l.id),
      actions: [letter.id],
      conversations: [conversation.id],
      documents: [billDocument.id],
      'move-outs': [moveOut.id],
      files: [storedDocument.id],
    });

    // ── Portal de la inquilina (persona 1).
    const invite = await post(A, `/persons/${p1}/portal-invite`, {}).expect(201);
    const set = await request(app.getHttpServer())
      .post('/api/portal/auth/set-password')
      .send({ token: invite.body.token, password: 'PortalPass123!' })
      .expect(200);
    portalToken = portalSessionTokens(set).accessToken;
  }, 120000);

  afterAll(async () => {
    if (process.env.BARRIDO_INFORME) writeFileSync(process.env.BARRIDO_INFORME, JSON.stringify(report, null, 2));
    await cleanDatabase(prisma);
    await app.close();
  });

  const staffRoutes = () => routes.filter((r) => !r.portal);

  it('CP-3240 — con la política por defecto el Admin ve los centinelas: el barrido no es vacío', async () => {
    const statuses: Record<string, number> = {};
    const reached = new Set<string>();
    const { hits, ok } = await sweep(staffRoutes(), tokens[UserRole.Admin], statuses, reached);
    report.admin = hits;
    report.adminStatuses = statuses;
    expect(ok).toBeGreaterThan(100);
    // Lo que el barrido no alcanzó tiene que estar en la lista congelada, con su motivo, y nada más.
    const unreached = staffRoutes()
      .map((r) => `${r.method} ${r.path}`)
      .filter((key) => !reached.has(key));
    report.unreached = unreached;
    expect([...new Set(unreached)].sort(byCode)).toEqual(Object.keys(UNREACHED).sort(byCode));
    const exposing = new Set(hits.map((h) => h.route));
    expect(exposing).toContain('GET /api/persons/:id');
    expect(exposing).toContain('GET /api/persons/export/csv');
    expect(hits.flatMap((h) => h.found)).toEqual(expect.arrayContaining(['dni:1', 'cuit:2', 'cbu:2', 'alias:3', 'banco:1', 'archivo:1']));
    // El archivo y sus metadatos se recorren: el Admin abre el documento y ve su nombre original.
    expect(reached).toContain('GET /api/files/:id');
    expect(reached).toContain('GET /api/files/:id/meta');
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

    // El CUIT de la ficha en la facturación del locador no es fiscal: una persona sin emisor no lo entrega (el del emisor,
    // `issuer.cuit`, sí es fiscal y es la excepción de la ruta).
    for (const role of [UserRole.Liquidaciones, UserRole.Lectura]) {
      for (const personId of [ids.persons[0], ids.persons[2]]) {
        const res = await get(tokens[role], `/persons/${personId}/invoicing-settings`).expect(200);
        expect([role, personId, findSentinels(JSON.stringify(res.body)), res.body.person.cuit]).toEqual([role, personId, [], null]);
      }
    }

    // Los que sí pueden leer siguen viendo todo.
    const gerente = await get(tokens[UserRole.Gerente], `/persons/${ids.persons[0]}`).expect(200);
    expect(gerente.body.dni).toBe(SENTINELS[0].dni);
    // Sin persons.files, los metadatos del documento llegan sin el nombre y el archivo no se abre.
    const [fileId] = ids.files;
    expect((await get(tokens[UserRole.Ventas], `/files/${fileId}/meta`).expect(200)).body).toMatchObject({ canOpen: false, originalName: null });
    await get(tokens[UserRole.Ventas], `/files/${fileId}`).expect(403);
    expect((await get(tokens[UserRole.Gerente], `/files/${fileId}/meta`).expect(200)).body.originalName).toBe(`${FILE_NAME_SENTINEL}.pdf`);
  }, 1200000);

  it('CP-3247 — con la política que le oculta todo al Gerente, tampoco las rutas de gestión le entregan un centinela', async () => {
    await request(app.getHttpServer())
      .put('/api/tenants/me/read-policy')
      .set(auth(tokens[UserRole.Admin]))
      .send({
        ...DEFAULT_READ_POLICY,
        'persons.document': [UserRole.Admin],
        'persons.bankAccounts': [UserRole.Admin],
        'persons.files': [UserRole.Admin],
      })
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

  it('CP-3277 — lo fiscal se rige por invoices: sin documentos ni facturas, Soporte, Liquidaciones y el Gerente reciben 403 en comprobantes, emisores, Libro IVA y panel fiscal', async () => {
    const roles = [UserRole.Soporte, UserRole.Liquidaciones, UserRole.Gerente];
    await request(app.getHttpServer())
      .put('/api/tenants/me/read-policy')
      .set(auth(tokens[UserRole.Admin]))
      .send({ ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin], 'persons.bankAccounts': [UserRole.Admin], invoices: [UserRole.Admin] })
      .expect(200);
    try {
      const fiscal = ['/invoices', `/invoices/${ids.invoices[0]}`, '/invoices/issuers', '/invoices/libro-iva', '/dashboard/fiscal', `/persons/${ids.persons[1]}/invoicing-settings`];
      const answers: string[] = [];
      for (const role of roles) {
        for (const path of fiscal) {
          const res = await get(tokens[role], path);
          if (res.status !== 403 || res.body.error === 'FORBIDDEN') {
            if (res.status !== 403) answers.push(`${role} ${path} → ${res.status} ${findSentinels(JSON.stringify(res.body)).join(',')}`);
          } else {
            expect(res.body).toMatchObject({ error: 'READ_FORBIDDEN', resource: 'invoices' });
          }
        }
      }
      expect(answers).toEqual([]);
      const admin = await get(tokens[UserRole.Admin], '/invoices/issuers').expect(200);
      expect(findSentinels(JSON.stringify(admin.body))).toEqual(['cuit:2']);
    } finally {
      await restrict();
    }
  }, 300000);

  it('CP-3280 — una ruta mal marcada con @NotPersonData que devuelve el CUIT de una persona hace fallar el barrido', async () => {
    await restrict();
    const person = await prisma.baseClient.person.findUniqueOrThrow({ where: { id: people[0].id } });
    lookalike.current = { inmobiliaria: 'Barrido', titular: { name: `${person.firstName} ${person.lastName}`, cuit: person.cuit } };
    const route: SweptRoute = {
      key: 'test#AgencyDataLookalikeController.get',
      method: 'GET',
      path: '/api/prueba-datos-de-la-inmobiliaria',
      roles: null,
      isPublic: false,
      portal: false,
      unmaskedReason: AGENCY,
      readResource: null,
      notPersonData: true,
    };
    const { hits } = await sweep([route], tokens[UserRole.Ventas]);
    expect(hits.flatMap((h) => h.found)).toEqual(['cuit:1']);
    // Con la excepción que tendría una ruta de la inmobiliaria, el centinela sigue siendo una fuga.
    const asAgency = { [`GET ${route.path}`]: { kinds: AGENCY_KINDS } };
    expect(leaks(hits, asAgency).map((h) => `${h.route} → ${h.found.join(', ')}`)).toEqual(['GET /api/prueba-datos-de-la-inmobiliaria → cuit:1']);
  });

  it('CP-3278 — ninguna respuesta del barrido trae un dato centinela en un valor que el enmascarado no recorre (clase, Map, Set, toJSON)', () => {
    expect(opaque.length === 0 ? [] : [...new Set(opaque.map((o) => `${o.route} · ${o.type} → ${o.found.join(', ')}`))]).toEqual([]);
  });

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

  it('CP-3244 — cada excepción legítima es una ruta (de cualquier método) que la declara con @UnmaskedReads y el mismo motivo, y viceversa', () => {
    const declared = Object.fromEntries(allRoutes.filter((r) => r.unmaskedReason).map((r) => [`${r.method} ${r.path}`, r.unmaskedReason]));
    const listed = Object.fromEntries(Object.entries(BY_DESIGN).map(([route, { reason }]) => [route, reason]));
    expect(listed).toEqual(declared);
    const agency = new Set(allRoutes.filter((r) => r.notPersonData).map((r) => `${r.method} ${r.path}`));
    for (const [route, { reason, kinds }] of Object.entries(BY_DESIGN)) {
      expect(reason.length).toBeGreaterThan(20);
      // Una ruta que no es de personas no puede dejar pasar ningún dato; una por diseño dice cuáles entrega.
      expect([route, agency.has(route) ? kinds.length === 0 : kinds.length > 0]).toEqual([route, true]);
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

  describe('escrituras que devuelven fichas, con un rol restringido (CP-3272)', () => {
    beforeAll(async () => {
      await restrict();
    });

    const send = (method: 'post' | 'patch' | 'put', token: string, path: string, body: unknown) =>
      request(app.getHttpServer())[method](`/api${path}`).set(auth(token)).send(body as object);
    const s4 = SENTINELS[3];
    const s5 = SENTINELS[4];

    it('CP-3272 — alta y edición de persona, proveedor, interesado, contrato y locadores: la respuesta a Ventas no trae ningún centinela', async () => {
      const V = tokens[UserRole.Ventas];
      const [p1, p2, p3] = people.map((p) => p.id);
      const answers: Record<string, request.Response> = {};
      answers['POST /persons'] = await send('post', V, '/persons', {
        firstName: 'Centinela',
        lastName: 'Escrita Sensible',
        dni: s4.dni,
        cuit: s4.cuit,
        bankName: s4.bank,
        cbu: s4.cbu,
        bankAlias: s4.alias,
      });
      answers['PATCH /persons/:id'] = await send('patch', V, `/persons/${p1}`, { notes: 'Nota de Ventas' });
      answers['POST /providers'] = await send('post', V, '/providers', {
        firstName: 'Centinela',
        lastName: 'Proveedora Escrita',
        dni: s5.dni,
        cuit: s5.cuit,
        bankName: s5.bank,
        cbu: s5.cbu,
        bankAlias: s5.alias,
        rubros: ['Gas'],
        coverageZones: ['CABA'],
      });
      answers['PATCH /providers/:id'] = await send('patch', V, `/providers/${p2}`, { notes: 'Nota de Ventas' });
      const pipelines = (await get(V, '/pipelines').expect(200)).body as Array<{ id: string }>;
      answers['POST /leads'] = await send('post', V, '/leads', { personId: p1, pipelineId: pipelines[0].id, source: LeadSource.Referral });
      answers['PATCH /leads/:id'] = await send('patch', V, `/leads/${ids.leads[0]}`, { notes: 'Nota de Ventas' });
      const property = await send('post', V, '/properties', { title: 'Otra unidad', type: PropertyType.Departamento }).expect(201);
      answers['POST /contracts'] = await send('post', V, '/contracts', {
        propertyId: property.body.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-02-01T00:00:00.000Z',
        endDate: '2028-02-01T00:00:00.000Z',
        rentAmount: '100000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        persons: [
          { personId: p2, role: PersonRole.Propietario },
          { personId: p1, role: PersonRole.Inquilino },
          { personId: p3, role: PersonRole.Garante },
        ],
        guarantees: [],
      });
      const contractId = answers['POST /contracts'].body?.id ?? ids.contracts[0];
      answers['PATCH /contracts/:id'] = await send('patch', V, `/contracts/${contractId}`, { notes: 'Nota de Ventas' });
      const account = await prisma.baseClient.personBankAccount.findFirstOrThrow({ where: { personId: p2 } });
      answers['PUT /contracts/:id/lessors'] = await send('put', V, `/contracts/${contractId}/lessors`, {
        lessors: [{ personId: p2, payoutPct: '100', bankAccountId: account.id, validFrom: '2026-02-01' }],
      });

      const failed = Object.entries(answers)
        .filter(([, r]) => r.status >= 300)
        .map(([k, r]) => `${k} → ${r.status} ${r.body?.error ?? ''} ${JSON.stringify(r.body?.details ?? r.body?.message ?? '')}`);
      expect(failed).toEqual([]);
      const found = Object.fromEntries(Object.entries(answers).map(([k, r]) => [k, findSentinels(JSON.stringify(r.body))]));
      expect(found).toEqual(Object.fromEntries(Object.keys(answers).map((k) => [k, []])));

      // Lo escrito quedó escrito: quien lee documentos y cuentas lo ve.
      const g = await get(tokens[UserRole.Gerente], `/persons/${answers['POST /persons'].body.id}`).expect(200);
      expect(findSentinels(JSON.stringify(g.body))).toEqual(['alias:4', 'banco:4', 'cbu:4', 'cuit:4', 'dni:4']);
      const lessors = await get(tokens[UserRole.Gerente], `/contracts/${contractId}/lessors`).expect(200);
      expect(findSentinels(JSON.stringify(lessors.body))).toEqual(expect.arrayContaining(['cbu:2', 'alias:2']));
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

    it('CP-3279 — el CSV que exporta Ventas sin columnas protegidas se reimporta sin errores: la nota no es una fila', async () => {
      const exported = (await fetchRaw('/api/persons/export/csv', tokens[UserRole.Ventas])).body;
      expect(exported.toString('utf8')).toContain('# Realfy: Columnas omitidas');
      const upload = await request(app.getHttpServer())
        .post('/api/import/upload')
        .set(auth(tokens[UserRole.Admin]))
        .attach('file', exported, { filename: 'personas.csv', contentType: 'text/csv' })
        .expect(201);
      const persons = await prisma.baseClient.person.count({ where: { tenantId, deletedAt: null } });
      expect(upload.body.rowCount).toBe(persons);
      const validated = await post(tokens[UserRole.Admin], '/import/validate', {
        fileId: upload.body.fileId,
        entityType: 'person',
        columnMappings: [
          { sourceColumn: 'Nombre', targetField: 'firstName' },
          { sourceColumn: 'Apellido', targetField: 'lastName' },
        ],
      }).expect((r) => expect(r.status).toBeLessThan(300));
      expect({ total: validated.body.totalRows, errors: validated.body.errorRows }).toEqual({ total: persons, errors: 0 });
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

    it('CP-3264 — las rutas fiscales, de lectura y de escritura, siguen mostrando el CUIT del receptor y del emisor a quien la política deja leer facturas', async () => {
      const list = (await get(tokens[UserRole.Ventas], '/invoices').expect(200)).body;
      expect(findSentinels(JSON.stringify(list))).toEqual(['cuit:1']);
      const issuers = (await get(tokens[UserRole.Ventas], '/invoices/issuers').expect(200)).body;
      expect(findSentinels(JSON.stringify(issuers))).toEqual(['cuit:2']);
      // También en una escritura fiscal: el emisor que edita Liquidaciones vuelve con su CUIT (antes salía en null).
      const edited = await request(app.getHttpServer())
        .patch(`/api/invoices/issuers/${ids.issuers[0]}`)
        .set(auth(tokens[UserRole.Liquidaciones]))
        .send({ businessName: 'Centinela Locador Sensible' });
      expect([edited.status, findSentinels(JSON.stringify(edited.body))]).toEqual([200, ['cuit:2']]);
    });
    const accessRows = (resource: string) =>
      prisma.baseClient.sensitiveAccessLog.findMany({ where: { tenantId, resource }, orderBy: { createdAt: 'asc' } });
    const download = (path: string, token: string) =>
      request(app.getHttpServer())
        .get(`/api${path}`)
        .set(auth(token))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });

    it('CP-4415 — cada exportación de personas deja una fila Export con quién, su rol y la cantidad de filas; la de propiedades no', async () => {
      const before = (await accessRows('persons.export')).length;
      await download('/persons/export/csv', tokens[UserRole.Ventas]).expect(200);
      await download('/persons/export/excel', tokens[UserRole.Gerente]).expect(200);
      await download('/properties/export/csv', tokens[UserRole.Ventas]).expect(200);
      const rows = (await accessRows('persons.export')).slice(before);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ action: 'Export', outcome: 'Granted', actorType: 'Staff', actorRole: 'Ventas', subjectId: expect.stringMatching(/^rows:\d+$/) });
      expect(rows[1]).toMatchObject({ actorRole: 'Gerente', outcome: 'Granted' });
      expect(JSON.stringify(rows)).not.toMatch(/Centinela|9900|CENTINELA/);
    });

    it('CP-4416 — las exportaciones y los PDF generados salen con Cache-Control: no-store', async () => {
      const csv = await download('/persons/export/csv', tokens[UserRole.Gerente]).expect(200);
      const xlsx = await download('/persons/export/excel', tokens[UserRole.Gerente]).expect(200);
      const pdf = await download(`/owner-statements/${ids['owner-statements'][0]}/pdf`, tokens[UserRole.Admin]).expect(200);
      expect([csv, xlsx, pdf].map((r) => r.headers['cache-control'])).toEqual(['no-store', 'no-store', 'no-store']);
    });

    it('CP-4417 — un usuario con dos roles exporta la unión: Ventas + Liquidaciones recibe la cuenta (Liquidaciones la lee) pero no el CUIT', async () => {
      const email = 'multi@barrido.test';
      await createUserDirect(prisma, tenantId, { email, password: PASSWORD, roles: [UserRole.Ventas, UserRole.Liquidaciones] });
      const token = (await loginUser(app, email, PASSWORD)).accessToken;
      await request(app.getHttpServer())
        .put('/api/tenants/me/read-policy')
        .set(auth(tokens[UserRole.Admin]))
        .send({ ...DEFAULT_READ_POLICY, 'persons.document': [UserRole.Admin, UserRole.Gerente], 'persons.bankAccounts': [UserRole.Admin, UserRole.Gerente, UserRole.Liquidaciones] })
        .expect(200);
      try {
        const csv = responseText((await download('/persons/export/csv', token).expect(200)).body);
        const header = csv.split('\r\n')[0];
        expect(header).toContain('CBU');
        expect(header).not.toContain('CUIT');
        expect(findSentinels(csv)).toEqual(expect.arrayContaining(['cbu:1']));
        expect(findSentinels(csv).filter((f) => f.startsWith('cuit') || f.startsWith('dni'))).toEqual([]);
        const rows = await accessRows('persons.export');
        expect(rows[rows.length - 1].actorRole?.split(',').sort()).toEqual(['Liquidaciones', 'Ventas']);
      } finally {
        await restrict();
      }
    });

    it('CP-4418 — la lista de cuentas de una persona deja una fila View a quien las lee; a quien no puede (403) no', async () => {
      const personId = ids.persons[0];
      const before = (await accessRows('persons.bankAccounts')).length;
      await get(tokens[UserRole.Ventas], `/persons/${personId}/bank-accounts`).expect(403);
      expect((await accessRows('persons.bankAccounts')).length).toBe(before);
      await get(tokens[UserRole.Gerente], `/persons/${personId}/bank-accounts`).expect(200);
      const rows = (await accessRows('persons.bankAccounts')).slice(before);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ subjectId: personId, action: 'View', outcome: 'Granted', actorRole: 'Gerente' });
    });

    it('CP-4419 — un envío programado solo admite correos de usuarios activos de la inmobiliaria (alta y cambio), sin repetir las direcciones', async () => {
      const A = tokens[UserRole.Admin];
      const body = (recipients: string[]) => ({ reportType: 'cashFlow', frequency: 'daily', recipients });
      const outside = await post(A, '/report-schedules', body(['gerente@barrido.test', 'externo@gmail.test'])).expect(400);
      expect(outside.body).toMatchObject({ error: 'REPORT_RECIPIENT_NOT_ALLOWED', count: 1 });
      expect(JSON.stringify(outside.body)).not.toContain('externo@gmail.test');

      const ok = await post(A, '/report-schedules', body(['Gerente@Barrido.test'])).expect(201);
      const patch = (recipients: string[]) =>
        request(app.getHttpServer()).patch(`/api/report-schedules/${ok.body.id}`).set(auth(A)).send({ recipients });
      expect((await patch(['externo@gmail.test'])).body.error).toBe('REPORT_RECIPIENT_NOT_ALLOWED');
      await patch(['ventas@barrido.test']).expect(200);

      await prisma.baseClient.user.updateMany({ where: { tenantId, email: 'ventas@barrido.test' }, data: { isActive: false } });
      try {
        expect((await patch(['ventas@barrido.test'])).body.error).toBe('REPORT_RECIPIENT_NOT_ALLOWED');
      } finally {
        await prisma.baseClient.user.updateMany({ where: { tenantId, email: 'ventas@barrido.test' }, data: { isActive: true } });
      }
    });
  });
});
