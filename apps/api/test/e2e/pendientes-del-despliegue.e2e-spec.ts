import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createPortalInvitation, portalSetPassword, portalSessionTokens } from '../helpers/test-utils';
import { hashRefreshToken } from '../../src/common/auth/refresh-token-hash';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { hashToken } from '../../src/common/auth/one-time-token';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';

/**
 * Lo que apareció al desplegar la demostración (CP-2985 a CP-2999): invitaciones y enlaces de un solo uso que
 * vencen al emitir o aceptar otro, la baja de una persona de un contrato ya cerrado y el código del envío programado
 * de un estado de cuenta sin locador.
 */
describe('Pendientes del despliegue (e2e)', () => {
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
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const setPassword = (token: string, password: string) => http().post('/api/portal/auth/set-password').send({ token, password });
  const portalLogin = (email: string, password: string) => http().post('/api/portal/auth/login').send({ email, password });
  /** Un enlace abierto de contraseña nueva del portal de la persona (lo que emite el pedido público): devuelve su token. */
  async function resetLink(tenantId: string, personId: string, email: string) {
    const token = randomUUID();
    await prisma.baseClient.accessLink.create({
      data: { tenantId, personId, purpose: 'PortalPasswordReset', email, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    return token;
  }

  async function agency(prefix: string) {
    const admin = await registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Admin', lastName: prefix });
    const auth = bearer(admin.accessToken);
    let seq = 0;
    const mkPerson = async (firstName: string, role: PersonRole) => {
      const person = (await http().post('/api/persons').set(auth).send({ firstName, lastName: 'Prueba', email: `${prefix}-${++seq}@pendientes.test` }).expect(201)).body;
      await http().post(`/api/persons/${person.id}/roles`).set(auth).send({ role }).expect(201);
      return person;
    };
    return { admin, auth, tenantId: admin.user.tenantId as string, mkPerson };
  }
  type Agency = Awaited<ReturnType<typeof agency>>;

  // ─── Invitaciones y enlaces de un solo uso ───

  describe('invitaciones al portal', () => {
    it('CP-2985 — invitar de nuevo reutiliza la invitación abierta de esa persona rotando el token: el anterior ya no define la contraseña', async () => {
      const a = await agency('inv-nueva');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const first = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      const second = await createPortalInvitation(app, a.admin.accessToken, tenant.id);

      expect(second.id).toBe(first.id);
      const old = await setPassword(first.token, 'PrimeraClave1!').expect(400);
      expect(old.body.error).toBe('ACCESS_LINK_INVALID');
      await portalSetPassword(app, second.token, 'SegundaClave1!');
    });

    it('CP-2986 — el caso del despliegue: aceptar una invitación deja sin efecto los demás enlaces abiertos de la persona en la misma transacción, y el anterior no cambia la contraseña', async () => {
      const a = await agency('inv-acepta');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const second = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      // Otro enlace abierto de la misma persona (un restablecimiento pedido a la par).
      const other = await resetLink(a.tenantId, tenant.id, tenant.email);

      await portalSetPassword(app, second.token, 'SegundaClave1!');
      const old = await setPassword(other, 'OtraClave1!').expect(400);
      expect(old.body.error).toBe('ACCESS_LINK_INVALID');
      await portalLogin(tenant.email, 'SegundaClave1!').expect(200);
      await portalLogin(tenant.email, 'OtraClave1!').expect(401);
      // Una invitación usada no se vuelve a usar.
      expect((await setPassword(second.token, 'TerceraClave1!').expect(400)).body.error).toBe('ACCESS_LINK_USED');
    });

    it('CP-2987 — definir la contraseña con una invitación nueva cierra las sesiones abiertas con la anterior', async () => {
      const a = await agency('inv-sesiones');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const first = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      const session = await portalSetPassword(app, first.token, 'PrimeraClave1!');
      const again = await resetLink(a.tenantId, tenant.id, tenant.email);
      await portalSetPassword(app, again, 'SegundaClave1!');
      const old = await prisma.baseClient.portalRefreshToken.findUniqueOrThrow({ where: { token: hashRefreshToken(session.tokens.refreshToken) } });
      expect(old.isRevoked).toBe(true);
      // Solo queda viva la sesión que abrió la contraseña nueva.
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: tenant.id, isRevoked: false } })).toBe(1);
    });
  });

  describe('sesiones del portal revocadas en bloque', () => {
    it('CP-3005 — R5: un token robado que se presenta dentro de la ventana de gracia después de definir una contraseña nueva recibe 401 y no la sesión nueva, que sigue siendo solo de la persona', async () => {
      const a = await agency('robado');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const first = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      const stolen = (await portalSetPassword(app, first.token, 'PrimeraClave1!')).tokens.refreshToken;
      // La persona rota su sesión una vez (el token robado queda rotado, no vencido) y después define otra contraseña.
      const rotated = portalSessionTokens(await http().post('/api/portal/auth/refresh').send({ refreshToken: stolen }).expect(200)).refreshToken;
      const again = await resetLink(a.tenantId, tenant.id, tenant.email);
      const victim = await portalSetPassword(app, again, 'SegundaClave1!');

      for (const token of [stolen, rotated]) {
        const res = await http().post('/api/portal/auth/refresh').send({ refreshToken: token }).expect(401);
        expect(res.body.refreshToken).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain(victim.tokens.refreshToken);
      }
      // La sesión nueva sigue viva y es la única.
      await http().post('/api/portal/auth/refresh').send({ refreshToken: victim.tokens.refreshToken }).expect(200);
      expect(await prisma.baseClient.portalRefreshToken.count({ where: { personId: tenant.id, isRevoked: false } })).toBe(1);
    });

    it('CP-3005 — una rotación normal conserva la gracia: dos pestañas que refrescan con el mismo token reciben la misma sesión', async () => {
      const a = await agency('gracia');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const inv = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      const token = (await portalSetPassword(app, inv.token, 'PrimeraClave1!')).tokens.refreshToken;
      const one = portalSessionTokens(await http().post('/api/portal/auth/refresh').send({ refreshToken: token }).expect(200));
      // La segunda pestaña recibe un par propio (el del sucesor solo existe hasheado) y las dos sesiones sirven.
      const two = portalSessionTokens(await http().post('/api/portal/auth/refresh').send({ refreshToken: token }).expect(200));
      expect(two.refreshToken).not.toBe(one.refreshToken);
      await http().post('/api/portal/auth/refresh').send({ refreshToken: two.refreshToken }).expect(200);
    });
  });

  describe('aceptaciones simultáneas', () => {
    it('CP-3006 — dos enlaces del portal de la misma persona aceptados a la vez se turnan: el segundo espera el bloqueo de la persona antes de tocar ningún enlace y responde ACCESS_LINK_INVALID, sin interbloqueo', async () => {
      // Qué prueba: otra transacción hace lo que haría la aceptación de B (toma la persona, reclama B y deja sin efecto
      // los demás enlaces) y la retiene. La aceptación de A tiene que esperar en la persona SIN haber tocado su enlace:
      // mientras espera, la fila de A se puede bloquear sin esperar (NOWAIT). Si cada una reclamara su enlace primero, A ya
      // lo tendría tomado y las dos terminarían en interbloqueo.
      const a = await agency('simultaneas');
      const tenant = await a.mkPerson('Inquilina', PersonRole.Inquilino);
      const invA = await createPortalInvitation(app, a.admin.accessToken, tenant.id);
      const tokenB = randomUUID();
      const invB = await prisma.baseClient.accessLink.create({
        data: { tenantId: a.tenantId, personId: tenant.id, purpose: 'PortalPasswordReset', email: tenant.email, tokenHash: hashToken(tokenB), expiresAt: new Date(Date.now() + 3_600_000) },
      });
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const gotLock = new Promise<void>((resolve) => (locked = resolve));
      let rowAFree = false;
      const holder = prisma.baseClient.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM persons WHERE id = ${tenant.id} FOR SHARE`;
          await tx.accessLink.update({ where: { id: invB.id }, data: { usedAt: new Date() } });
          locked();
          await released;
          try {
            await tx.$queryRaw`SELECT id FROM access_links WHERE id = ${invA.id} FOR UPDATE NOWAIT`;
            rowAFree = true;
          } catch {
            rowAFree = false;
          }
          if (rowAFree) await tx.accessLink.update({ where: { id: invA.id }, data: { revokedAt: new Date() } });
        },
        { timeout: 60_000, maxWait: 30_000 },
      );
      await gotLock;
      const pending = setPassword(invA.token, 'ClaveA1234!').then((r) => r);
      await new Promise((r) => setTimeout(r, 900));
      release();
      await holder;
      const resA = await pending;
      expect(rowAFree).toBe(true);
      expect(resA.status).toBe(400);
      expect(resA.body.error).toBe('ACCESS_LINK_INVALID');
    });

    it('CP-3007 — dos invitaciones del equipo al mismo correo aceptadas a la vez: una crea la cuenta y la otra responde ACCESS_LINK_EXPIRED o EMAIL_IN_USE, nunca un error de bloqueo', async () => {
      const a = await agency('equipo-simultaneo-a');
      const b = await agency('equipo-simultaneo-b');
      const email = 'doble-aceptacion@pendientes.test';
      const fromA = await http().post('/api/users/invite').set(a.auth).send({ email, role: 'Ventas' }).expect(201);
      const fromB = await http().post('/api/users/invite').set(b.auth).send({ email, role: 'Ventas' }).expect(201);
      const body = { password: 'ClaveNueva123', firstName: 'Doble', lastName: 'Aceptación' };
      const results = await Promise.all([
        http().post('/api/users/accept-invitation').send({ ...body, token: fromA.body.token }),
        http().post('/api/users/accept-invitation').send({ ...body, token: fromB.body.token }),
      ]);
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((st) => st === 201)).toHaveLength(1);
      const failed = results.find((r) => r.status !== 201)!;
      expect([400, 409]).toContain(failed.status);
      expect(['ACCESS_LINK_EXPIRED', 'EMAIL_IN_USE']).toContain(failed.body.error);
      expect(await prisma.baseClient.user.count({ where: { email } })).toBe(1);
    });
  });

  describe('enlaces de contraseña e invitaciones del equipo', () => {
    it('CP-2988 — usar un enlace para elegir contraseña vence los demás enlaces pendientes de esa persona', async () => {
      const a = await agency('reset');
      const link = await http().post(`/api/users/${a.admin.user.id}/password-reset-link`).set(a.auth).expect(201);
      // Otro enlace pendiente a la par (dos pedidos simultáneos dejaban dos vivos).
      const parallel = randomUUID();
      await prisma.baseClient.passwordResetToken.create({
        data: { tenantId: a.tenantId, userId: a.admin.user.id, tokenHash: hashToken(parallel), expiresAt: new Date(Date.now() + 3_600_000) },
      });
      await http().post('/api/auth/password-reset/confirm').send({ token: link.body.token, newPassword: 'ClaveNueva123' }).expect(204);
      const res = await http().post('/api/auth/password-reset/confirm').send({ token: parallel, newPassword: 'ClaveOtra123' }).expect(400);
      expect(res.body.error).toBe('PASSWORD_RESET_USED');
      await http().post('/api/auth/login').send({ email: a.admin.user.email, password: 'ClaveNueva123' }).expect(200);
    });

    it('CP-2989 — aceptar la invitación de un correo no vence las de otra inmobiliaria: al activarla, el correo ocupado responde 409 y el listado no revela nada', async () => {
      const a = await agency('inv-equipo-a');
      const b = await agency('inv-equipo-b');
      const email = 'nueva-integrante@pendientes.test';
      const fromA = await http().post('/api/users/invite').set(a.auth).send({ email, role: 'Ventas' }).expect(201);
      const fromB = await http().post('/api/users/invite').set(b.auth).send({ email, role: 'Gerente' }).expect(201);
      const body = { password: 'ClaveNueva123', firstName: 'Nueva', lastName: 'Integrante' };
      await http().post('/api/users/accept-invitation').send({ ...body, token: fromA.body.token }).expect(201);
      const team = (await http().get('/api/users').set(b.auth).expect(200)).body;
      const list = Array.isArray(team) ? team : (team.items ?? team.members ?? []);
      // CP-3008 / CP-4030 / CP-4129: la otra inmobiliaria no ve ningún cambio por una cuenta ajena.
      expect(list.find((m: any) => m.id === fromB.body.id)).toMatchObject({ invitationExpired: false, invitationExpiredReason: null });
      const other = await http().post('/api/users/accept-invitation').send({ ...body, token: fromB.body.token }).expect(409);
      expect(other.body.error).toBe('EMAIL_IN_USE');
      const row = await prisma.baseClient.accessLink.findUniqueOrThrow({ where: { id: fromB.body.id } });
      expect(row.usedAt).toBeNull();
    });
  });

  // ─── Baja de una persona de un contrato cerrado ───

  describe('baja de una persona de un contrato cerrado', () => {
    async function closedContract(a: Agency, prefix: string) {
      const property = (
        await http()
          .post('/api/properties')
          .set(a.auth)
          .send({ title: `Depto ${prefix}`, type: PropertyType.Departamento, street: 'Calle Falsa', number: '123', city: 'Córdoba', province: 'Córdoba', area: 50, rooms: 2, bedrooms: 1, bathrooms: 1, price: 100000, currency: 'ARS' })
          .expect(201)
      ).body;
      const owner = await a.mkPerson('Locador', PersonRole.Propietario);
      const tenant = await a.mkPerson('Inquilino', PersonRole.Inquilino);
      const contract = (
        await http()
          .post('/api/contracts')
          .set(a.auth)
          .send({
            propertyId: property.id,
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
              { personId: owner.id, role: PersonRole.Propietario },
              { personId: tenant.id, role: PersonRole.Inquilino },
            ],
            guarantees: [],
          })
          .expect(201)
      ).body;
      await http().post(`/api/contracts/${contract.id}/handover`).set(a.auth).send({ deliveredAt: '2026-11-15' }).expect(201);
      return { property, owner, tenant, contract };
    }
    const remove = (a: Agency, personId: string) => http().delete(`/api/persons/${personId}`).set(a.auth);

    it('CP-2990 — el inquilino y el locador de un Vencido cerrado por la entrega, sin nada pendiente, se eliminan; el contrato los sigue mostrando como eliminados', async () => {
      const a = await agency('baja-cerrado');
      const { tenant, owner, contract, property } = await closedContract(a, 'cerrado');
      await remove(a, tenant.id).expect(200);
      await remove(a, owner.id).expect(200);
      const detail = (await http().get(`/api/contracts/${contract.id}`).set(a.auth).expect(200)).body;
      expect(detail.persons.find((p: any) => p.personId === tenant.id).person.deletedAt).not.toBeNull();
      expect(detail.lessors.find((l: any) => l.personId === owner.id).person.deletedAt).not.toBeNull();
      // La propiedad de un contrato cerrado por entrega tampoco queda bloqueada.
      await http().delete(`/api/properties/${property.id}`).set(a.auth).expect(200);
    });

    it('CP-2991 — un Vencido sin decisión (sigue activo y sin fecha de cierre) bloquea la baja', async () => {
      const a = await agency('baja-sin-decision');
      const { tenant, contract } = await closedContract(a, 'sin-decision');
      await prisma.baseClient.contract.update({ where: { id: contract.id }, data: { isActive: true, closedAt: null } });
      const res = await remove(a, tenant.id).expect(409);
      expect(res.body.error).toBe('PERSON_HAS_OPEN_CONTRACTS');
    });

    it('CP-2992 — con una liquidación impaga del contrato cerrado, la baja del inquilino se rechaza', async () => {
      const a = await agency('baja-impaga');
      const { tenant, contract } = await closedContract(a, 'impaga');
      await prisma.baseClient.liquidacion.create({
        data: { tenantId: a.tenantId, contractId: contract.id, period: new Date('2026-11-01'), dueDate: new Date('2026-11-10'), subtotal: '45000', total: '45000', status: 'Enviada', sentAt: new Date() },
      });
      expect((await remove(a, tenant.id).expect(409)).body.error).toBe('PERSON_HAS_UNPAID_LIQUIDACIONES');
    });

    it('CP-2993 — con el depósito sin devolver, la baja del inquilino se rechaza; devuelto, se elimina', async () => {
      const a = await agency('baja-deposito');
      const { tenant, contract } = await closedContract(a, 'deposito');
      const deposit = await prisma.baseClient.contractDeposit.create({
        data: { tenantId: a.tenantId, contractId: contract.id, amount: '90000', currency: 'ARS', heldBy: 'Inmobiliaria', refundRule: 'MismaMoneda', status: 'Cobrado' },
      });
      const res = await remove(a, tenant.id).expect(409);
      expect(res.body.error).toBe('PERSON_HAS_PENDING_DEPOSIT');
      expect(res.body.items).toEqual([expect.objectContaining({ entity: 'ContractDeposit', id: deposit.id, href: `/contracts/${contract.id}` })]);
      await prisma.baseClient.contractDeposit.update({ where: { id: deposit.id }, data: { status: 'Devuelto', refundedAt: new Date('2026-11-20'), refundedAmount: '90000' } });
      await remove(a, tenant.id).expect(200);
    });

    it('CP-2994 — con llaves en su poder o saldo en su cuenta corriente, la baja se rechaza', async () => {
      const a = await agency('baja-llaves');
      const { tenant, owner, contract, property } = await closedContract(a, 'llaves');
      await prisma.baseClient.keySet.create({ data: { tenantId: a.tenantId, propertyId: property.id, label: 'Juego 1', holder: 'Inquilino', holderPersonId: tenant.id } });
      expect((await remove(a, tenant.id).expect(409)).body.error).toBe('PERSON_HOLDS_KEYS');
      await prisma.baseClient.ownerLedgerEntry.create({
        data: { tenantId: a.tenantId, personId: owner.id, contractId: contract.id, date: new Date('2026-11-15'), period: new Date('2026-11-01'), type: 'Alquiler', amount: '45000', currency: 'ARS', description: 'Alquiler noviembre', sourceType: 'Prueba', sourceId: randomUUID() },
      });
      expect((await remove(a, owner.id).expect(409)).body.error).toBe('PERSON_HAS_BALANCE');
    });

    it('CP-2995 — un contrato rescindido con fin real pasado y la entrega registrada no bloquea la baja; pendiente de entrega, sí', async () => {
      const a = await agency('baja-rescindido');
      const property = (
        await http()
          .post('/api/properties')
          .set(a.auth)
          .send({ title: 'Depto rescindido', type: PropertyType.Departamento, street: 'Calle Falsa', number: '456', city: 'Córdoba', province: 'Córdoba', area: 50, rooms: 2, bedrooms: 1, bathrooms: 1, price: 100000, currency: 'ARS' })
          .expect(201)
      ).body;
      const owner = await a.mkPerson('Locador', PersonRole.Propietario);
      const tenant = await a.mkPerson('Inquilino', PersonRole.Inquilino);
      const contract = (
        await http()
          .post('/api/contracts')
          .set(a.auth)
          .send({
            propertyId: property.id,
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
              { personId: owner.id, role: PersonRole.Propietario },
              { personId: tenant.id, role: PersonRole.Inquilino },
            ],
            guarantees: [],
          })
          .expect(201)
      ).body;
      // Sin la entrega de las llaves sigue abierto (pendiente de entrega); con la entrega registrada, no bloquea.
      await http().post(`/api/contracts/${contract.id}/terminate`).set(a.auth).send({ terminationDate: '2026-11-15', reason: 'Mutuo acuerdo' }).expect(201);
      expect((await remove(a, tenant.id).expect(409)).body.error).toBe('PERSON_HAS_OPEN_CONTRACTS');
      await http().post(`/api/contracts/${contract.id}/handover`).set(a.auth).send({ deliveredAt: '2026-11-16' }).expect(201);
      await remove(a, tenant.id).expect(200);
    });
  });

  // ─── Envío programado ───

  describe('envíos programados', () => {
    it('CP-2996 — un estado de cuenta programado sin locador responde 400 REPORT_FILTERS_INVALID con el campo, no VALIDATION_ERROR', async () => {
      const a = await agency('envio');
      const res = await http()
        .post('/api/report-schedules')
        .set(a.auth)
        .send({ reportType: 'ownerStatement', frequency: 'monthly', recipients: ['destino@pendientes.test'], format: 'pdf', filters: {} })
        .expect(400);
      expect(res.body).toMatchObject({ error: 'REPORT_FILTERS_INVALID', fields: ['ownerId'] });
      // Un dato de otra clase mal escrito sigue siendo VALIDATION_ERROR.
      const bad = await http().post('/api/report-schedules').set(a.auth).send({ reportType: 'ownerStatement', frequency: 'monthly', recipients: ['no-es-correo'], filters: {} }).expect(400);
      expect(bad.body.error).toBe('VALIDATION_ERROR');
    });
  });
});
