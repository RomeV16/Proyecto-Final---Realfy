import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UserRole } from '@realfy/shared';
import { UsersService } from './users.service';

const USER = { id: 'u2', email: 'viejo@x.com', firstName: 'Ana', lastName: 'Paz', roles: ['Ventas', 'Gerente'], isActive: true };

function build(opts: { role?: UserRole; mail?: boolean; queued?: boolean; ownTaken?: boolean; user?: any } = {}) {
  const user = opts.user === undefined ? USER : opts.user;
  const client: any = {
    user: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (where?.id) return user;
        return opts.ownTaken ? { id: 'otro' } : null;
      }),
      update: jest.fn(async ({ data }: any) => ({ ...USER, ...data })),
    },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  const base: any = {
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
    user: { findUnique: jest.fn().mockResolvedValue({ passwordHash: bcrypt.hashSync('ClaveActual1', 4) }) },
    accessLink: { findMany: jest.fn().mockResolvedValue([{ id: 'al0' }]), updateMany: jest.fn() },
    messageOutbox: { updateMany: jest.fn() },
  };
  base.$transaction = jest.fn((fn: any) => fn(base));
  const issued = { link: { id: 'al1', expiresAt: new Date('2030-01-01') }, token: 'tok', url: 'https://app/activar#t=tok' };
  const access: any = {
    listOpenStaff: jest.fn().mockResolvedValue([]),
    listPendingEmailChanges: jest.fn().mockResolvedValue(new Map()),
    emailAvailable: jest.fn().mockReturnValue(opts.mail ?? true),
    issueEmailChange: jest.fn().mockResolvedValue(issued),
    sendEmailChange: jest.fn().mockResolvedValue(opts.queued ?? true),
    revokeEmailChanges: jest.fn().mockResolvedValue(1),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const tenantContext: any = {
    getTenantId: () => 't1',
    getUserId: () => 'me',
    getIpAddress: () => '203.0.113.7',
    noteServiceAudit: jest.fn(),
    hasAnyRole: (allowed: readonly string[]) => allowed.includes(opts.role ?? UserRole.Admin),
  };
  const service = new UsersService({ client, baseClient: base } as any, tenantContext, access, audit);
  return { service, client, base, access, audit, tenantContext };
}

