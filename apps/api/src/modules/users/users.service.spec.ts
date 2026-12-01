import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@realfy/shared';
import { UsersService } from './users.service';
import { hashToken } from '../../common/auth/one-time-token';

function build(opts: { role?: UserRole; mailConfigured?: boolean; mailOk?: boolean } = {}) {
  const client = {
    user: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn().mockImplementation(async ({ where, data }) => ({
        id: where.id,
        email: 'a@example.com',
        role: 'Ventas',
        roles: ['Ventas'],
        isActive: true,
        ...data,
      })),
    },
    userInvitation: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'inv-1', ...data })),
      update: jest.fn().mockImplementation(async ({ data }) => ({
        id: 'inv-1',
        email: 'a@example.com',
        role: 'Ventas',
        roles: ['Ventas'],
        ...data,
      })),
    },
  };
  const base = {
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    userInvitation: { findUnique: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  // La transacción del cerrojo de los Admin entrega un `tx` propio: el cerrojo y las escrituras solo existen en él, así
  // que una escritura hecha con el cliente (fuera de la transacción) no encuentra `$queryRaw` ni queda en `tx`.
  const tx: any = {
    user: {
      findFirst: jest.fn((args: unknown) => client.user.findFirst(args)),
      count: jest.fn((args: unknown) => client.user.count(args)),
      update: jest.fn((args: unknown) => client.user.update(args)),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ locked: '' }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  (client as any).$transaction = jest.fn((fn: (t: unknown) => unknown) => fn(tx));
  const prisma: any = { client, baseClient: base };
  const tenantContext: any = {
    getTenantId: () => 't1',
    getUserId: () => 'me',
    getUserRoles: () => [opts.role ?? UserRole.Admin],
    getIpAddress: () => '203.0.113.7',
    noteServiceAudit: jest.fn(),
    hasAnyRole: (allowed: readonly string[]) => allowed.includes(opts.role ?? UserRole.Admin),
  };
  const config: any = {
    get: (k: string) => (k === 'WEB_BASE_URL' ? 'https://app.example.com' : undefined),
  };
  (client as any).messageOutbox = { updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
  const email: any = { isConfigured: jest.fn().mockReturnValue(opts.mailConfigured ?? false) };
  const outbox: any = {
    // La invitación entra por la puerta transaccional (CP-3657): `enqueue` no se usa.
    enqueue: jest.fn(),
    enqueueTransactional:
      opts.mailOk === false
        ? jest.fn().mockRejectedValue(new Error('NO_CONTACT_ADDRESS'))
        : jest.fn().mockResolvedValue({ id: 'm', status: 'Pending', statusReason: null, created: true }),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new UsersService(prisma, tenantContext, config, email, outbox, audit);
  return { service, client, base, email, outbox, audit, tx, tenantContext };
}

describe('UsersService', () => {
  describe('findAll', () => {
    it('une usuarios e invitaciones con su estado', async () => {
      const { service, client } = build();
      const past = new Date('2020-01-01');
      client.user.findMany.mockResolvedValue([
        { id: 'u1', email: 'a@x.com', firstName: 'A', lastName: 'B', role: 'Admin', roles: ['Admin'], isActive: true, lastLoginAt: null, createdAt: new Date('2026-01-01') },
        { id: 'u2', email: 'b@x.com', firstName: 'C', lastName: 'D', role: 'Ventas', roles: ['Ventas'], isActive: false, lastLoginAt: new Date('2026-02-01'), createdAt: new Date('2026-01-02') },
      ]);
      client.userInvitation.findMany.mockResolvedValue([
        { id: 'i1', email: 'c@x.com', role: 'Lectura', roles: ['Lectura'], expiresAt: past, createdAt: new Date('2026-01-03') },
      ]);
      const list = await service.findAll();
      expect(list.map((m) => m.status)).toEqual(['active', 'inactive', 'invited']);
      expect(list[2]).toMatchObject({ invitationExpired: true, firstName: null });
      expect(client.userInvitation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { acceptedAt: null, revokedAt: null } }),
      );
    });
  });

  describe('invite', () => {
    it('guarda solo el hash y devuelve el token y el enlace', async () => {
      const { service, client } = build();
      const res = await service.invite({ email: 'new@x.com', role: 'Ventas' });
      const stored = client.userInvitation.create.mock.calls[0][0].data;
      expect(stored.token).toBe(hashToken(res.token));
      expect(stored.token).not.toBe(res.token);
      expect(res.link).toBe(`https://app.example.com/auth/accept-invitation#t=${encodeURIComponent(res.token)}`);
      expect(res.emailQueued).toBe(false);
      expect(new Date(res.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);
    });

    it('solo un Admin recibe el enlace', async () => {
      const { service } = build({ role: UserRole.Gerente });
      await expect(service.invite({ email: 'n@x.com', role: 'Ventas' })).rejects.toThrow(ForbiddenException);
    });

    it('CP-1672: rechaza un correo que ya es usuario en cualquier inmobiliaria, con el cliente base', async () => {
      const { service, client, base } = build();
      base.user.findFirst.mockResolvedValue({ id: 'u' });
      await expect(service.invite({ email: 'N@x.com', role: 'Ventas' })).rejects.toMatchObject({
        response: { error: 'USER_ALREADY_EXISTS', message: 'A user with this email already exists' },
      });
      expect(base.user.findFirst.mock.calls[0][0].where).toEqual({ email: { equals: 'n@x.com', mode: 'insensitive' } });
      expect(client.user.findFirst).not.toHaveBeenCalled();
    });

    it('rechaza una invitación vigente y reutiliza una vencida', async () => {
      const { service, client } = build();
      client.userInvitation.findFirst.mockResolvedValueOnce({ id: 'old', expiresAt: new Date(Date.now() + 1000) });
      await expect(service.invite({ email: 'n@x.com', role: 'Ventas' })).rejects.toThrow(ConflictException);

      client.userInvitation.findFirst.mockResolvedValueOnce({ id: 'old', expiresAt: new Date('2020-01-01') });
      await service.invite({ email: 'n@x.com', role: 'Gerente' });
      expect(client.userInvitation.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'old' } }),
      );
      expect(client.userInvitation.create).not.toHaveBeenCalled();
    });

    it('encola el correo en la bandeja de salida si hay servicio y no falla si no se puede encolar', async () => {
      const ok = build({ mailConfigured: true });
      const res = await ok.service.invite({ email: 'n@x.com', role: 'Ventas' });
      expect(res.emailQueued).toBe(true);
      expect(ok.outbox.enqueueTransactional).toHaveBeenCalledTimes(1);
      const [, input] = ok.outbox.enqueueTransactional.mock.calls[0];
      expect(input).toMatchObject({
        channel: 'Email',
        templateKey: 'user_invitation',
        to: 'n@x.com',
        vars: { link: res.link },
        relatedType: 'UserInvitation',
        relatedId: 'inv-1',
      });
      expect(input.idempotencyKey).toMatch(/^UserInvitation:inv-1:[0-9a-f]{16}$/);

      const bad = build({ mailConfigured: true, mailOk: false });
      expect((await bad.service.invite({ email: 'n@x.com', role: 'Ventas' })).emailQueued).toBe(false);
    });

    it('sin servicio de correo no encola nada: el enlace se comparte a mano', async () => {
      const off = build({ mailConfigured: false });
      expect((await off.service.invite({ email: 'n@x.com', role: 'Ventas' })).emailQueued).toBe(false);
      expect(off.outbox.enqueueTransactional).not.toHaveBeenCalled();
    });

    it('valida el cuerpo', async () => {
      const { service } = build();
      await expect(service.invite({ email: 'nope', role: 'Ventas' })).rejects.toThrow(BadRequestException);
    });
  });

  describe('revokeInvitation (CP-3659)', () => {
    it('CP-3659 — marca la invitación pendiente como revocada y cancela el correo que todavía no salió', async () => {
      const { service, client } = build();
      client.userInvitation.findFirst.mockResolvedValue({ id: 'inv-1', email: 'a@example.com', acceptedAt: null, revokedAt: null });
      (client.userInvitation as any).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      await expect(service.revokeInvitation('inv-1')).resolves.toEqual({ id: 'inv-1', revoked: true });
      expect(client.userInvitation.findFirst).toHaveBeenCalledWith({ where: { id: 'inv-1', acceptedAt: null, revokedAt: null } });
      expect((client.userInvitation as any).updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 'inv-1', acceptedAt: null, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect((client as any).messageOutbox.updateMany).toHaveBeenCalledWith({
        where: { relatedType: 'UserInvitation', relatedId: 'inv-1', status: { in: ['Pending', 'Blocked'] } },
        data: { status: 'Cancelled', statusReason: 'INVITATION_REVOKED', vars: {} },
      });
    });

    it('CP-3659 — sin una pendiente de la inmobiliaria responde 404 y solo un Admin revoca', async () => {
      await expect(build().service.revokeInvitation('x')).rejects.toThrow(NotFoundException);
      await expect(build({ role: UserRole.Gerente }).service.revokeInvitation('x')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('resendInvitation', () => {
    it('rota el token y renueva el plazo', async () => {
      const { service, client } = build();
      client.userInvitation.findFirst.mockResolvedValue({ id: 'inv-1', email: 'a@example.com', role: 'Ventas', roles: ['Ventas'] });
      const res = await service.resendInvitation('inv-1');
      const data = client.userInvitation.update.mock.calls[0][0].data;
      expect(data.token).toBe(hashToken(res.token));
    });

    it('cancela el correo anterior, que lleva un enlace vencido, y encola uno nuevo', async () => {
      const { service, client, outbox } = build({ mailConfigured: true });
      client.userInvitation.findFirst.mockResolvedValue({ id: 'inv-1', email: 'a@example.com', role: 'Ventas', roles: ['Ventas'] });
      const res = await service.resendInvitation('inv-1');
      expect(res.emailQueued).toBe(true);
      expect((client as any).messageOutbox.updateMany).toHaveBeenCalledWith({
        where: { relatedType: 'UserInvitation', relatedId: 'inv-1', status: { in: ['Pending', 'Blocked'] } },
        data: { status: 'Cancelled', vars: {} },
      });
      expect(outbox.enqueueTransactional.mock.calls[0][1].vars).toEqual({ link: res.link });
    });

    it('404 si no hay invitación pendiente en la inmobiliaria', async () => {
      const { service } = build();
      await expect(service.resendInvitation('x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('acceptInvitation', () => {
    const body = { token: 'tok', password: 'Password123!', firstName: 'N', lastName: 'U' };

    it('busca por hash y distingue inexistente, usada y vencida', async () => {
      const { service, base } = build();
      base.userInvitation.findUnique.mockResolvedValueOnce(null);
      await expect(service.acceptInvitation(body)).rejects.toMatchObject({ response: { error: 'INVITATION_NOT_FOUND' } });
      expect(base.userInvitation.findUnique).toHaveBeenCalledWith({ where: { token: hashToken('tok') } });

      base.userInvitation.findUnique.mockResolvedValueOnce({ acceptedAt: new Date(), expiresAt: new Date(Date.now() + 1e6) });
      await expect(service.acceptInvitation(body)).rejects.toMatchObject({ response: { error: 'INVITATION_ALREADY_ACCEPTED' } });

      base.userInvitation.findUnique.mockResolvedValueOnce({ acceptedAt: null, expiresAt: new Date('2020-01-01') });
      await expect(service.acceptInvitation(body)).rejects.toMatchObject({ response: { error: 'INVITATION_EXPIRED' } });
    });

    it('exige contraseña de al menos 8 caracteres', async () => {
      const { service } = build();
      await expect(service.acceptInvitation({ ...body, password: 'short' })).rejects.toThrow(BadRequestException);
    });

    it('la reclamación concurrente perdedora no crea usuario', async () => {
      const { service, base } = build();
      base.userInvitation.findUnique.mockResolvedValue({
        id: 'i', email: 'n@x.com', role: 'Ventas', roles: ['Ventas'], tenantId: 't1', acceptedAt: null, expiresAt: new Date(Date.now() + 1e6),
      });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        userInvitation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), findUnique: jest.fn().mockResolvedValue({ acceptedAt: new Date() }) },
        user: { create: jest.fn() },
      };
      base.$transaction.mockImplementation((fn: any) => fn(tx));
      await expect(service.acceptInvitation(body)).rejects.toMatchObject({ response: { error: 'INVITATION_ALREADY_ACCEPTED' } });
      expect(tx.user.create).not.toHaveBeenCalled();
      // Vencida mientras tanto (se aceptó otra del mismo correo): INVITATION_EXPIRED.
      tx.userInvitation.findUnique.mockResolvedValue({ acceptedAt: null });
      await expect(service.acceptInvitation(body)).rejects.toMatchObject({ response: { error: 'INVITATION_EXPIRED' } });
    });

    it('CP-3007 — bloquea primero, ordenadas por id, las invitaciones pendientes del correo y después vence las demás', async () => {
      const { service, base } = build();
      base.userInvitation.findUnique.mockResolvedValue({
        id: 'i', email: 'n@x.com', role: 'Ventas', roles: ['Ventas'], tenantId: 't1', acceptedAt: null, expiresAt: new Date(Date.now() + 1e6),
      });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        userInvitation: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        user: { create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'u', ...data })) },
      };
      base.$transaction.mockImplementation((fn: any) => fn(tx));
      await service.acceptInvitation(body);
      const sql = tx.$queryRaw.mock.calls[0][0].sql;
      expect(sql).toMatch(/ORDER BY id\s+FOR UPDATE/);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.userInvitation.updateMany.mock.invocationCallOrder[0]);
      expect(tx.userInvitation.updateMany.mock.calls[1][0].where).toMatchObject({ acceptedAt: null, id: { not: 'i' } });
    });

    it('crea el usuario con el rol de la invitación', async () => {
      const { service, base } = build();
      base.userInvitation.findUnique.mockResolvedValue({
        id: 'i', email: 'n@x.com', role: 'Ventas', roles: ['Ventas'], tenantId: 't1', acceptedAt: null, expiresAt: new Date(Date.now() + 1e6),
      });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        userInvitation: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        user: { create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'u', ...data })) },
      };
      base.$transaction.mockImplementation((fn: any) => fn(tx));
      const res = await service.acceptInvitation(body);
      expect(res).toMatchObject({ email: 'n@x.com', role: 'Ventas', tenantId: 't1' });
      expect(res).not.toHaveProperty('passwordHash');
      expect(tx.user.create.mock.calls[0][0].data.passwordHash).not.toBe(body.password);
    });
  });

  describe('roles y baja', () => {
    it('404 si el usuario no es de la inmobiliaria', async () => {
      const { service, client } = build();
      client.user.findFirst.mockImplementation(async ({ where }: any) => (where.id === 'me' ? { id: 'me' } : null));
      await expect(service.updateRole('x', { role: 'Ventas' })).rejects.toThrow(NotFoundException);
      await expect(service.reactivate('x')).rejects.toThrow(NotFoundException);
    });

    it('no deja sin Admin a la inmobiliaria al cambiar el rol', async () => {
      const { service, client } = build();
      client.user.findFirst.mockResolvedValue({ id: 'a', email: 'a@x.com', role: 'Admin', roles: ['Admin'], isActive: true });
      client.user.count.mockResolvedValue(0);
      await expect(service.updateRole('a', { role: 'Gerente' })).rejects.toMatchObject({ response: { error: 'LAST_ADMIN' } });
      client.user.count.mockResolvedValue(1);
      await expect(service.updateRole('a', { role: 'Gerente' })).resolves.toMatchObject({ role: 'Gerente' });
    });

    it('CP-3530 — quitar Admin o dar de baja toma el cerrojo de los Admin de la inmobiliaria antes de contar, y cuenta a quien tiene Admin entre otros roles', async () => {
      const { service, client, tx } = build();
      client.user.findFirst.mockResolvedValue({ id: 'a', email: 'a@x.com', role: 'Gerente', roles: ['Gerente', 'Admin'], isActive: true });
      client.user.count.mockResolvedValue(1);
      await expect(service.updateRole('a', { role: 'Gerente' })).resolves.toMatchObject({ roles: ['Gerente'], role: 'Gerente' });
      const lock = (tx as any).$queryRaw.mock.calls[0][0];
      expect(lock.sql).toMatch(/pg_advisory_xact_lock\(hashtext\(\?\)\)/);
      expect(lock.values).toEqual(['realfy:admins:t1']);
      expect((tx as any).$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.user.count.mock.invocationCallOrder[0]);
      expect(client.user.count).toHaveBeenCalledWith({ where: { roles: { has: 'Admin' }, isActive: true, id: { not: 'a' } } });

      await service.deactivate('a');
      expect((tx as any).$queryRaw).toHaveBeenCalledTimes(2);
      expect(client.user.count).toHaveBeenCalledTimes(2);
    });

    it('CP-3547 — la espera del cerrojo tiene tope y la transacción un plazo explícito; agotarlos responde 409 TEAM_CHANGE_BUSY', async () => {
      const { service, client, tx } = build();
      client.user.findFirst.mockResolvedValue({ id: 'v', email: 'v@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true, tenantId: 't1' });
      await service.updateRole('v', { role: 'Gerente' });
      expect((tx as any).$executeRaw.mock.calls[0][0].sql).toMatch(/SET LOCAL lock_timeout = '5s'/);
      expect((tx as any).$executeRaw.mock.invocationCallOrder[0]).toBeLessThan((tx as any).$queryRaw.mock.invocationCallOrder[0]);
      expect((tx as any).$queryRaw.mock.calls[0][0].sql).toMatch(/pg_advisory_xact_lock/);
      expect((client as any).$transaction.mock.calls[0][1]).toEqual({ maxWait: 5_000, timeout: 15_000 });

      const lockTimeout = Object.assign(new Error('canceling statement due to lock timeout'), { code: 'P2010', meta: { code: '55P03' } });
      (client as any).$transaction.mockRejectedValueOnce(lockTimeout);
      await expect(service.updateRole('v', { role: 'Gerente' })).rejects.toMatchObject({ response: { error: 'TEAM_CHANGE_BUSY' }, status: 409 });
      const expired = Object.assign(new Error('Transaction already closed'), { code: 'P2028' });
      (client as any).$transaction.mockRejectedValueOnce(expired);
      await expect(service.deactivate('v')).rejects.toMatchObject({ response: { error: 'TEAM_CHANGE_BUSY' } });
      // Otro error no se disfraza.
      (client as any).$transaction.mockRejectedValueOnce(new Error('otra cosa'));
      await expect(service.updateRole('v', { role: 'Gerente' })).rejects.toThrow('otra cosa');
    });

    it('CP-3541 — asignar varios roles valida la lista, escribe dentro del cerrojo y audita antes y después en la misma transacción', async () => {
      const { service, client, audit, tx } = build();
      client.user.findFirst.mockResolvedValue({ id: 'v', email: 'v@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true });
      const res = await service.updateRoles('v', { roles: ['Ventas', 'Liquidaciones'] });
      expect(res).toEqual({ id: 'v', email: 'a@example.com', roles: ['Liquidaciones', 'Ventas'], role: 'Liquidaciones' });
      // Lo escrito y la fila de auditoría van con el `tx` (no con el cliente) y después de tomar el cerrojo.
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'v' }, data: { roles: ['Liquidaciones', 'Ventas'] } });
      expect(audit.record).toHaveBeenCalledTimes(1);
      expect(audit.record.mock.calls[0][0]).toBe(tx);
      expect(audit.record.mock.calls[0][0]).not.toBe(client);
      expect(audit.record.mock.calls[0][1]).toEqual({
        action: 'UPDATE',
        entity: 'User',
        entityId: 'v',
        before: { roles: ['Ventas'] },
        after: { roles: ['Liquidaciones', 'Ventas'] },
        metadata: { operation: 'role-change' },
        ipAddress: '203.0.113.7',
      });
      const lockAt = tx.$queryRaw.mock.invocationCallOrder[0];
      expect(lockAt).toBeLessThan(tx.user.update.mock.invocationCallOrder[0]);
      expect(tx.user.update.mock.invocationCallOrder[0]).toBeLessThan(audit.record.mock.invocationCallOrder[0]);
      await expect(service.updateRoles('v', { roles: [] })).rejects.toThrow(BadRequestException);
      await expect(service.updateRoles('v', { roles: ['Ventas', 'Ventas'] })).rejects.toThrow(BadRequestException);
    });

    it('CP-3548 — quien hace el cambio se relee con el cerrojo tomado: si ya no es Admin activo, 403 y no escribe (cambio de roles y baja)', async () => {
      const { service, client, tx, audit } = build();
      client.user.findFirst.mockImplementation(async ({ where }: any) =>
        where.id === 'me' ? null : { id: 'v', email: 'v@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true },
      );
      await expect(service.updateRoles('v', { roles: ['Admin', 'Ventas'] })).rejects.toMatchObject({ status: 403, response: { error: 'FORBIDDEN' } });
      await expect(service.updateRole('v', { role: 'Admin' })).rejects.toMatchObject({ status: 403 });
      await expect(service.deactivate('v')).rejects.toMatchObject({ status: 403 });
      expect(tx.user.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
      // La relectura exige activo y con Admin, y ocurre después del cerrojo.
      expect(client.user.findFirst.mock.calls[0][0]).toMatchObject({ where: { id: 'me', isActive: true, roles: { has: 'Admin' } } });
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(client.user.findFirst.mock.invocationCallOrder[0]);
    });

    it('CP-3549 — el alias `PATCH /users/:id {role}` rechaza con código si además trae `roles`', async () => {
      const { service, tx } = build();
      await expect(service.updateRole('v', { role: 'Ventas', roles: ['Admin', 'Ventas'] })).rejects.toMatchObject({
        status: 400,
        response: { error: 'ROLES_NOT_ACCEPTED_HERE' },
      });
      expect(tx.user.update).not.toHaveBeenCalled();
    });

    it('CP-3541 — el mismo conjunto de roles no escribe y no deja fila de auditoría (ni la genérica del interceptor)', async () => {
      const { service, client, audit, tenantContext } = build();
      client.user.findFirst.mockResolvedValue({ id: 'v', email: 'v@x.com', role: 'Liquidaciones', roles: ['Ventas', 'Liquidaciones'], isActive: true });
      await expect(service.updateRoles('v', { roles: ['Liquidaciones', 'Ventas'] })).resolves.toMatchObject({ roles: ['Liquidaciones', 'Ventas'] });
      expect(client.user.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
      expect(tenantContext.noteServiceAudit).toHaveBeenCalledTimes(1);
    });

    it('promover o repetir el rol no consulta el último Admin', async () => {
      const { service, client } = build();
      client.user.findFirst.mockResolvedValue({ id: 'a', email: 'a@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true });
      await service.updateRole('a', { role: 'Admin' });
      await service.updateRole('a', { role: 'Ventas' });
      expect(client.user.count).not.toHaveBeenCalled();
    });

    it('no permite darse de baja a uno mismo', async () => {
      const { service } = build();
      await expect(service.deactivate('me')).rejects.toMatchObject({ response: { error: 'CANNOT_DEACTIVATE_SELF' } });
    });

    it('no permite dar de baja al último Admin', async () => {
      const { service, client } = build();
      client.user.findFirst.mockResolvedValue({ id: 'a', email: 'a@x.com', role: 'Admin', roles: ['Admin'], isActive: true });
      client.user.count.mockResolvedValue(0);
      await expect(service.deactivate('a')).rejects.toMatchObject({ response: { error: 'LAST_ADMIN' } });
    });

    it('la baja cierra las sesiones y reactivar vuelve a habilitar', async () => {
      const { service, client, base } = build();
      client.user.findFirst.mockResolvedValue({ id: 'v', email: 'v@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true });
      await expect(service.deactivate('v')).resolves.toMatchObject({ isActive: false });
      expect(base.refreshToken.updateMany).toHaveBeenCalledWith({ where: { userId: 'v' }, data: { isRevoked: true } });
      await expect(service.reactivate('v')).resolves.toMatchObject({ isActive: true });
    });
  });
});
