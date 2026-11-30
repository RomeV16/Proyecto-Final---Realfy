import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyType,
} from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createPortalInvitation,
  portalSetPassword,
} from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { SoftDeleteCoherenceService } from '../../src/common/prisma/soft-delete-coherence';

const PdfPrinter = require('pdfmake/src/printer');

/**
 * DEF-523: el PDF de una liquidación sin cobros vigentes no es un recibo. DEF-524 y DEF-525: al eliminar una
 * persona caen con ella su perfil de proveedor y su credencial del portal.
 */
describe('Recibo solo con cobros y bajas en cascada de la persona (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let docs: any[];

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
    docs = [];
    const original = PdfPrinter.prototype.createPdfKitDocument;
    jest.spyOn(PdfPrinter.prototype, 'createPdfKitDocument').mockImplementation(function (this: any, def: any) {
      docs.push(def);
      return original.call(this, def);
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: 'Password123!', firstName: 'Admin', lastName: 'Prueba' });
    return admin.accessToken as string;
  }

  async function contrato(token: string) {
    const owner = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
    const inquilina = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${inquilina}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: 'Unidad sintética', type: PropertyType.Departamento }).expect(201);
    return (
      await post(token, '/contracts', {
        propertyId: property.body.id,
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
          { personId: owner, role: PersonRole.Propietario },
          { personId: inquilina, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
  }

  async function enviada(token: string, contractId: string, month: number) {
    await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201);
    const list = (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
    const liq = list.find((l) => new Date(l.period).getUTCMonth() + 1 === month);
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
    }
    return (await get(token, `/liquidaciones/${liq.id}`).expect(200)).body;
  }

  /** Textos y contenido completo del PDF que armó el servidor para esa liquidación. */
  async function documento(token: string, id: string): Promise<{ textos: string[]; flat: string }> {
    docs = [];
    const pdf = await get(token, `/liquidaciones/${id}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const textos = docs[0].content.flatMap((c: any) => (typeof c.text === 'string' ? [c.text] : []));
    return { textos, flat: JSON.stringify(docs[0].content) };
  }

  it('CP-2830 (DEF-523) — una liquidación enviada sin cobros se titula liquidación, con su número rotulado y «A cobrar», sin recibo ni cobros', async () => {
    const token = await agency('def523-a');
    const contract = await contrato(token);
    const jan = await enviada(token, contract.id, 1);
    expect(jan.receiptNumber).toBe('00000001');
    const { textos, flat } = await documento(token, jan.id);
    // Enviada con el vencimiento de enero ya pasado: se imprime «Vencida», como la muestra la pantalla (CP-2913).
    expect(textos).toEqual(expect.arrayContaining(['LIQUIDACIÓN', 'Liquidación Nº 00000001', 'Estado: Vencida']));
    expect(textos.some((t) => t.startsWith('Total: '))).toBe(true);
    expect(textos).toContain('A cobrar por cuenta y orden de Ana Locadora.');
    expect(textos.some((t) => t.startsWith('Son:') || t.includes('Cobrado'))).toBe(false);
    expect(flat).not.toMatch(/RECIBO|Cobros registrados/);
  });

  it('CP-2831 (DEF-523) — con un cobro vigente la liquidación lista el cobro con su recibo y el saldo; anulado el cobro vuelve a «A cobrar»', async () => {
    const token = await agency('def523-b');
    const contract = await contrato(token);
    const jan = await enviada(token, contract.id, 1);
    const parcial = (await post(token, `/liquidaciones/${jan.id}/payments`, { method: 'Efectivo', paidAt: '2026-01-08', amount: '40000' }).expect(200)).body
      .registeredPayment;
    const parte = await documento(token, jan.id);
    expect(parte.textos).toContain('LIQUIDACIÓN');
    expect(parte.textos).toContain('Cobros registrados');
    expect(parte.textos).toContain('A cobrar por cuenta y orden de Ana Locadora.');
    expect(parte.flat).toContain('Saldo pendiente:');
    expect(parte.flat).toContain('$ 60.000,00');
    expect(parte.flat).toContain(`"${parcial.receipt.label}"`);
    expect(parte.flat).not.toMatch(/RECIBO/);

    const segundo = (await post(token, `/liquidaciones/${jan.id}/payments`, { method: 'Transferencia', paidAt: '2026-01-09', amount: '60000' }).expect(200)).body
      .registeredPayment;
    const saldada = await documento(token, jan.id);
    expect(saldada.textos).toContain('Cobrado por cuenta y orden de Ana Locadora.');
    expect(saldada.flat).toContain('Transferencia bancaria');
    expect(saldada.flat).toContain('$ 0,00');

    // Se anula el último cobro: ya no cuenta y la liquidación vuelve a «A cobrar» con el saldo que faltaba.
    await post(token, `/liquidaciones/${jan.id}/payments/${segundo.id}/void`, { reason: 'cheque rechazado' }).expect(200);
    const anulado = await documento(token, jan.id);
    expect(anulado.textos).toContain('A cobrar por cuenta y orden de Ana Locadora.');
    expect(anulado.flat).toContain(`"${parcial.receipt.label}"`);
    expect(anulado.flat).not.toContain(`"${segundo.receipt.label}"`);
    expect(anulado.flat).toContain('$ 60.000,00');
  });

  it('CP-2832 (DEF-523) — una liquidación cerrada sin cobro lo dice y no afirma ningún cobro', async () => {
    const token = await agency('def523-c');
    const contract = await contrato(token);
    await post(token, '/liquidaciones/generate', { month: 3, year: 2026 }).expect(201);
    const list = (await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[];
    const mar = list.find((l) => new Date(l.period).getUTCMonth() + 1 === 3);
    await post(token, `/liquidaciones/${mar.id}/line-items`, { type: 'Descuento', description: 'Bonificación total', amount: '100000' }).expect(201);
    await post(token, `/liquidaciones/${mar.id}/transition`, { status: 'Revision' }).expect(200);
    // Una bonificación cargada a mano no coincide con el contrato: se confirma con su motivo antes de aprobar.
    const { fingerprint } = (await get(token, `/liquidaciones/${mar.id}`).expect(200)).body.rentCheck;
    await post(token, `/liquidaciones/${mar.id}/rent-lines/confirm`, { reason: 'Bonificación total acordada', fingerprint }).expect(200);
    for (const status of ['Aprobada', 'Enviada']) await post(token, `/liquidaciones/${mar.id}/transition`, { status }).expect(200);
    await post(token, `/liquidaciones/${mar.id}/close-without-payment`).expect(200);
    const { textos, flat } = await documento(token, mar.id);
    expect(textos).toEqual(expect.arrayContaining(['LIQUIDACIÓN', 'Cerrada sin cobro', 'Estado: Pagada']));
    expect(textos.some((t) => t.includes('Cobrado') || t.includes('A cobrar'))).toBe(false);
    expect(flat).not.toMatch(/RECIBO|Cobros registrados/);
  });

  it('CP-2833 (DEF-524) — eliminar a una persona con rol Proveedor deja el perfil con la misma baja y sin tocar su pausa, con auditoría', async () => {
    const token = await agency('def524');
    const pro = (
      await post(token, '/providers', { firstName: 'Pro', lastName: 'Veedor', rubros: ['Plomería'], coverageZones: ['CABA'] }).expect(201)
    ).body;
    await http().delete(`/api/persons/${pro.id}`).set(auth(token)).expect(200);

    const person = await rawPrisma().person.findUniqueOrThrow({ where: { id: pro.id }, include: { providerProfile: true } });
    expect(person.deletedAt).not.toBeNull();
    expect(person.providerProfile!.deletedAt).toEqual(person.deletedAt);
    expect(person.providerProfile!.deletedById).toBe(person.deletedById);
    expect(person.providerProfile!.isActive).toBe(true);
    const audit = await rawPrisma().auditLog.findFirst({
      where: { entity: 'ProviderProfile', entityId: person.providerProfile!.id, changes: { path: ['operation'], equals: 'person-delete-cascade' } },
    });
    expect(audit).toBeTruthy();
  });

  it('CP-2834 (DEF-524) — la baja de un proveedor desde Proveedores también deja el perfil eliminado', async () => {
    const token = await agency('def524-b');
    const pro = (
      await post(token, '/providers', { firstName: 'Pro', lastName: 'Dos', rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201)
    ).body;
    await http().delete(`/api/providers/${pro.id}`).set(auth(token)).expect(200);
    const person = await rawPrisma().person.findUniqueOrThrow({ where: { id: pro.id }, include: { providerProfile: true } });
    expect(person.providerProfile!.deletedAt).toEqual(person.deletedAt);
  });

  it('CP-2835 (DEF-525) — eliminar a una persona con portal deja su credencial inactiva y sus sesiones revocadas; el acceso sigue bloqueado', async () => {
    const token = await agency('def525');
    const p = (await post(token, '/persons', { firstName: 'Portal', lastName: 'Prueba', email: 'portal@def525.test' }).expect(201)).body;
    await post(token, `/persons/${p.id}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const invitation = await createPortalInvitation(app, token, p.id);
    const { tokens } = await portalSetPassword(app, invitation.token, 'PortalPass123!');
    expect((await rawPrisma().inquilinoCredential.findUniqueOrThrow({ where: { personId: p.id } })).isActive).toBe(true);

    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    expect((await rawPrisma().inquilinoCredential.findUniqueOrThrow({ where: { personId: p.id } })).isActive).toBe(false);
    expect(await rawPrisma().portalRefreshToken.count({ where: { personId: p.id, isRevoked: false } })).toBe(0);
    await http().post('/api/portal/auth/refresh').send({ refreshToken: tokens.refreshToken }).expect(401);
    await http().post('/api/portal/auth/login').send({ email: 'portal@def525.test', password: 'PortalPass123!' }).expect(401);
  });

  it('CP-2836 (DEF-525) — una persona viva no pierde su credencial del portal al eliminar a otra', async () => {
    const token = await agency('def525-b');
    const mk = async (name: string) => {
      const p = (await post(token, '/persons', { firstName: name, lastName: 'Prueba', email: `${name}@def525b.test` }).expect(201)).body;
      await post(token, `/persons/${p.id}/roles`, { role: PersonRole.Inquilino }).expect(201);
      await portalSetPassword(app, (await createPortalInvitation(app, token, p.id)).token, 'PortalPass123!');
      return p;
    };
    const a = await mk('uno');
    const b = await mk('dos');
    await http().delete(`/api/persons/${a.id}`).set(auth(token)).expect(200);
    expect((await rawPrisma().inquilinoCredential.findUniqueOrThrow({ where: { personId: b.id } })).isActive).toBe(true);
    await http().post('/api/portal/auth/login').send({ email: 'dos@def525b.test', password: 'PortalPass123!' }).expect(200);
  });

  it('CP-2866 (DEF-525) — eliminar a una persona vence sus invitaciones pendientes del portal en la misma baja', async () => {
    const token = await agency('def525-inv');
    const p = (await post(token, '/persons', { firstName: 'Invitada', lastName: 'Prueba', email: 'inv@def525.test' }).expect(201)).body;
    await post(token, `/persons/${p.id}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const invitation = await createPortalInvitation(app, token, p.id);
    const before = await rawPrisma().portalInvitation.findFirstOrThrow({ where: { personId: p.id } });
    expect(before.expiresAt.getTime()).toBeGreaterThan(Date.now());

    await http().delete(`/api/persons/${p.id}`).set(auth(token)).expect(200);

    const after = await rawPrisma().portalInvitation.findFirstOrThrow({ where: { personId: p.id } });
    expect(after.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(after.acceptedAt).toBeNull();
    await http().post('/api/portal/auth/set-password').send({ token: invitation.token, password: 'PortalPass123!' }).expect(400);
    const audit = await rawPrisma().auditLog.findFirst({
      where: { entity: 'PortalInvitation', entityId: after.id, changes: { path: ['operation'], equals: 'person-delete-cascade' } },
    });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit!.changes)).not.toContain(invitation.token);
  });

  it('CP-2867 — la baja por DELETE /providers/:id también audita la credencial y el perfil que caen, con el antes y el después', async () => {
    const token = await agency('def524-aud');
    const pro = (await post(token, '/providers', { firstName: 'Pro', lastName: 'Audita', rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201)).body;
    const credential = await rawPrisma().inquilinoCredential.create({ data: { personId: pro.id, tenantId: pro.tenantId, passwordHash: 'hash-secreto', isActive: true } });
    await http().delete(`/api/providers/${pro.id}`).set(auth(token)).expect(200);

    const rows = await rawPrisma().auditLog.findMany({ where: { changes: { path: ['operation'], equals: 'person-delete-cascade' } } });
    const byEntity = Object.fromEntries(rows.map((r) => [r.entity, r]));
    expect(Object.keys(byEntity).sort()).toEqual(['InquilinoCredential', 'ProviderProfile']);
    expect((byEntity['InquilinoCredential'].changes as any)).toMatchObject({ before: { id: credential.id, isActive: true }, after: { id: credential.id, isActive: false } });
    expect((byEntity['ProviderProfile'].changes as any).before.deletedAt).toBeNull();
    expect((byEntity['ProviderProfile'].changes as any).after.deletedAt).toEqual(expect.any(String));
    expect(JSON.stringify(rows)).not.toContain('hash-secreto');
  });

  it('CP-2869 — al arrancar, la API repara lo que una versión anterior dejó vivo de una persona eliminada: perfil, credencial, invitaciones y sesiones', async () => {
    const token = await agency('def524-rep');
    const pro = (await post(token, '/providers', { firstName: 'Pro', lastName: 'Vieja', rubros: ['Gas'], coverageZones: ['CABA'] }).expect(201)).body;
    const credential = await rawPrisma().inquilinoCredential.create({ data: { personId: pro.id, tenantId: pro.tenantId, passwordHash: 'h', isActive: true } });
    const inv = await rawPrisma().portalInvitation.create({
      data: { personId: pro.id, tenantId: pro.tenantId, invitedByUserId: (await rawPrisma().user.findFirstOrThrow({ where: { tenantId: pro.tenantId } })).id, token: 'tok-rep', expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const session = await rawPrisma().portalRefreshToken.create({ data: { personId: pro.id, tenantId: pro.tenantId, token: 'ref-rep', expiresAt: new Date(Date.now() + 86_400_000) } });
    const when = new Date('2026-11-01T10:00:00Z');
    // Lo que deja una versión anterior: la persona eliminada y nada más.
    await rawPrisma().person.update({ where: { id: pro.id }, data: { deletedAt: when, deletedById: null, isActive: false } });

    await app.get(SoftDeleteCoherenceService).onApplicationBootstrap();

    const profile = await rawPrisma().providerProfile.findFirstOrThrow({ where: { personId: pro.id } });
    expect(profile.deletedAt).toEqual(when);
    expect((await rawPrisma().inquilinoCredential.findUniqueOrThrow({ where: { id: credential.id } })).isActive).toBe(false);
    expect((await rawPrisma().portalInvitation.findUniqueOrThrow({ where: { id: inv.id } })).expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await rawPrisma().portalRefreshToken.findUniqueOrThrow({ where: { id: session.id } })).isRevoked).toBe(true);
    // Una segunda corrida no cambia nada.
    await app.get(SoftDeleteCoherenceService).onApplicationBootstrap();
    expect((await rawPrisma().providerProfile.findFirstOrThrow({ where: { personId: pro.id } })).deletedAt).toEqual(when);
  });
});
