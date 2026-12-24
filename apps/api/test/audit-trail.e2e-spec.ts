import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
} from './helpers/test-utils';
import { PrismaService } from '../src/common/prisma/prisma.service';

describe('Audit Trail (e2e)', () => {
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

  it('Mutations create audit trail entries with correct metadata', async () => {
    // Register admin
    const admin = await registerUser(app, {
      email: 'admin@audit-test.com',
      password: 'Password123!',
      firstName: 'Audit',
      lastName: 'Admin',
    });

    // Invite a user (mutation that should be audited)
    await request(app.getHttpServer())
      .post('/api/users/invite')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: 'invited@audit-test.com', role: 'Lectura' })
      .expect(201);

    // Update tenant branding (another audited mutation)
    await request(app.getHttpServer())
      .patch(`/api/tenants/${admin.user.tenantId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ brandPrimary: '#3366ff' })
      .expect(200);

    // Small delay to let fire-and-forget audit writes complete
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Query audit logs
    const auditRes = await request(app.getHttpServer())
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const items = auditRes.body.items;
    expect(items.length).toBeGreaterThanOrEqual(2);

    // Find the user invitation audit entry
    const inviteEntry = items.find(
      (entry: any) => entry.entity === 'User' && entry.action === 'CREATE',
    );
    expect(inviteEntry).toBeDefined();
    expect(inviteEntry.userId).toBe(admin.user.id);
    expect(inviteEntry.changes).toBeDefined();
    expect(inviteEntry.changes.email).toBe('invited@audit-test.com');

    // Find the tenant update audit entry
    const tenantEntry = items.find(
      (entry: any) => entry.entity === 'Tenant' && entry.action === 'UPDATE',
    );
    expect(tenantEntry).toBeDefined();
    expect(tenantEntry.userId).toBe(admin.user.id);
    expect(tenantEntry.changes.brandPrimary).toBe('#3366ff');
  });

  it('Audit logs are filtered by tenant', async () => {
    const t1Admin = await registerUser(app, {
      email: 'admin1@audit-iso.com',
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'One',
    });

    const t2Admin = await registerUser(app, {
      email: 'admin2@audit-iso.com',
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Two',
    });

    // T1 invites a user
    await request(app.getHttpServer())
      .post('/api/users/invite')
      .set('Authorization', `Bearer ${t1Admin.accessToken}`)
      .send({ email: 'invited@t1.com', role: 'Lectura' })
      .expect(201);

    await new Promise((resolve) => setTimeout(resolve, 200));

    // T2 queries audit logs — should see only their own
    const t2AuditRes = await request(app.getHttpServer())
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${t2Admin.accessToken}`)
      .expect(200);

    // T2 should NOT see T1's invitation audit entry
    const t1Entries = t2AuditRes.body.items.filter(
      (entry: any) => entry.changes?.email === 'invited@t1.com',
    );
    expect(t1Entries).toHaveLength(0);
  });

  it('Audit log supports entity filter', async () => {
    const admin = await registerUser(app, {
      email: 'admin@filter-test.com',
      password: 'Password123!',
      firstName: 'Filter',
      lastName: 'Admin',
    });

    // Create some mutations
    await request(app.getHttpServer())
      .post('/api/users/invite')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: 'filteruser@test.com', role: 'Ventas' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/tenants/${admin.user.tenantId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Updated Name' })
      .expect(200);

    await new Promise((resolve) => setTimeout(resolve, 200));

    // Filter by entity=Tenant
    const tenantLogs = await request(app.getHttpServer())
      .get('/api/audit-logs?entity=Tenant')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    for (const item of tenantLogs.body.items) {
      expect(item.entity).toBe('Tenant');
    }
  });

  it('CP-1626 — la entidad sale del mapa de rutas y el filtro encuentra también los registros con el nombre viejo', async () => {
    const admin = await registerUser(app, {
      email: 'admin@entity-names.test',
      password: 'Password123!',
      firstName: 'Nombres',
      lastName: 'Admin',
    });
    const tenantId = admin.user.tenantId as string;
    const auth = { Authorization: `Bearer ${admin.accessToken}` };

    const created = await request(app.getHttpServer())
      .post('/api/properties')
      .set(auth)
      .send({ title: 'Unidad de prueba', type: 'Departamento' })
      .expect(201);
    // La fila genérica se escribe después de responder: se reintenta con tope en lugar de esperar un tiempo fijo.
    let rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, action: 'CREATE' } });
    for (let attempt = 0; attempt < 40 && !rows.some((r) => r.entity === 'Property'); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, action: 'CREATE' } });
    }
    expect(rows.map((r) => r.entity)).toContain('Property');
    expect(rows.map((r) => r.entity)).not.toContain('Propertie');
    expect(rows.find((r) => r.entity === 'Property')?.entityId).toBe(created.body.id);

    // Un registro anterior al mapa conserva su nombre y el filtro por el nombre nuevo lo encuentra.
    await prisma.baseClient.auditLog.create({
      data: { tenantId, userId: admin.user.id, action: 'UPDATE', entity: 'Propertie', entityId: created.body.id },
    });
    const byNew = await request(app.getHttpServer()).get('/api/audit-logs?entity=Property').set(auth).expect(200);
    expect(byNew.body.items.map((i: any) => i.entity).sort()).toEqual(['Propertie', 'Property']);
    const byOld = await request(app.getHttpServer()).get('/api/audit-logs?entity=Propertie').set(auth).expect(200);
    expect(byOld.body.total).toBe(2);
    const other = await request(app.getHttpServer()).get('/api/audit-logs?entity=Person').set(auth).expect(200);
    expect(other.body.total).toBe(0);

    // Varias entidades a la vez (`entity=a&entity=b`) traen la suma; una acción inválida entre varias es un 400.
    const list = await request(app.getHttpServer()).get('/api/audit-logs?entity=Person&entity=Property').set(auth).expect(200);
    expect(list.body.total).toBe(2);
    const bad = await request(app.getHttpServer()).get('/api/audit-logs?action=CREATE,NADA').set(auth).expect(400);
    expect(bad.body.error).toBe('VALIDATION_ERROR');
  });

  it('CP-1627 — los DELETE de colecciones anidadas registran al hijo y no dan por borrado al padre', async () => {
    const admin = await registerUser(app, {
      email: 'admin@nested.test',
      password: 'Password123!',
      firstName: 'Anidadas',
      lastName: 'Admin',
    });
    const tenantId = admin.user.tenantId as string;
    const auth = { Authorization: `Bearer ${admin.accessToken}` };
    const person = (await request(app.getHttpServer()).post('/api/persons').set(auth).send({ firstName: 'Ana', lastName: 'Prueba' }).expect(201)).body;
    const account = (
      await request(app.getHttpServer())
        .post(`/api/persons/${person.id}/bank-accounts`)
        .set(auth)
        .send({ currency: 'ARS', bankName: 'Banco Ficticio', cbu: '0000000000000000000001' })
        .expect(201)
    ).body;
    await request(app.getHttpServer()).delete(`/api/persons/${person.id}/bank-accounts/${account.id}`).set(auth).expect(200);

    let rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, action: 'DELETE' } });
    for (let attempt = 0; attempt < 40 && rows.length === 0; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, action: 'DELETE' } });
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'PersonBankAccount', entityId: account.id });
    expect(rows[0].changes).toMatchObject({
      route: '/api/persons/:id/bank-accounts/:accountId',
      parent: { entity: 'Person', id: person.id },
    });
    expect(await prisma.baseClient.auditLog.count({ where: { tenantId, entity: 'Person', entityId: person.id, action: 'DELETE' } })).toBe(0);
  });

  it('Passwords are redacted in audit log changes', async () => {
    const admin = await registerUser(app, {
      email: 'admin@redact-test.com',
      password: 'SuperSecret123!',
      firstName: 'Redact',
      lastName: 'Admin',
    });

    // Invite and accept to trigger a mutation with password in body
    const inviteRes = await request(app.getHttpServer())
      .post('/api/users/invite')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: 'redactuser@test.com', role: 'Lectura' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/users/accept-invitation')
      .send({
        token: inviteRes.body.token,
        password: 'ShouldBeRedacted!',
        firstName: 'Redact',
        lastName: 'User',
      })
      .expect(201);

    await new Promise((resolve) => setTimeout(resolve, 200));

    // Check audit logs for the accept-invitation entry
    const auditRes = await request(app.getHttpServer())
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    // Find the accept-invitation entry (it's a POST to /users/accept-invitation)
    const acceptEntry = auditRes.body.items.find(
      (entry: any) => entry.changes?.password !== undefined,
    );

    // If the accept-invitation endpoint is @Public and no tenant context,
    // the audit interceptor skips it. That's correct behavior.
    // Otherwise, if found, password should be redacted.
    if (acceptEntry) {
      expect(acceptEntry.changes.password).toBe('[REDACTED]');
    }
  });
});
