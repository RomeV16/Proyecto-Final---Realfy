import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { ClsService } from 'nestjs-cls';
import { FileService } from '../../src/common/files/file.service';
import { PiiService } from '../../src/common/pii/pii.service';
import { seedBankAccount, seedPerson } from '../../src/common/pii/pii.testing';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { ErasePersonService, type ErasureReport } from '../../src/operations/erase-person';
import { runErasePersonCommand } from '../../src/operations/erase-person.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, setupTestApp, teardownTestApp, testObjectStorage } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const DNI = '30111222';
const CBU = '0170099220000067797370';

/**
 * Supresión de una persona a pedido (`ops:erase-person`): simulación exacta, ejecución con código de confirmación,
 * borrado completo sin obligaciones, conservación anonimizada con ellas, destrucción de archivos cifrados (fila con la clave
 * y objeto), auditoría, acceso al portal y copias de lo borrado.
 */
describe('Borrado de una persona a pedido (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pii: PiiService;
  let service: ErasePersonService;
  let tenantId = '';
  let otherTenantId = '';
  let adminId = '';
  let token = '';
  let otherToken = '';
  let jpeg: Buffer;

  const api = () => request(app.getHttpServer());
  const db = () => rawPrisma();
  const run = (personId: string, extra: Partial<Parameters<ErasePersonService['run']>[0]> = {}) =>
    service.run({ tenantSlug: 'borrado-a', personId, apply: false, ...extra });
  const dry = async (personId: string): Promise<ErasureReport> => {
    const out = await run(personId);
    if (out.kind !== 'dry-run') throw new Error(`se esperaba una simulación y salió ${out.kind}`);
    return out.report;
  };
  const apply = (personId: string, code: string | null, request?: string) => run(personId, { apply: true, confirm: code, request });
  const rowsOf = (report: ErasureReport) => Object.fromEntries(report.rows.map((r) => [`${r.table}:${r.action}`, r.count]));

  const upload = (personId: string, kind = 'DniFrente', as = token) =>
    api().post(`/api/persons/${personId}/documents`).set('Authorization', `Bearer ${as}`).field('kind', kind).attach('file', jpeg, { filename: 'DNI de Titular.jpg', contentType: 'image/jpeg' });

  const person = (tid = tenantId, data: Record<string, unknown> = {}) =>
    seedPerson(db() as never, pii, {
      tenantId: tid,
      firstName: 'Beatriz',
      lastName: 'Borrable',
      email: 'beatriz@borrable.test',
      phone: '+54 11 5555-0001',
      phone2: '+54 11 5555-0002',
      dni: DNI,
      address: 'Calle Falsa 123',
      notes: 'prefiere el contacto por la tarde',
      ...data,
    });

  /** Una persona con casi todo lo que cuelga de ella: documento, foto de un reclamo con miniatura, portal, cuentas, mensajes, interesado y auditoría. */
  async function seedFull(tid = tenantId, as = token) {
    const p = await person(tid);
    const pid = p.id as string;
    const doc = (await upload(pid, 'DniFrente', as).expect(201)).body;
    await seedBankAccount(db() as never, pii, { tenantId: tid, personId: pid, cbu: CBU, alias: 'beatriz.alias', holder: 'Beatriz Borrable' });
    await db().personRoleAssignment.create({ data: { tenantId: tid, personId: pid, role: 'Inquilino' as never } });
    await db().portalCredential.create({ data: { tenantId: tid, personId: pid, loginEmail: `b-${pid}@borrable.test`, passwordHash: 'x' } });
    await db().portalRefreshToken.create({ data: { tenantId: tid, personId: pid, token: randomUUID(), expiresAt: new Date(Date.now() + 1e9) } });
    await db().portalInvitation.create({ data: { tenantId: tid, personId: pid, invitedByUserId: adminId, token: randomUUID(), expiresAt: new Date(Date.now() + 1e9) } });
    await db().accessLink.create({ data: { tenantId: tid, personId: pid, purpose: 'PortalInvitation', email: 'b@borrable.test', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 1e9) } });
    await db().tenantScore.create({ data: { tenantId: tid, personId: pid, scoredByUserId: adminId } });

    const property = await db().property.create({ data: { tenantId: tid, title: 'Depto', type: 'Departamento' as never, street: 'Calle', city: 'CABA', province: 'CABA' } as never });
    const ticket = await db().ticket.create({ data: { tenantId: tid, propertyId: property.id, title: 'Gotera' } as never });
    const comment = await db().ticketComment.create({ data: { tenantId: tid, ticketId: ticket.id, personId: pid, content: 'foto de la gotera', internalNote: false } });
    const photo = await app.get(ClsService).run(async () => {
      app.get(TenantContextService).setTenantId(tid);
      return app.get(FileService).store({ purpose: 'TicketPhoto', ownerId: ticket.id, content: jpeg, originalName: 'gotera.jpg', uploadedByPersonId: pid });
    });
    await db().ticketAttachment.create({ data: { tenantId: tid, commentId: comment.id, fileId: photo.id, thumbFileId: photo.thumbnailId, mimeType: 'image/jpeg' } });

    await db().contactConsent.create({ data: { tenantId: tid, personId: pid, channel: 'Email', address: 'Beatriz@Borrable.test', status: 'OptOut', source: 'Manual', note: 'pidió la baja' } });
    await db().contactConsent.create({ data: { tenantId: tid, personId: pid, channel: 'Email', address: 'beatriz@borrable.test', status: 'OptIn', source: 'Manual' } });
    const inbound = await db().inboundMessage.create({ data: { tenantId: tid, channel: 'Email', from: 'beatriz@borrable.test', personId: pid, body: 'hola', providerMsgId: randomUUID(), receivedAt: new Date() } });
    const conv = await db().conversation.create({ data: { tenantId: tid, channel: 'Email', address: 'beatriz@borrable.test', personId: pid, lastMessageAt: new Date() } });
    await db().conversationMessage.create({ data: { tenantId: tid, conversationId: conv.id, direction: 'In', body: 'hola', inboundMessageId: inbound.id, at: new Date() } as never });
    await db().messageOutbox.create({ data: { tenantId: tid, channel: 'Email', personId: pid, to: 'beatriz@borrable.test', templateKey: 'x', idempotencyKey: randomUUID() } });

    const pipeline = (await db().pipeline.findFirst({ where: { tenantId: tid, type: 'Alquiler' } })) ?? (await db().pipeline.create({ data: { tenantId: tid, type: 'Alquiler', name: 'Alquileres' } }));
    const stage = (await db().pipelineStage.findFirst({ where: { pipelineId: pipeline.id } })) ?? (await db().pipelineStage.create({ data: { pipelineId: pipeline.id, name: 'Nuevo', sortOrder: 1 } }));
    const lead = await db().lead.create({ data: { tenantId: tid, personId: pid, pipelineId: pipeline.id, currentStageId: stage.id, source: 'WebInquiry' } });
    await db().leadInteraction.create({ data: { tenantId: tid, leadId: lead.id, type: 'Llamada' as never, notes: 'llamó' } });
    await db().leadVisit.create({ data: { tenantId: tid, leadId: lead.id, scheduledAt: new Date() } });

    await db().auditLog.create({ data: { tenantId: tid, action: 'UPDATE', entity: 'Person', entityId: pid, changes: { dni: { from: { $sealed: 'AAA' }, to: { $sealed: 'BBB' } }, email: 'beatriz@borrable.test' } } });
    return { pid, doc, photo, ticketId: ticket.id };
  }

  /** Una persona con una obligación de conservación: un asiento de la cuenta corriente del titular. */
  async function seedRetained() {
    const p = await person(tenantId, { firstName: 'Ramon', lastName: 'Retenido', email: 'ramon@retenido.test' });
    const pid = p.id as string;
    await upload(pid).expect(201);
    await upload(pid, 'ContratoFirmado').expect(201);
    await seedBankAccount(db() as never, pii, { tenantId, personId: pid, cbu: CBU, alias: 'ramon.alias', holder: 'Ramon Retenido' });
    await db().portalCredential.create({ data: { tenantId, personId: pid, loginEmail: `r-${pid}@retenido.test`, passwordHash: 'x' } });
    await db().ownerLedgerEntry.create({ data: { tenantId, personId: pid, date: new Date(), period: new Date(), type: 'Alquiler', amount: 1000, currency: 'ARS', description: 'Alquiler', sourceType: 'x', sourceId: 'y' } });
    await db().auditLog.create({ data: { tenantId, action: 'UPDATE', entity: 'Person', entityId: pid, changes: { phone: '+54 11 5555-0001' } } });
    return pid;
  }

  const snapshot = async (pid: string) => ({
    person: await db().person.findFirst({ where: { id: pid } }),
    docs: await db().personDocument.count({ where: { personId: pid } }),
    accounts: await db().personBankAccount.count({ where: { personId: pid } }),
    files: await db().storedFile.count({ where: { tenantId } }),
    credentials: await db().portalCredential.count({ where: { personId: pid } }),
    audits: await db().auditLog.count({ where: { tenantId } }),
    purges: await db().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } }),
  });

  beforeAll(async () => {
    ({ app, prisma } = await setupTestApp());
    await cleanDatabase(prisma);
    pii = app.get(PiiService);
    service = new ErasePersonService(prisma, testObjectStorage);
    const admin = await registerUser(app, { email: 'admin@borrado.test', password: PASSWORD, firstName: 'Ada', lastName: 'Borrado' });
    tenantId = admin.user.tenantId;
    adminId = admin.user.id;
    token = admin.accessToken;
    expect(admin.user.roles ?? [UserRole.Admin]).toBeDefined();
    await db().tenant.update({ where: { id: tenantId }, data: { slug: 'borrado-a' } });
    const other = await registerUser(app, { email: 'admin@borrado-b.test', password: PASSWORD, firstName: 'Beto', lastName: 'Otro' });
    otherTenantId = other.user.tenantId;
    otherToken = other.accessToken;
    await db().tenant.update({ where: { id: otherTenantId }, data: { slug: 'borrado-b' } });
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#808080' } }).jpeg().toBuffer();
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  it('CP-4650 — la simulación informa las filas por tabla, los objetos y el código sin escribir nada, y repetirla da el mismo informe', async () => {
    const { pid } = await seedFull();
    const before = await snapshot(pid);
    const report = await dry(pid);
    expect(report.persons).toEqual([{ id: pid, mode: 'full' }]);
    expect(rowsOf(report)).toEqual({
      'access_links:delete': 1,
      'audit_logs:anonymize': 1,
      'contact_consents:anonymize': 1,
      'contact_consents:delete': 1,
      'conversation_messages:delete': 1,
      'conversations:delete': 1,
      'inbound_messages:delete': 1,
      'inquilino_credentials:delete': 1,
      'lead_interactions:delete': 1,
      'lead_visits:delete': 1,
      'leads:delete': 1,
      'message_outbox:delete': 1,
      'person_bank_accounts:delete': 1,
      'person_documents:delete': 1,
      'person_role_assignments:delete': 1,
      'persons:delete': 1,
      'portal_invitations:delete': 1,
      'portal_refresh_tokens:delete': 1,
      'stored_files:delete': 3,
      'tenant_scores:delete': 1,
      'ticket_attachments:delete': 1,
      'ticket_comments:delete': 1,
    });
    expect(report.kept).toEqual([]);
    expect(report.objects).toEqual({ private: 3, public: 0 });
    expect(report.blockers).toEqual([]);
    expect(report.code).toBe(report.hash.slice(0, 16));
    expect(JSON.stringify(report)).not.toMatch(/Beatriz|Borrable|beatriz|30111222|0170099/);
    expect(await snapshot(pid)).toEqual(before);
    expect(await dry(pid)).toEqual(report);
  });

  it('CP-4651 — aplicar con el código borra la ficha y todo lo suyo, destruye las filas con la clave y los objetos (también la miniatura) y deja una fila Purge por archivo', async () => {
    const { pid, doc, photo } = await seedFull();
    const files = await db().storedFile.findMany({ where: { id: { in: [doc.fileId, photo.id, photo.thumbnailId as string] } } });
    expect(files).toHaveLength(3);
    for (const f of files) expect(testObjectStorage.objects.has(`private:${f.objectKey}`)).toBe(true);
    const report = await dry(pid);

    const out = await apply(pid, report.code, 'PED-2026-17');
    expect(out).toMatchObject({ kind: 'applied', orphans: [] });
    expect(await db().person.count({ where: { id: pid } })).toBe(0);
    for (const table of ['personDocument', 'personBankAccount', 'personRoleAssignment', 'portalCredential', 'portalRefreshToken', 'portalInvitation', 'accessLink', 'tenantScore', 'lead', 'conversation', 'inboundMessage', 'messageOutbox', 'ticketComment']) {
      expect(await (db() as never as Record<string, { count: (a: unknown) => Promise<number> }>)[table].count({ where: table === 'conversation' || table === 'ticketComment' ? { personId: pid } : { personId: pid } })).toBe(0);
    }
    expect(await db().storedFile.count({ where: { id: { in: files.map((f) => f.id) } } })).toBe(0);
    for (const f of files) expect(testObjectStorage.objects.has(`private:${f.objectKey}`)).toBe(false);
    const purges = await db().sensitiveAccessLog.findMany({ where: { action: 'Purge', subjectId: { in: files.map((f) => f.id) } } });
    expect(purges).toHaveLength(3);
    expect(purges[0]).toMatchObject({ actorType: 'Operator', outcome: 'Granted', tenantId });
    // El hash de la baja de comunicaciones reemplaza a la dirección y suelta a la persona; el alta se borra.
    const consents = await db().contactConsent.findMany({ where: { tenantId, status: 'OptOut' } });
    const hashed = consents.find((c) => c.address?.startsWith('sha256:'));
    expect(hashed).toMatchObject({ personId: null, note: null });
    expect(hashed?.address).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashed?.address).not.toContain('beatriz');
  });

  it('CP-4652 — la auditoría de la persona queda redactada y la fila de la supresión lleva el pedido y las cantidades, sin nombre ni documento', async () => {
    const { pid } = await seedFull();
    await db().auditLog.create({ data: { tenantId, action: 'UPDATE', entity: 'PersonBankAccount', entityId: (await db().personBankAccount.findFirstOrThrow({ where: { personId: pid } })).id, changes: { cbu: { $sealed: 'ZZZ' } } } });
    const report = await dry(pid);
    expect(rowsOf(report)['audit_logs:anonymize']).toBe(2);
    await apply(pid, report.code, 'PED-2026-18');
    const rows = await db().auditLog.findMany({ where: { tenantId, entityId: pid } });
    const erasure = rows.find((r) => (r.changes as Record<string, unknown>)?.operation === 'person.erasure');
    expect(erasure).toMatchObject({ action: 'DELETE', entity: 'Person' });
    expect(erasure?.changes).toMatchObject({ request: 'PED-2026-18', modes: { full: 1, retain: 0 }, objects: { private: 3, public: 0 } });
    expect(JSON.stringify(erasure?.changes)).not.toMatch(/Beatriz|beatriz|30111222/);
    for (const r of rows.filter((x) => x !== erasure)) expect(r.changes).toEqual({ redacted: true });
    expect(await db().auditLog.count({ where: { tenantId, entity: 'PersonBankAccount', changes: { equals: { redacted: true } } } })).toBeGreaterThanOrEqual(1);
  });

  it('CP-4653 — otra persona de la misma inmobiliaria y todo lo de otra inmobiliaria quedan intactos', async () => {
    const { pid } = await seedFull();
    const sibling = await seedFull();
    const foreign = await seedFull(otherTenantId, otherToken);
    const siblingBefore = await snapshot(sibling.pid);
    const foreignBefore = { docs: await db().personDocument.count({ where: { personId: foreign.pid } }), person: await db().person.findFirst({ where: { id: foreign.pid } }) };
    const report = await dry(pid);
    await apply(pid, report.code);
    const siblingAfter = await snapshot(sibling.pid);
    expect({ ...siblingAfter, files: undefined, audits: undefined, purges: undefined }).toEqual({ ...siblingBefore, files: undefined, audits: undefined, purges: undefined });
    expect(await db().storedFile.count({ where: { id: { in: [sibling.doc.fileId, sibling.photo.id, sibling.photo.thumbnailId as string] } } })).toBe(3);
    expect(await db().auditLog.count({ where: { entityId: sibling.pid, changes: { equals: { redacted: true } } } })).toBe(0);
    expect(await db().personDocument.count({ where: { personId: foreign.pid } })).toBe(foreignBefore.docs);
    expect(await db().person.findFirst({ where: { id: foreign.pid } })).toEqual(foreignBefore.person);
    // Pedirla con la inmobiliaria equivocada no encuentra a la persona.
    expect(await service.run({ tenantSlug: 'borrado-b', personId: sibling.pid, apply: false })).toEqual({ kind: 'not-found' });
  });

  it('CP-4654 — con obligaciones de conservación la ficha queda con el nombre y el documento de lo conservado, sin contacto ni índices, eliminada, y lo fiscal intacto', async () => {
    const pid = await seedRetained();
    const report = await dry(pid);
    expect(report.persons).toEqual([{ id: pid, mode: 'retain' }]);
    expect(report.kept).toEqual([{ table: 'owner_ledger_entries', count: 1, reason: 'cuenta corriente del titular (obligación fiscal)' }]);
    const rows = rowsOf(report);
    expect(rows['persons:anonymize']).toBe(1);
    expect(rows['persons:delete']).toBeUndefined();
    expect(rows['person_documents:delete']).toBe(1);
    expect(rows['stored_files:delete']).toBe(1);
    expect(rows['person_bank_accounts:delete']).toBe(1);
    expect(rows['inquilino_credentials:delete']).toBe(1);
    expect(report.objects.private).toBe(1);

    await apply(pid, report.code);
    const kept = await db().person.findUniqueOrThrow({ where: { id: pid } });
    expect(kept).toMatchObject({ firstName: 'Ramon', lastName: 'Retenido', dni: DNI, email: null, phone: null, phone2: null, address: null, notes: null, isActive: false });
    expect(kept.deletedAt).not.toBeNull();
    const idx = await db().$queryRaw<{ cuitBidx: string | null; dniBidx: string | null; cuilDniBidx: string | null; dniEnc: Buffer | null }[]>`
      SELECT "cuitBidx", "dniBidx", "cuilDniBidx", "dniEnc" FROM persons WHERE id = ${pid}`;
    expect(idx[0]).toMatchObject({ cuitBidx: null, dniBidx: null, cuilDniBidx: null });
    expect(idx[0].dniEnc).not.toBeNull();
    expect(await db().ownerLedgerEntry.count({ where: { personId: pid } })).toBe(1);
    // Se conserva el documento del legajo del contrato (contrato firmado), no el resto.
    const docs = await db().personDocument.findMany({ where: { personId: pid } });
    expect(docs.map((d) => d.kind)).toEqual(['ContratoFirmado']);
    expect(await db().storedFile.count({ where: { id: docs[0].fileId as string } })).toBe(1);
    expect(await db().portalCredential.count({ where: { personId: pid } })).toBe(0);
    expect(await db().personBankAccount.count({ where: { personId: pid } })).toBe(0);
    expect(await db().auditLog.count({ where: { entityId: pid, entity: 'Person', changes: { equals: { redacted: true } } } })).toBe(1);
  });

  it('CP-4655 — sin código no se aplica nada, y con uno que no es el del informe tampoco: la persona queda como estaba', async () => {
    const { pid } = await seedFull();
    const before = await snapshot(pid);
    const missing = await apply(pid, null);
    expect(missing.kind).toBe('confirm-missing');
    const wrong = await apply(pid, '0123456789abcdef');
    expect(wrong.kind).toBe('confirm-mismatch');
    expect(await snapshot(pid)).toEqual(before);
    expect((await dry(pid)).code).toBe((missing as { report: ErasureReport }).report.code);
  });

  it('CP-4656 — si algo cambió desde la simulación el código ya no coincide y no se aplica nada', async () => {
    const { pid } = await seedFull();
    const first = await dry(pid);
    await upload(pid, 'Pasaporte').expect(201);
    const out = await apply(pid, first.code);
    expect(out.kind).toBe('confirm-mismatch');
    expect(await db().person.count({ where: { id: pid } })).toBe(1);
    expect((await dry(pid)).code).not.toBe(first.code);
  });

  it('CP-4657 — una segunda ejecución no cambia nada: la persona figura como ya suprimida', async () => {
    const { pid } = await seedFull();
    const report = await dry(pid);
    await apply(pid, report.code);
    const audits = await db().auditLog.count({ where: { tenantId } });
    const purges = await db().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } });
    const again = await apply(pid, report.code);
    expect(again.kind).toBe('already');
    expect((await run(pid)).kind).toBe('already');
    expect(await db().auditLog.count({ where: { tenantId } })).toBe(audits);
    expect(await db().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } })).toBe(purges);
  });

  it('CP-4658 — las fichas unidas a la persona se suprimen con ella, cada una según sus obligaciones, y una ficha ya unida no se puede pedir', async () => {
    const survivor = await person(tenantId, { firstName: 'Sara', lastName: 'Vigente', dni: null });
    const dup = await person(tenantId, { firstName: 'Sara', lastName: 'Duplicada', dni: null, mergedIntoId: survivor.id, deletedAt: new Date(), isActive: false });
    await upload(dup.id as string).expect((res) => expect([201, 404, 409]).toContain(res.status));
    await db().ownerLedgerEntry.create({ data: { tenantId, personId: survivor.id as string, date: new Date(), period: new Date(), type: 'Alquiler', amount: 5, currency: 'ARS', description: 'A', sourceType: 'x', sourceId: 'y' } });
    const merged = await run(dup.id as string);
    expect(merged).toEqual({ kind: 'merged', into: survivor.id });
    const report = await dry(survivor.id as string);
    expect(report.persons.map((p) => p.mode).sort()).toEqual(['full', 'retain']);
    await apply(survivor.id as string, report.code);
    expect(await db().person.count({ where: { id: dup.id as string } })).toBe(0);
    expect(await db().person.count({ where: { id: survivor.id as string } })).toBe(1);
  });

  it('CP-4659 — un archivo del original en claro anterior al almacén cifrado impide aplicar', async () => {
    const p = await person();
    const pid = p.id as string;
    await db().personDocument.create({ data: { tenantId, personId: pid, fileName: 'dni.jpg', url: 'https://x.test/dni.jpg', mimeType: 'image/jpeg' } });
    const report = await dry(pid);
    expect(report.blockers).toHaveLength(1);
    const out = await apply(pid, report.code);
    expect(out.kind).toBe('blocked');
    expect(await db().person.count({ where: { id: pid } })).toBe(1);
  });

  it('CP-4660 — si un objeto no se puede borrar del almacenamiento la fila con su clave ya se destruyó y se informa el objeto pendiente', async () => {
    const { pid, doc } = await seedFull();
    const report = await dry(pid);
    const spy = jest.spyOn(testObjectStorage, 'delete').mockRejectedValueOnce(new Error('proveedor caído'));
    const out = await apply(pid, report.code);
    spy.mockRestore();
    expect(out.kind).toBe('applied');
    expect((out as { orphans: string[] }).orphans).toHaveLength(1);
    expect(await db().storedFile.count({ where: { id: doc.fileId } })).toBe(0);
    expect(await db().person.count({ where: { id: pid } })).toBe(0);
  });

  it('CP-4661 — si un archivo de la persona tiene copia en el bucket público, la copia también se borra', async () => {
    const { pid, photo, ticketId } = await seedFull();
    const row = await db().storedFile.findUniqueOrThrow({ where: { id: photo.id } });
    const ticket = await db().ticket.findUniqueOrThrow({ where: { id: ticketId } });
    const publicKey = `m/${randomUUID()}.jpg`;
    await db().storedFile.update({ where: { id: row.id }, data: { publicKey, publishedAt: new Date(), purpose: 'PropertyPhoto', ownerType: 'Property', ownerId: ticket.propertyId } });
    await testObjectStorage.put('public', publicKey, jpeg, { contentType: 'image/jpeg' });
    const report = await dry(pid);
    expect(report.objects).toEqual({ private: 3, public: 1 });
    await apply(pid, report.code);
    expect(testObjectStorage.objects.has(`public:${publicKey}`)).toBe(false);
  });

  it('CP-4662 — el acceso al portal queda revocado: sin credencial, sesiones, invitaciones ni enlaces', async () => {
    const { pid } = await seedFull();
    const report = await dry(pid);
    await apply(pid, report.code);
    expect(await db().portalCredential.count({ where: { personId: pid } })).toBe(0);
    expect(await db().portalRefreshToken.count({ where: { personId: pid } })).toBe(0);
    expect(await db().portalInvitation.count({ where: { personId: pid } })).toBe(0);
    expect(await db().accessLink.count({ where: { personId: pid } })).toBe(0);
  });

  it('CP-4663 — el comando imprime el informe con el código, rechaza la ejecución sin código con salida 2 y aplica con él con salida 0', async () => {
    const { pid } = await seedFull();
    const text: string[] = [];
    const exec = (args: string[]) => runErasePersonCommand(service, args, (t) => text.push(t));
    expect(await exec(['--tenant', 'borrado-a', '--person', pid, '--dry-run'])).toBe(0);
    const code = /Código de confirmación: ([0-9a-f]{16})/.exec(text.join(''))?.[1] ?? '';
    expect(code).toHaveLength(16);
    expect(text.join('')).toContain('Simulación de supresión');
    text.length = 0;
    expect(await exec(['--tenant', 'borrado-a', '--person', pid, '--apply'])).toBe(2);
    expect(await exec(['--tenant', 'borrado-a', '--person', pid, '--apply', '--confirm', 'abc'])).toBe(1);
    expect(await db().person.count({ where: { id: pid } })).toBe(1);
    expect(await exec(['--tenant', 'borrado-a', '--person', pid, '--apply', '--confirm', code, '--request', 'PED-9'])).toBe(0);
    expect(await db().person.count({ where: { id: pid } })).toBe(0);
    expect(text.join('')).toContain('Supresión aplicada');
    expect(await exec(['--tenant', 'borrado-a', '--person', pid, '--apply', '--confirm', code])).toBe(0);
  });

  it('CP-4664 — toda clave foránea restrictiva hacia personas está cubierta por el procedimiento: una tabla nueva sin tratar rompe esta prueba', async () => {
    const fks = await db().$queryRaw<{ t: string }[]>`
      SELECT DISTINCT c.conrelid::regclass::text AS t FROM pg_constraint c
      WHERE c.confrelid = 'persons'::regclass AND c.contype = 'f' AND c.confdeltype IN ('r', 'a')`;
    const handled = new Set([
      // se borran siempre o sin obligaciones (erase-person.ts)
      'access_links', 'inquilino_credentials', 'leads', 'person_bank_accounts', 'person_documents', 'person_role_assignments',
      'portal_invitations', 'portal_refresh_tokens', 'powers_of_attorney', 'property_ownerships', 'provider_profiles', 'tenant_scores', 'ticket_quotes',
      // sostienen una obligación de conservación: la persona pasa al modo con obligaciones
      'arca_issuers', 'compensations', 'contract_deposits', 'contract_lessors', 'contract_persons', 'fees', 'financial_accounts',
      'lessor_invoice_jobs', 'owner_ledger_entries', 'owner_rendiciones', 'owner_statements', 'sales_parties', 'staff_commissions',
    ]);
    expect(fks.map((r) => r.t).filter((t) => !handled.has(t))).toEqual([]);
  });
});