describe('UsersService: nombre ajeno, cambio de correo y sesiones', () => {
  describe('updateProfile', () => {
    it('CP-4430 — el Admin cambia el nombre de otro y deja la auditoría con el nombre antes y después', async () => {
      const { service, client, audit } = build();
      const out = await service.updateProfile('u2', { firstName: ' Ana María ', lastName: 'Paz' });
      expect(client.user.update).toHaveBeenCalledWith({ where: { id: 'u2' }, data: { firstName: 'Ana María', lastName: 'Paz' } });
      expect(audit.record).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          entity: 'User',
          entityId: 'u2',
          before: { firstName: 'Ana', lastName: 'Paz' },
          after: { firstName: 'Ana María', lastName: 'Paz' },
          metadata: { operation: 'profile-update' },
        }),
      );
      expect(out).toMatchObject({ id: 'u2', roles: expect.any(Array) });
    });

    it('CP-4431 — el mismo nombre no escribe ni audita', async () => {
      const { service, client, audit, tenantContext } = build();
      await service.updateProfile('u2', { firstName: 'Ana', lastName: 'Paz' });
      expect(client.user.update).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
      expect(tenantContext.noteServiceAudit).toHaveBeenCalled();
    });

    it('CP-4431 — sin ser Admin no edita, y un nombre vacío o un campo de más se rechaza', async () => {
      await expect(build({ role: UserRole.Gerente }).service.updateProfile('u2', { firstName: 'A', lastName: 'B' })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      const { service } = build();
      await expect(service.updateProfile('u2', { firstName: ' ', lastName: 'B' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.updateProfile('u2', { firstName: 'A', lastName: 'B', roles: ['Admin'] })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('CP-4431 — un usuario de otra inmobiliaria no se encuentra', async () => {
      const { service } = build({ user: null });
      await expect(service.updateProfile('x', { firstName: 'A', lastName: 'B' })).rejects.toMatchObject({ response: { error: 'USER_NOT_FOUND' } });
    });
  });

  describe('startEmailChange (Admin, otro usuario)', () => {
    it('CP-4434 — emite el enlace al correo en minúsculas, manda el aviso al viejo y audita sin el enlace', async () => {
      const { service, access, audit } = build({ queued: true });
      const out = await service.startEmailChange('u2', { newEmail: ' Nuevo@X.com ' });
      expect(access.issueEmailChange).toHaveBeenCalledWith({ tenantId: 't1', actorId: 'me', userId: 'u2', newEmail: 'nuevo@x.com', selfService: false });
      expect(access.sendEmailChange).toHaveBeenCalledWith(expect.anything(), 'me', 'viejo@x.com');
      expect(out).toEqual({ newEmail: 'nuevo@x.com', expiresAt: '2030-01-01T00:00:00.000Z', emailQueued: true });
      const row = audit.record.mock.calls[0][1];
      expect(row).toMatchObject({ before: { email: 'viejo@x.com' }, after: { pendingEmail: 'nuevo@x.com' } });
      expect(JSON.stringify(row)).not.toContain('tok');
    });

    it('CP-4434 — si el correo no puede salir, el Admin recibe el enlace una sola vez', async () => {
      const { service } = build({ queued: false });
      const out = await service.startEmailChange('u2', { newEmail: 'nuevo@x.com' });
      expect(out).toMatchObject({ emailQueued: false, link: 'https://app/activar#t=tok' });
    });

    it('CP-4436 — el mismo correo, uno ya usado en la inmobiliaria, una cuenta dada de baja y el propio id se rechazan', async () => {
      await expect(build().service.startEmailChange('u2', { newEmail: 'VIEJO@x.com' })).rejects.toMatchObject({ response: { error: 'EMAIL_UNCHANGED' } });
      await expect(build({ ownTaken: true }).service.startEmailChange('u2', { newEmail: 'otro@x.com' })).rejects.toMatchObject({
        response: { error: 'USER_ALREADY_EXISTS' },
      });
      await expect(build({ user: { ...USER, isActive: false } }).service.startEmailChange('u2', { newEmail: 'otro@x.com' })).rejects.toBeInstanceOf(
        ConflictException,
      );
      await expect(build().service.startEmailChange('me', { newEmail: 'otro@x.com' })).rejects.toMatchObject({
        response: { error: 'USE_OWN_EMAIL_CHANGE' },
      });
    });

    it('CP-4436 — solo el Admin lo pide y el correo tiene que ser válido', async () => {
      await expect(build({ role: UserRole.Gerente }).service.startEmailChange('u2', { newEmail: 'a@x.com' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(build().service.startEmailChange('u2', { newEmail: 'no-es-correo' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('cambio de correo de otro Admin', () => {
    const ADMIN_TARGET = { ...USER, roles: ['Admin'] };

    it('CP-4437 — a otro Admin se le cambia el correo solo con la contraseña actual de quien lo pide', async () => {
      const denied = build({ user: ADMIN_TARGET });
      await expect(denied.service.startEmailChange('u2', { newEmail: 'n@x.com' })).rejects.toMatchObject({ response: { error: 'ADMIN_PASSWORD_REQUIRED' } });
      await expect(denied.service.startEmailChange('u2', { newEmail: 'n@x.com', currentPassword: 'mala' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(denied.access.issueEmailChange).not.toHaveBeenCalled();
      const ok = build({ user: ADMIN_TARGET });
      await ok.service.startEmailChange('u2', { newEmail: 'n@x.com', currentPassword: 'ClaveActual1' });
      expect(ok.access.issueEmailChange).toHaveBeenCalled();
    });

    it('CP-4437 — a quien no es Admin no se le pide', async () => {
      const { service, access } = build();
      await service.startEmailChange('u2', { newEmail: 'n@x.com' });
      expect(access.issueEmailChange).toHaveBeenCalled();
    });
  });

  describe('cancelOwnEmailChange', () => {
    it('CP-4433 — cancela el propio cambio pendiente y audita solo si había uno', async () => {
      const { service, access, audit } = build();
      expect(await service.cancelOwnEmailChange()).toEqual({ revoked: 1 });
      expect(access.revokeEmailChanges).toHaveBeenCalledWith('me', 'me');
      expect(audit.record.mock.calls[0][1].metadata).toEqual({ operation: 'email-change-cancel', bySelf: true });
      access.revokeEmailChanges.mockResolvedValue(0);
      await service.cancelOwnEmailChange();
      expect(audit.record).toHaveBeenCalledTimes(1);
    });
  });

  describe('startOwnEmailChange', () => {
    it('CP-4438 — pide la contraseña actual y nunca devuelve el enlace', async () => {
      const { service, access } = build();
      const out = await service.startOwnEmailChange({ newEmail: 'nuevo@x.com', currentPassword: 'ClaveActual1' });
      expect(access.issueEmailChange).toHaveBeenCalledWith(expect.objectContaining({ userId: 'me', actorId: 'me' }));
      expect(out).not.toHaveProperty('link');
      await expect(service.startOwnEmailChange({ newEmail: 'nuevo@x.com', currentPassword: 'mala' })).rejects.toMatchObject({
        response: { error: 'INVALID_CURRENT_PASSWORD' },
      });
    });

    it('CP-4438 — sin servicio de correo, o si no queda en cola, no hay cambio propio: el enlace no pasa por la pantalla', async () => {
      const noMail = build({ mail: false });
      await expect(noMail.service.startOwnEmailChange({ newEmail: 'n@x.com', currentPassword: 'ClaveActual1' })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(noMail.access.issueEmailChange).not.toHaveBeenCalled();
      const notQueued = build({ queued: false });
      await expect(notQueued.service.startOwnEmailChange({ newEmail: 'n@x.com', currentPassword: 'ClaveActual1' })).rejects.toMatchObject({
        response: { error: 'EMAIL_CHANGE_UNAVAILABLE' },
      });
      expect(notQueued.access.revokeEmailChanges).toHaveBeenCalledWith('me', 'me');
    });
  });

  describe('cancelEmailChange y revokeSessions', () => {
    it('CP-4440 — el Admin cancela el cambio pendiente y queda auditado', async () => {
      const { service, access, audit } = build();
      expect(await service.cancelEmailChange('u2')).toEqual({ id: 'u2', revoked: 1 });
      expect(access.revokeEmailChanges).toHaveBeenCalledWith('u2', 'me');
      expect(audit.record.mock.calls[0][1].metadata).toEqual({ operation: 'email-change-cancel' });
    });

    it('CP-4441 — el Admin cierra todas las sesiones de un usuario y queda auditado', async () => {
      const { service, base, audit } = build();
      expect(await service.revokeSessions('u2')).toEqual({ id: 'u2', revoked: 3 });
      expect(base.refreshToken.updateMany).toHaveBeenCalledWith({ where: { userId: 'u2', isRevoked: false }, data: { isRevoked: true } });
      expect(audit.record.mock.calls[0][1].metadata).toEqual({ operation: 'sessions-revoke', revoked: 3, emailChangesRevoked: 1 });
      expect(base.accessLink.updateMany).toHaveBeenCalled();
      expect(base.messageOutbox.updateMany).toHaveBeenCalled();
    });

    it('findAll muestra el correo pendiente de cada usuario', async () => {
      const { service, client, access } = build();
      client.user.findMany = jest.fn().mockResolvedValue([{ ...USER, lastLoginAt: null, createdAt: new Date('2026-01-01') }]);
      access.listPendingEmailChanges.mockResolvedValue(new Map([['u2', 'nuevo@x.com']]));
      expect((await service.findAll())[0]).toMatchObject({ id: 'u2', pendingEmail: 'nuevo@x.com' });
    });
  });
});
