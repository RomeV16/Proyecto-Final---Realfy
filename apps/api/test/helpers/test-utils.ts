import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AccessLinksService } from '../../src/common/access/access-links.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { UserRole, TenantTier } from '@realfy/shared';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { rawPrisma } from './raw-prisma';
import { FakeObjectStorage } from './fake-object-storage';

/**
 * E2E test utilities — provides a real NestJS app + PostgreSQL test database
 * for integration testing the full HTTP → auth → tenant → Prisma → DB chain.
 */

let app: INestApplication;
let prisma: PrismaService;

const accessLinks = AccessLinksService.prototype as unknown as { arrivedByEmail: (...args: unknown[]) => boolean };
const realArrivedByEmail = accessLinks.arrivedByEmail;

/**
 * Casi todas las pruebas necesitan una cuenta activa después de abrir un enlace de acceso, y sus enlaces se copian de la
 * respuesta (nadie los recibe por correo). Por defecto el enlace cuenta como llegado por correo; las pruebas de la
 * verificación del correo llaman a `useRealEmailProof` para volver a la regla verdadera (solo vale lo que salió por correo).
 */
export function useRealEmailProof(): void {
  accessLinks.arrivedByEmail = realArrivedByEmail;
}
export function assumeEmailProof(): void {
  accessLinks.arrivedByEmail = () => true;
}

/** Almacenamiento de objetos en memoria de la app compartida: CI no tiene un bucket, y lo guardado se puede inspeccionar. */
export const testObjectStorage = new FakeObjectStorage();

/**
 * Centinela de datos personales cifrados (ADR-0027): ninguna respuesta de ningún e2e puede llevar una columna cifrada ni un
 * índice ciego, ni en JSON ni en una exportación. Una respuesta que los trae falla (500) y queda registrada: el cierre de
 * la app lo informa aunque la prueba no mirara esa respuesta.
 */
const PII_LEAK = /(?:cuit|dni|cbu|alias|holder)Enc\b|(?:cuit|dni|cuilDni)Bidx\b|piiIndexKeyVersion/;
export const piiLeakIn = (body: unknown): boolean => {
  const text = typeof body === 'string' ? body : Buffer.isBuffer(body) ? body.toString('utf8') : '';
  return PII_LEAK.test(text);
};
const piiLeaks: string[] = [];
export const piiLeakHits = (): readonly string[] => piiLeaks;

/**
 * Bootstrap the NestJS test app once.
 * Reuses the same app instance across tests in a file.
 */
export async function setupTestApp(): Promise<{
  app: INestApplication;
  prisma: PrismaService;
}> {
  if (app) {
    return { app, prisma };
  }

  // La guarda de escritura de datos personales falla (en lugar de avisar) en todos los e2e: un escritor que se salte
  // `PiiService` rompe la prueba (ADR-0027).
  process.env.PII_STRICT_WRITES ??= '1';
  assumeEmailProof();

  // El almacén de archivos privados es el falso en memoria: ninguna prueba toca un bucket.
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(OBJECT_STORAGE)
    .useValue(testObjectStorage)
    .compile();

  // rawBody como en main.ts: los webhooks verifican la firma sobre el cuerpo crudo.
  app = moduleFixture.createNestApplication({ rawBody: true });
  app.setGlobalPrefix('api');
  // Como main.ts: la sesión (del personal y del portal) viaja en cookies HttpOnly.
  app.use(require('cookie-parser')());
  app.use((req: any, res: any, next: () => void) => {
    const send = res.send.bind(res);
    res.send = (body: unknown) => {
      if (piiLeakIn(body)) {
        piiLeaks.push(`${req.method} ${req.originalUrl}`);
        throw new Error('Centinela: la respuesta lleva columnas cifradas o índices ciegos');
      }
      return send(body);
    };
    next();
  });
  await app.init();

  prisma = moduleFixture.get(PrismaService);

  return { app, prisma };
}

/**
 * Clean up test data between tests.
 * Truncates all tables in dependency order.
 *
 * Borra con el cliente sin extensiones (`rawPrisma`): la eliminación lógica
 * rechaza el borrado físico de sus modelos también en `baseClient` (ADR-0020).
 * El parámetro se conserva para no tocar a quienes llaman.
 */
