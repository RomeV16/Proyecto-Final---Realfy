import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@realfy/shared';
import { UsersService } from './users.service';

function build(opts: { role?: UserRole; emailQueued?: boolean } = {}) {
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
  };
  const base = {
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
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
  const row = {
    id: 'inv-1',
    tenantId: 't1',
    purpose: 'StaffInvitation',
    email: 'n@x.com',
    roles: ['Ventas'],
    tokenHash: 'h'.repeat(64),
    expiresAt: new Date(Date.now() + 7 * 86400000),
    usedAt: null,
    revokedAt: null,
  };
  const issued = { link: row, token: 'tok-en-claro', url: 'https://app.example.com/activar#t=tok-en-claro' };
  const access: any = {
    listOpenStaff: jest.fn().mockResolvedValue([]),
    listPendingEmailChanges: jest.fn().mockResolvedValue(new Map()),
    revokeEmailChanges: jest.fn().mockResolvedValue(0),
    issueStaff: jest.fn().mockResolvedValue(issued),
    rotate: jest.fn().mockResolvedValue(issued),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeOpenCreatedBy: jest.fn().mockResolvedValue(0),
    send: jest.fn().mockResolvedValue(opts.emailQueued ?? false),
    completeStaff: jest
      .fn()
      .mockResolvedValue({ id: 'u', email: 'n@x.com', firstName: 'N', lastName: 'U', roles: ['Ventas'], tenantId: 't1' }),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new UsersService(prisma, tenantContext, access, audit);
  return { service, client, base, access, audit, tx, tenantContext, issued };
}

describe('UsersService', () => {
  describe('findAll', () => {
    it('une usuarios e invitaciones con su estado', async () => {
      const { service, client, access } = build();
      const past = new Date('2020-01-01');
      client.user.findMany.mockResolvedValue([
        { id: 'u1', email: 'a@x.com', firstName: 'A', lastName: 'B', role: 'Admin', roles: ['Admin'], isActive: true, lastLoginAt: null, createdAt: new Date('2026-01-01') },
        { id: 'u2', email: 'b@x.com', firstName: 'C', lastName: 'D', role: 'Ventas', roles: ['Ventas'], isActive: false, lastLoginAt: new Date('2026-02-01'), createdAt: new Date('2026-01-02') },
      ]);
      access.listOpenStaff.mockResolvedValue([
        { id: 'i1', email: 'c@x.com', roles: ['Lectura'], expiresAt: past, createdAt: new Date('2026-01-03') },
      ]);
      const list = await service.findAll();
      expect(list.map((m) => m.status)).toEqual(['active', 'inactive', 'invited']);
      expect(list[2]).toMatchObject({ invitationExpired: true, firstName: null });
    });

    it('CP-4030 — el motivo "correo ya registrado" se mira solo en la propia inmobiliaria (no revela cuentas de otra)', async () => {
      const { service, client, base, access } = build();
      access.listOpenStaff.mockResolvedValue([
        { id: 'i1', email: 'c@x.com', roles: ['Lectura'], expiresAt: new Date('2020-01-01'), createdAt: new Date('2026-01-03') },
      ]);
      // El único «c@x.com» está en otra inmobiliaria: el cliente de la propia no lo ve.
      client.user.findMany.mockResolvedValue([]);
      base.user.findMany.mockResolvedValue([{ email: 'c@x.com' }]);
      const list = await service.findAll();
      expect(list[0]).toMatchObject({ invitationExpired: true, invitationExpiredReason: null });
      expect(base.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('invite', () => {
    it('devuelve el enlace solo si el correo no pudo salir, y el token no vuelve si salió', async () => {
      const { service, access } = build();
      const res = await service.invite({ email: 'N@x.com', role: 'Ventas' });
      expect(access.issueStaff).toHaveBeenCalledWith({ tenantId: 't1', actorId: 'me', email: 'n@x.com', roles: ['Ventas'] }, { forSend: true });
      expect(res).toMatchObject({ id: 'inv-1', emailQueued: false, token: 'tok-en-claro', link: 'https://app.example.com/activar#t=tok-en-claro' });
      expect(new Date(res.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);

      const sent = build({ emailQueued: true });
      const res2 = await sent.service.invite({ email: 'n@x.com', role: 'Ventas' });
      expect(res2.emailQueued).toBe(true);
      expect(res2).not.toHaveProperty('token');
      expect(res2).not.toHaveProperty('link');
    });

    it('solo un Admin invita', async () => {
      const { service } = build({ role: UserRole.Gerente });
      await expect(service.invite({ email: 'n@x.com', role: 'Ventas' })).rejects.toThrow(ForbiddenException);
    });

    it('CP-4029 — no mira otras inmobiliarias al invitar (sin enumeración): solo la propia', async () => {
      const { service, client, base } = build();
      base.user.findFirst.mockResolvedValue({ id: 'otra-inmobiliaria' });
      await expect(service.invite({ email: 'N@x.com', role: 'Ventas' })).resolves.toMatchObject({ id: 'inv-1' });
      expect(base.user.findFirst).not.toHaveBeenCalled();
      expect(client.user.findFirst.mock.calls[0][0].where).toEqual({ email: { equals: 'n@x.com', mode: 'insensitive' } });

      client.user.findFirst.mockResolvedValue({ id: 'propio' });
      await expect(service.invite({ email: 'N@x.com', role: 'Ventas' })).rejects.toMatchObject({
        response: { error: 'USER_ALREADY_EXISTS' },
      });
    });

    it('propaga el conflicto de una invitación vigente', async () => {
      const { service, access } = build();
      access.issueStaff.mockRejectedValue(new ConflictException({ error: 'INVITATION_ALREADY_PENDING' }));
      await expect(service.invite({ email: 'n@x.com', role: 'Ventas' })).rejects.toThrow(ConflictException);
    });

    it('valida el cuerpo', async () => {
      const { service } = build();
      await expect(service.invite({ email: 'nope', role: 'Ventas' })).rejects.toThrow(BadRequestException);
    });
  });

  describe('revokeInvitation (CP-3659)', () => {
    it('CP-3659 — revoca por el servicio de enlaces con quien actúa, y solo un Admin', async () => {
      const { service, access } = build();
      await expect(service.revokeInvitation('inv-1')).resolves.toEqual({ id: 'inv-1', revoked: true });
      expect(access.revoke).toHaveBeenCalledWith('inv-1', 'me');
      await expect(build({ role: UserRole.Gerente }).service.revokeInvitation('x')).rejects.toThrow(ForbiddenException);
    });

    it('CP-3659 — sin una pendiente de la inmobiliaria responde 404', async () => {
      const { service, access } = build();
      access.revoke.mockRejectedValue(new NotFoundException());
      await expect(service.revokeInvitation('x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('resendInvitation y copyInvitationLink', () => {
    it('reenvía: rota, manda el correo y no devuelve el secreto si salió', async () => {
      const { service, access } = build({ emailQueued: true });
      const res = await service.resendInvitation('inv-1');
      expect(access.rotate).toHaveBeenCalledWith('inv-1', { forSend: true });
      expect(access.send).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok-en-claro' }), 'me');
      expect(res.emailQueued).toBe(true);
      expect(res).not.toHaveProperty('link');
    });

    it('CP-4016 — «Copiar enlace» rota SIN mandar correo y devuelve el enlace una vez', async () => {
      const { service, access } = build({ emailQueued: true });
      const res = await service.copyInvitationLink('inv-1');
      expect(access.rotate).toHaveBeenCalledWith('inv-1');
      expect(access.send).not.toHaveBeenCalled();
      expect(res).toMatchObject({ emailQueued: false, link: 'https://app.example.com/activar#t=tok-en-claro' });
      await expect(build({ role: UserRole.Gerente }).service.copyInvitationLink('x')).rejects.toThrow(ForbiddenException);
    });

    it('404 si no hay invitación pendiente en la inmobiliaria', async () => {
      const { service, access } = build();
      access.rotate.mockRejectedValue(new NotFoundException());
      await expect(service.resendInvitation('x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('acceptInvitation (alias de /access/complete)', () => {
    it('crea el usuario por el servicio de enlaces y no devuelve el hash', async () => {
      const { service, access } = build();
      const body = { token: 'tok', password: 'Password123!', firstName: 'N', lastName: 'U' };
      const res = await service.acceptInvitation(body);
      expect(access.completeStaff).toHaveBeenCalledWith(body);
      expect(res).toMatchObject({ email: 'n@x.com', role: 'Ventas', tenantId: 't1' });
      expect(res).not.toHaveProperty('passwordHash');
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
      client.user.findFirst.mockResolvedValue({ id: 'v', email: 'v@x.com', role: 'Ventas', roles: ['Ventas'], isActive: true, emailVerifiedAt: new Date() });
      await expect(service.deactivate('v')).resolves.toMatchObject({ isActive: false });
      expect(base.refreshToken.updateMany).toHaveBeenCalledWith({ where: { userId: 'v' }, data: { isRevoked: true } });
      await expect(service.reactivate('v')).resolves.toMatchObject({ isActive: true });
    });
  });
});
