import { PersonPortalAccessService } from './person-portal-access.service';

type Over = Partial<{
  person: any;
  credential: any;
  portals: { inquilino: boolean; titular: boolean };
  taken: any;
  open: any;
  message: any;
  mail: boolean;
  optedOut: boolean;
  emailQueued: boolean;
}>;

function build(over: Over = {}) {
  const person = over.person === undefined ? { id: 'p1', email: 'Vera@Ejemplo.test', firstName: 'Vera', lastName: 'Uno', deletedAt: null } : over.person;
  const credFind = jest.fn(async ({ where }: any) => {
    if (where.loginEmail && where.personId?.not) return over.taken ?? null;
    return over.credential ?? null;
  });
  const tx: any = {
    person: { findFirst: jest.fn().mockResolvedValue(person) },
    portalCredential: { findFirst: jest.fn().mockResolvedValue(over.credential ?? null), update: jest.fn().mockResolvedValue({}) },
    portalRefreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  const client: any = {
    person: { findFirst: jest.fn().mockResolvedValue(person) },
    portalCredential: { findFirst: credFind },
    messageOutbox: { findFirst: jest.fn().mockResolvedValue(over.message ?? null) },
    contactConsent: { findFirst: jest.fn().mockResolvedValue(over.optedOut ? { id: 'c', status: 'OptOut', at: new Date() } : null) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const issued = {
    link: { id: 'al-1', tenantId: 't1', purpose: 'PortalInvitation', email: 'vera@ejemplo.test', personId: 'p1', expiresAt: new Date(Date.now() + 86_400_000) },
    token: 'tok',
    url: 'https://app.test/activar#t=tok',
  };
  const access: any = {
    findOpenForPerson: jest.fn().mockResolvedValue(over.open ?? null),
    issuePortal: jest.fn().mockResolvedValue(issued),
    send: jest.fn().mockResolvedValue(over.emailQueued ?? true),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeOpenForPerson: jest.fn().mockResolvedValue(1),
    startVerificationQuietly: jest.fn().mockResolvedValue(undefined),
  };
  const portalAccess: any = { accessFor: jest.fn().mockResolvedValue(over.portals ?? { inquilino: true, titular: false }) };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const tenantContext: any = { getTenantId: () => 't1', getUserId: () => 'u1' };
  const email: any = { isConfigured: jest.fn().mockReturnValue(over.mail ?? true) };
  const reviews: any = { openFor: jest.fn().mockResolvedValue(null), getPending: jest.fn(), decide: jest.fn() };
  const service = new PersonPortalAccessService({ client } as any, tenantContext, audit, access, portalAccess, email, reviews);
  return { service, client, tx, access, audit, portalAccess, email };
}

const open = (over: Record<string, unknown> = {}) => ({
  id: 'al-1', email: 'vera@ejemplo.test', personId: 'p1', purpose: 'PortalInvitation', sendCount: 1, lastSentAt: new Date('2026-12-02T10:00:00Z'),
  expiresAt: new Date(Date.now() + 86_400_000), ...over,
});

describe('PersonPortalAccessService', () => {
  describe('invite', () => {
    it('CP-4465 — emite el enlace con el correo de la ficha en minúsculas, lo manda y lo audita; el enlace vuelve solo si el correo no sale', async () => {
      const queued = build({ emailQueued: true });
      const sent = await queued.service.invite('p1');
      expect(queued.access.issuePortal).toHaveBeenCalledWith(
        { tenantId: 't1', actorId: 'u1', personId: 'p1', email: 'vera@ejemplo.test', purpose: 'PortalInvitation' },
        { forSend: true },
      );
      expect(sent).toMatchObject({ id: 'al-1', personId: 'p1', emailQueued: true });
      expect(sent.link).toBeUndefined();
      expect(sent.token).toBeUndefined();
      expect(queued.audit.record.mock.calls[0][1]).toMatchObject({ entity: 'AccessLink', entityId: 'al-1', metadata: { operation: 'portal-access-invite', personId: 'p1' } });
      expect(JSON.stringify(queued.audit.record.mock.calls)).not.toContain('tok');

      const manual = await build({ emailQueued: false }).service.invite('p1');
      expect(manual).toMatchObject({ emailQueued: false, token: 'tok', link: 'https://app.test/activar#t=tok' });
    });

    it('CP-4465 — rechaza lo que no se puede invitar, con su código', async () => {
      await expect(build({ person: null }).service.invite('p1')).rejects.toMatchObject({ response: { error: 'PERSON_NOT_FOUND' } });
      await expect(build({ person: { id: 'p1', email: 'a@b.test', deletedAt: new Date() } }).service.invite('p1')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
      await expect(build({ person: { id: 'p1', email: '  ', deletedAt: null } }).service.invite('p1')).rejects.toMatchObject({ response: { error: 'PERSON_NO_EMAIL' } });
      await expect(build({ credential: { id: 'c' } }).service.invite('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_ALREADY_ACTIVE' } });
      await expect(build({ portals: { inquilino: false, titular: false } }).service.invite('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_NOT_APPLICABLE' } });
      const taken = await build({ taken: { person: { firstName: 'Ana', lastName: 'Portal' } } }).service.invite('p1').catch((e) => e);
      expect(taken.getStatus()).toBe(409);
      expect(taken.getResponse()).toMatchObject({ error: 'PORTAL_EMAIL_IN_USE', params: { name: 'Ana Portal' } });
    });

    it('CP-4465 — un acceso activo requiere correo de ingreso: sin él se puede invitar de nuevo (la consulta lo exige)', async () => {
      const { service, client } = build();
      await service.invite('p1');
      const activeCheck = client.portalCredential.findFirst.mock.calls.map((c: any) => c[0].where).find((w: any) => w.isActive);
      expect(activeCheck).toEqual({ personId: 'p1', isActive: true, loginEmail: { not: null } });
    });
  });

  describe('resend, revoke y copyLink', () => {
    it('CP-4466 — reenviar y revocar exigen una invitación abierta (404 PORTAL_INVITATION_NOT_FOUND); revocar la deja sin efecto y la audita', async () => {
      await expect(build().service.resend('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_INVITATION_NOT_FOUND' } });
      await expect(build().service.revoke('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_INVITATION_NOT_FOUND' } });
      const ok = build({ open: open() });
      expect(await ok.service.revoke('p1')).toEqual({ id: 'al-1', revoked: true });
      expect(ok.access.revoke).toHaveBeenCalledWith('al-1', 'u1', ['PortalInvitation']);
      expect(ok.audit.record.mock.calls[0][1].metadata.operation).toBe('portal-access-revoke');
      const again = build({ open: open() });
      await again.service.resend('p1');
      expect(again.access.issuePortal).toHaveBeenCalled();
    });

    it('CP-4466 — «Copiar enlace» rota sin mandar, devuelve el enlace aunque haya correo y se audita sin él', async () => {
      const { service, access, audit } = build({ emailQueued: true });
      const copy = await service.copyLink('p1');
      expect(access.issuePortal).toHaveBeenCalledWith({ tenantId: 't1', actorId: 'u1', personId: 'p1', email: 'vera@ejemplo.test', purpose: 'PortalInvitation' });
      expect(access.send).not.toHaveBeenCalled();
      expect(copy).toMatchObject({ emailQueued: false, link: 'https://app.test/activar#t=tok' });
      expect(audit.record.mock.calls[0][1].metadata.operation).toBe('portal-access-link-copy');
      expect(JSON.stringify(audit.record.mock.calls)).not.toContain('activar');
    });
  });

  describe('contraseña nueva de un acceso activo', () => {
    const active = { id: 'c', loginEmail: 'vera@ejemplo.test' };

    it('CP-4473 — manda el enlace al correo de acceso con el presupuesto de las invitaciones y lo audita sin el enlace', async () => {
      const { service, access, audit } = build({ credential: active, emailQueued: true });
      const sent = await service.sendPasswordReset('p1');
      expect(access.issuePortal).toHaveBeenCalledWith(
        { tenantId: 't1', actorId: 'u1', personId: 'p1', email: 'vera@ejemplo.test', purpose: 'PortalPasswordReset' },
        { forSend: true },
      );
      expect(sent.link).toBeUndefined();
      expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { operation: 'portal-access-password-reset-send', personId: 'p1' } });
      expect(JSON.stringify(audit.record.mock.calls)).not.toContain('tok');
    });

    it('CP-4473 — «Copiar enlace» de contraseña nueva rota sin mandar y devuelve el enlace una vez', async () => {
      const { service, access, audit } = build({ credential: active });
      const copy = await service.copyPasswordResetLink('p1');
      expect(access.issuePortal).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'PortalPasswordReset' }));
      expect(access.send).not.toHaveBeenCalled();
      expect(copy).toMatchObject({ emailQueued: false, link: 'https://app.test/activar#t=tok' });
      expect(audit.record.mock.calls[0][1]).toMatchObject({ metadata: { operation: 'portal-access-password-reset-link-copy' } });
    });

    it('CP-4473 — sin un acceso activo con correo, o con la persona eliminada, no se emite nada', async () => {
      await expect(build().service.sendPasswordReset('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_NOT_ACTIVE' } });
      await expect(build({ person: { id: 'p1', email: 'a@b.test', deletedAt: new Date() }, credential: active }).service.copyPasswordResetLink('p1')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
    });
  });

  describe('disable y enable', () => {
    it('CP-4466 — desactivar cierra las sesiones, revoca los enlaces abiertos y lo audita; repetirlo no cambia nada', async () => {
      const on = build({ credential: { id: 'c1', isActive: true } });
      expect(await on.service.disable('p1')).toEqual({ personId: 'p1', isActive: false, revokedSessions: 2 });
      expect(on.tx.portalCredential.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isActive: false } });
      expect(on.access.revokeOpenForPerson).toHaveBeenCalledWith('p1', 'u1', on.tx);
      expect(on.audit.record.mock.calls[0][1].metadata).toMatchObject({ operation: 'portal-access-deactivate', revokedSessions: 2, revokedLinks: 1 });
      const off = build({ credential: { id: 'c1', isActive: false } });
      expect(await off.service.disable('p1')).toEqual({ personId: 'p1', isActive: false, revokedSessions: 0 });
      expect(off.tx.portalCredential.update).not.toHaveBeenCalled();
      await expect(build({ credential: null }).service.disable('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_ACCESS_NOT_FOUND' } });
      await expect(build({ person: null }).service.disable('p1')).rejects.toMatchObject({ response: { error: 'PERSON_NOT_FOUND' } });
    });

    it('CP-4466 — reactivar necesita el correo de ingreso y una persona viva', async () => {
      const ok = build({ credential: { id: 'c1', isActive: false, loginEmail: 'vera@ejemplo.test', emailVerifiedAt: new Date() } });
      expect(await ok.service.enable('p1')).toEqual({ personId: 'p1', isActive: true });
      expect(ok.tx.portalCredential.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isActive: true } });
      expect(ok.audit.record.mock.calls[0][1].metadata.operation).toBe('portal-access-enable');
      expect(ok.access.startVerificationQuietly).not.toHaveBeenCalled();
      // Un acceso que nunca probó su correo vuelve pendiente y se le manda la verificación.
      const unproven = build({ credential: { id: 'c1', isActive: false, loginEmail: 'vera@ejemplo.test', emailVerifiedAt: null, emailVerificationPending: false } });
      expect(await unproven.service.enable('p1')).toEqual({ personId: 'p1', isActive: true });
      expect(unproven.tx.portalCredential.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isActive: true, emailVerificationPending: true } });
      expect(unproven.access.startVerificationQuietly).toHaveBeenCalledWith({ tenantId: 't1', personId: 'p1', email: 'vera@ejemplo.test', actorId: 'u1' });
      expect(await build({ credential: { id: 'c1', isActive: true, loginEmail: 'x@y.test' } }).service.enable('p1')).toEqual({ personId: 'p1', isActive: true });
      await expect(build({ credential: { id: 'c1', isActive: false, loginEmail: null } }).service.enable('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_NEEDS_INVITATION' } });
      await expect(build({ credential: null }).service.enable('p1')).rejects.toMatchObject({ response: { error: 'PORTAL_ACCESS_NOT_FOUND' } });
      await expect(build({ person: { id: 'p1', email: 'a@b.test', deletedAt: new Date() } }).service.enable('p1')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
    });
  });

  describe('view', () => {
    it('CP-4459 — dice los portales, el correo de ingreso y por qué no se puede invitar', async () => {
      const none = await build({ person: { id: 'p1', email: null, deletedAt: null } }).service.view('p1');
      expect(none).toMatchObject({ hasAccess: false, isActive: false, loginEmail: null, email: null, invitation: null, resetPending: false, blocker: 'NO_EMAIL' });
      expect((await build({ portals: { inquilino: false, titular: false } }).service.view('p1')).blocker).toBe('NO_PORTAL');
      expect((await build({ person: { id: 'p1', email: 'a@b.test', deletedAt: new Date() } }).service.view('p1')).blocker).toBe('DELETED');
      const active = await build({ credential: { isActive: true, loginEmail: 'vera@ejemplo.test', lastLoginAt: new Date('2026-12-01T10:00:00Z') } }).service.view('p1');
      expect(active).toMatchObject({ hasAccess: true, isActive: true, loginEmail: 'vera@ejemplo.test', blocker: 'ALREADY_ACTIVE', lastLoginAt: '2026-12-01T10:00:00.000Z' });
      const noEmail = await build({ credential: { isActive: true, loginEmail: null, lastLoginAt: null } }).service.view('p1');
      expect(noEmail.blocker).toBeNull();
    });

    it.each([
      [{ status: 'Pending', statusReason: null, error: null }, 'sending'],
      [{ status: 'Pending', statusReason: 'PROVIDER_NOT_CONFIGURED', error: null }, 'noMailService'],
      [{ status: 'Sending', statusReason: null, error: null }, 'sending'],
      [{ status: 'Sent', statusReason: null, error: null }, 'sent'],
      [{ status: 'Read', statusReason: null, error: null }, 'sent'],
      [{ status: 'Delivered', statusReason: null, error: null }, 'delivered'],
      [{ status: 'Failed', statusReason: null, error: 'BOUNCED: lleno' }, 'bounced'],
      [{ status: 'Failed', statusReason: null, error: 'invalid_to_address' }, 'failed'],
      [{ status: 'Blocked', statusReason: 'OPTED_OUT', error: null }, 'optedOut'],
      [{ status: 'Blocked', statusReason: 'NOT_IN_ALLOWLIST', error: null }, 'failed'],
      [{ status: 'Cancelled', statusReason: 'LINK_ROTATED', error: null }, 'notSent'],
    ])('CP-4470 — el estado del último mensaje %j se muestra como «%s»', async (message, delivery) => {
      const view = await build({ open: open(), message }).service.view('p1');
      expect(view.invitation).toMatchObject({ id: 'al-1', delivery, sendCount: 1, lastSentAt: '2026-12-02T10:00:00.000Z' });
    });

    it('CP-4470 — sin mensaje en la bandeja: sin servicio de correo, baja del correo o todavía sin mandar; vencida gana a todo', async () => {
      expect((await build({ open: open(), mail: false }).service.view('p1')).invitation?.delivery).toBe('noMailService');
      expect((await build({ open: open(), optedOut: true }).service.view('p1')).invitation?.delivery).toBe('optedOut');
      expect((await build({ open: open() }).service.view('p1')).invitation?.delivery).toBe('notSent');
      const expired = await build({ open: open({ expiresAt: new Date('2020-01-01') }), message: { status: 'Sent', statusReason: null, error: null } }).service.view('p1');
      expect(expired.invitation?.delivery).toBe('expired');
    });

    it('CP-4466 — un restablecimiento abierto y vigente se informa; uno vencido no', async () => {
      const { service, access } = build();
      access.findOpenForPerson.mockImplementation(async (_id: string, purpose: string) =>
        purpose === 'PortalPasswordReset' ? open({ purpose, expiresAt: new Date(Date.now() + 3_600_000) }) : null,
      );
      expect((await service.view('p1')).resetPending).toBe(true);
      access.findOpenForPerson.mockImplementation(async (_id: string, purpose: string) =>
        purpose === 'PortalPasswordReset' ? open({ purpose, expiresAt: new Date('2020-01-01') }) : null,
      );
      expect((await service.view('p1')).resetPending).toBe(false);
    });
  });
});