export async function cleanDatabase(_prisma?: PrismaService): Promise<void> {
  const db = rawPrisma();
  // Almacén de archivos (ADR-0024): las miniaturas antes que sus originales. El registro de accesos es de solo
  // inserción (la base rechaza borrarlo) y no tiene relación con nada: sus filas quedan, separadas por inmobiliaria.
  await db.personDocument.deleteMany();
  // Las fotos de propiedades apuntan a sus archivos (Restrict): primero ellas.
  await db.propertyMedia.deleteMany();
  await db.storedFile.deleteMany({ where: { parentId: { not: null } } });
  await db.storedFile.deleteMany();
  // Order matters — delete children before parents
  await db.conversationMessage.deleteMany();
  await db.conversation.deleteMany();
  await db.propertyListing.deleteMany();

  // Ticket tables (delete attachments → comments → tickets → categories before other FK targets)
  await db.ticketQuote.deleteMany();
  await db.ticketAttachment.deleteMany();
  await db.ticketComment.deleteMany();
  await db.ticket.deleteMany();
  await db.ticketCategory.deleteMany();

  // Cobranza (la línea de tiempo apunta a mensajes y el caso a un contrato)
  await db.collectionAction.deleteMany();
  await db.collectionCase.deleteMany();

  // Mensajería (apuntan a personas)
  await db.inboundMessage.deleteMany();
  await db.contactConsent.deleteMany();
  await db.messageOutbox.deleteMany();

  // S06 tables (Notification → ServicePayment → Service, before other FK targets)
  await db.notification.deleteMany();
  await db.portalAccessReview.deleteMany();
  await db.lessorInvoiceJob.deleteMany();
  await db.liquidacionGenerationJob.deleteMany();
  await db.ownerLedgerEntry.deleteMany();
  await db.staffCommission.deleteMany();
  // Ventas y llaves (antes que los honorarios, las personas y las propiedades)
  await db.keyMovement.deleteMany();
  await db.keySet.deleteMany();
  await db.salesDocCheck.deleteMany();
  await db.salesDeposit.deleteMany();
  await db.salesParty.deleteMany();
  await db.feeShare.deleteMany();
  await db.feeInstallment.deleteMany();
  await db.fee.deleteMany();
  await db.salesOperation.deleteMany();
  await db.ownerStatement.deleteMany();
  await db.compensation.deleteMany();
  await db.cashMovement.deleteMany();
  await db.pendingCharge.deleteMany();
  await db.serviceBillAllocation.deleteMany();
  await db.contractChargeRule.deleteMany();
  await db.servicePayment.deleteMany();
  await db.serviceBill.deleteMany();
  await db.billFetchRun.deleteMany();
  await db.billDocument.deleteMany();
  await db.service.deleteMany();

  // Rendition tables (delete before contracts/persons because of FK references)
  await db.rendicionLineItem.deleteMany();
  await db.ownerRendicion.deleteMany();
  await db.contractCommission.deleteMany();

  // Fiscal tables (delete before comprobantes/issuers/tenants because of FK references)
  await db.libroIvaExport.deleteMany();
  await db.emissionAttempt.deleteMany();
  await db.arcaRequestLog.deleteMany();
  await db.arcaCertificateAccessLog.deleteMany();

  // Liquidacion tables (delete before contracts because of FK references)
  await db.comprobante.deleteMany();
  // Los emisores delegados de un locador apuntan a la persona: salen antes que las personas
  // y, como la base ya no borra en cascada, después de sus puntos de venta.
  await db.arcaPuntoDeVenta.deleteMany();
  await db.arcaIssuer.deleteMany();
  await db.payment.deleteMany();
  await db.receipt.deleteMany();
  await db.financialAccount.deleteMany();
  await db.liquidacionLineItem.deleteMany();
  await db.penalty.deleteMany();
  await db.liquidacion.deleteMany();

  // Contract tables (delete before persons/properties because of FK references)
  await db.moveOutSettlement.deleteMany();
  await db.contractDepositInstallment.deleteMany();
  await db.contractDeposit.deleteMany();
  await db.followUpTask.deleteMany();
  await db.contractFollowUp.deleteMany();
  await db.contractClosureSummary.deleteMany();
  await db.adjustmentSchedule.deleteMany();
  await db.rentDifferenceSettlement.deleteMany();
  await db.contractAdjustment.deleteMany();
  await db.contractGuarantee.deleteMany();
  await db.contractPerson.deleteMany();
  await db.contractLessor.deleteMany();
  await db.contractTermsVersion.deleteMany();
  await db.contractAgreement.deleteMany();
  await db.contractPeriod.deleteMany();
  await db.powerOfAttorney.deleteMany();
  await db.propertyOwnership.deleteMany();
  await db.documentSequence.deleteMany();
  await db.contract.deleteMany();
  await db.indexData.deleteMany();

  // Property tables
  await db.priceHistory.deleteMany();
  await db.propertyMedia.deleteMany();
  await db.propertyOperation.deleteMany();

  // Valuation tables (delete before properties because of FK references)
  await db.propertyValuation.deleteMany();

  // Lead interaction/visit tables (delete before leads because of FK references)
  await db.leadInteraction.deleteMany();
  await db.leadVisit.deleteMany();

  // Email template tables (no FK dependencies)
  await db.emailTemplate.deleteMany();

  // Contract template tables (no FK dependencies)
  await db.contractTemplate.deleteMany();

  // Lead tables (delete before persons, properties, pipelines, pipeline stages, users)
  await db.lead.deleteMany();

  await db.property.deleteMany();

  // Scoring tables (delete before persons and users because of FK references)
  await db.tenantScore.deleteMany();
  await db.tenantScoreConfig.deleteMany();

  // Portal tables (delete before persons because of FK references)
  await db.accessLink.deleteMany();
  await db.portalRefreshToken.deleteMany();
  await db.portalInvitation.deleteMany();
  await db.portalCredential.deleteMany();

  // Person tables
  await db.personBankAccount.deleteMany();
  await db.personRoleAssignment.deleteMany();
  await db.providerProfile.deleteMany();
  await db.person.deleteMany();

  // Import tables (log rows before batches)
  await db.importRowLog.deleteMany();
  await db.importBatch.deleteMany();

  // Pipeline tables (delete stages before pipelines)
  await db.pipelineStage.deleteMany();
  await db.pipeline.deleteMany();

  await db.arcaPuntoDeVenta.deleteMany();
  await db.arcaIssuer.deleteMany();
  await db.arcaCertificate.deleteMany();
  await db.reportSchedule.deleteMany();
  await db.auditLog.deleteMany();
  await db.accessLink.deleteMany();
  await db.userInvitation.deleteMany();
  await db.passwordResetToken.deleteMany();
  await db.refreshToken.deleteMany();
  await db.user.deleteMany();
  await db.tenant.deleteMany();
}

/**
 * Tear down the test app.
 */
/**
 * La dirección de la aplicación escuchando una sola vez, para las pruebas que lanzan pedidos simultáneos. Sobre un
 * servidor que no escucha, supertest abre su propio `listen(0)` por pedido y lo cierra al terminar: el primero que
 * termina cierra el servidor y el otro pedido, todavía en curso, recibe `ECONNRESET`. Con el servidor ya escuchando,
 * supertest lo usa tal cual y no lo cierra; `teardownTestApp` lo cierra con la aplicación.
 */
export async function listeningUrl(target: INestApplication): Promise<string> {
  const server = target.getHttpServer();
  if (!server.address()) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  }
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function teardownTestApp(): Promise<void> {
  if (app) {
    await app.close();
    app = undefined as any;
    prisma = undefined as any;
  }
  if (piiLeaks.length > 0) {
    const hits = piiLeaks.splice(0).join(', ');
    throw new Error(`Centinela de datos cifrados: respuestas con columnas cifradas o índices (${hits})`);
  }
}

/**
 * Register a new user + tenant via the auth endpoint.
 * Returns the JWT tokens and user/tenant data.
 */
export async function registerUser(
  app: INestApplication,
  data: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
  },
): Promise<{
  accessToken: string;
  refreshToken: string;
  user: any;
}> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send(data)
    .expect(201);

  if (res.body.emailVerificationPending) {
    // Con el servicio de correo activo (algunas pruebas lo simulan) el registro no abre sesión: nadie abre el enlace, así
    // que se marca verificada la cuenta en la base y se ingresa. Las pruebas del registro no pasan por acá.
    const db = app.get(PrismaService).baseClient as any;
    const user = await db.user.findFirstOrThrow({ where: { email: data.email.trim().toLowerCase() } });
    await db.user.update({ where: { id: user.id }, data: { emailVerificationPending: false, emailVerifiedAt: new Date() } });
    // Y se borra lo que dejó el envío de la verificación (el enlace, su correo y el cupo gastado): el registro de prueba queda
    // como antes de la regla y no altera los topes ni los correos que cuentan las pruebas.
    const links = await db.accessLink.findMany({ where: { userId: user.id, purpose: 'EmailVerification' }, select: { id: true } });
    await db.messageOutbox.deleteMany({ where: { relatedType: 'AccessLink', relatedId: { in: links.map((l: { id: string }) => l.id) } } });
    await db.accessLinkSend.deleteMany({ where: { tenantId: user.tenantId } });
    await db.accessLink.deleteMany({ where: { userId: user.id, purpose: 'EmailVerification' } });
    return loginUser(app, data.email, data.password);
  }

  return {
    accessToken: res.body.tokens.accessToken,
    refreshToken: res.body.tokens.refreshToken,
    user: res.body.user,
  };
}

/**
 * Login an existing user via the auth endpoint.
 */
export async function loginUser(
  app: INestApplication,
  email: string,
  password: string,
): Promise<{
  accessToken: string;
  refreshToken: string;
  user: any;
}> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);

  return {
    accessToken: res.body.tokens.accessToken,
    refreshToken: res.body.tokens.refreshToken,
    user: res.body.user,
  };
}

/**
 * Create a tenant directly in the database for test setup.
 * Useful when you need a tenant without going through the auth flow.
 */
export async function createTenantDirect(
  prisma: PrismaService,
  overrides: Partial<{
    name: string;
    cuit: string;
    province: string;
    timezone: string;
    currency: string;
    tier: string;
  }> = {},
) {
  return prisma.baseClient.tenant.create({
    data: {
      name: overrides.name ?? 'Test Inmobiliaria',
      cuit: overrides.cuit ?? `20-${String(Date.now()).slice(-8)}-5`,
      province: overrides.province ?? 'CABA',
      timezone: overrides.timezone ?? 'America/Buenos_Aires',
      currency: (overrides.currency ?? 'ARS') as any,
      tier: (overrides.tier ?? TenantTier.Professional) as any,
    },
  });
}

/**
 * Create a user directly in the database for test setup.
 * Returns the user record (no JWT).
 */
export async function createUserDirect(
  prisma: PrismaService,
  tenantId: string,
  overrides: Partial<{
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    role: UserRole;
    /** Varios roles: si viene, manda sobre `role` (la base deja `role` en el principal). */
    roles: UserRole[];
    isActive: boolean;
  }> = {},
) {
  const bcrypt = await import('bcrypt');
  const passwordHash = await bcrypt.hash(overrides.password ?? 'Test1234!', 12);

  return prisma.baseClient.user.create({
    data: {
      email: overrides.email ?? `user-${Date.now()}@test.com`,
      passwordHash,
      firstName: overrides.firstName ?? 'Test',
      lastName: overrides.lastName ?? 'User',
      ...(overrides.roles ? { roles: overrides.roles } : { role: overrides.role ?? UserRole.Admin }),
      tenantId,
      isActive: overrides.isActive ?? true,
      // Como una cuenta activa anterior a la verificación (la migración la da por probada): reactivarla no pide probar de nuevo.
      emailVerifiedAt: (overrides.isActive ?? true) ? new Date() : null,
    },
  });
}

/**
 * Create a test user via register, then login to get JWT.
 * Shortcut for the common pattern of needing an authenticated user.
 */
export async function createTestUser(
  app: INestApplication,
  overrides: Partial<{
    email: string;
    password: string;
    firstName: string;
    lastName: string;
  }> = {},
): Promise<{
  accessToken: string;
  refreshToken: string;
  user: any;
}> {
  const email = overrides.email ?? `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.com`;
  const password = overrides.password ?? 'Test1234!';

  return registerUser(app, {
    email,
    password,
    firstName: overrides.firstName ?? 'Test',
    lastName: overrides.lastName ?? 'User',
  });
}

/**
 * Deja a la persona en condiciones de entrar al portal de inquilinos: inquilina de un contrato que no está en borrador (la
 * invitación exige que tenga algo para ver en un portal). Por defecto el contrato es histórico (`Renovado`): no se
 * muestra en el portal y no impide eliminar a la persona. Con `active` es un contrato vigente, que sí se muestra. Se
 * escribe directo en la base: no es lo que se prueba.
 */
export async function makePortalEligible(app: INestApplication, personId: string, opts: { active?: boolean } = {}): Promise<void> {
  const db = app.get(PrismaService).baseClient as any;
  const person = await db.person.findFirstOrThrow({ where: { id: personId }, select: { tenantId: true } });
  const property = await db.property.create({
    data: { title: `Depto del portal ${personId.slice(0, 8)}`, type: 'Departamento', street: 'Calle Inventada', number: '1', city: 'Ciudad', tenantId: person.tenantId },
  });
  const contract = await db.contract.create({
    data: {
      tenantId: person.tenantId,
      propertyId: property.id,
      contractType: 'Alquiler',
      status: opts.active ? 'Activo' : 'Renovado',
      isActive: !!opts.active,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2028-01-01'),
      rentAmount: 100000,
      adjustmentType: 'IPC',
      adjustmentPeriod: 'Trimestral',
    },
  });
  await db.contractPerson.create({ data: { tenantId: person.tenantId, contractId: contract.id, personId, role: 'Inquilino' } });
}

/**
 * Create a portal invitation for a person via the staff API (a person with nothing to see in a portal is first made an
 * inquilino of a current contract). Returns the invitation data including the token, which the API only returns when
 * the email cannot go out, as in the test environment.
 */
export async function createPortalInvitation(
  app: INestApplication,
  staffToken: string,
  personId: string,
): Promise<{ id: string; personId: string; token: string; expiresAt: string }> {
  const invite = () =>
    request(app.getHttpServer()).post(`/api/persons/${personId}/portal-invite`).set('Authorization', `Bearer ${staffToken}`);
  let res = await invite();
  if (res.status === 409 && res.body?.error === 'PORTAL_NOT_APPLICABLE') {
    await makePortalEligible(app, personId);
    res = await invite();
  }
  expect(res.status).toBe(201);
  return res.body;
}

/**
 * Los tokens de una sesión del portal: ya no van en el cuerpo sino en las cookies `HttpOnly` de la respuesta.
 * Devuelve los valores de `portal_access_token` y `portal_refresh_token` que dejó esa respuesta.
 */
export function portalSessionTokens(res: { headers: Record<string, any> }): { accessToken: string; refreshToken: string } {
  const read = (name: string): string => {
    const header: string[] = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const line = header.find((c) => c.startsWith(`${name}=`));
    if (!line) throw new Error(`La respuesta no dejó la cookie ${name}`);
    return line.slice(name.length + 1).split(';')[0];
  };
  return { accessToken: read('portal_access_token'), refreshToken: read('portal_refresh_token') };
}

/**
 * Set a portal password using an invitation token.
 * Returns person data + the tokens that the API left in the session cookies.
 */
export async function portalSetPassword(
  app: INestApplication,
  invitationToken: string,
  password: string,
): Promise<{ person: any; tokens: { accessToken: string; refreshToken: string } }> {
  const res = await request(app.getHttpServer())
    .post('/api/portal/auth/set-password')
    .send({ token: invitationToken, password })
    .expect(200);

  return { person: res.body.person, tokens: portalSessionTokens(res) };
}

/**
 * Login as a portal user (inquilino).
 * Returns person data + the tokens that the API left in the session cookies.
 */
export async function portalLogin(
  app: INestApplication,
  email: string,
  password: string,
): Promise<{ person: any; tokens: { accessToken: string; refreshToken: string } }> {
  const res = await request(app.getHttpServer())
    .post('/api/portal/auth/login')
    .send({ email, password })
    .expect(200);

  return { person: res.body.person, tokens: portalSessionTokens(res) };
}

export { request };
