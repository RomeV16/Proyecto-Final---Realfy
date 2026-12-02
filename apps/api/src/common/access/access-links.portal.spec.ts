import { ConflictException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AccessLinksService } from './access-links.service';
import { hashToken } from '../auth/one-time-token';

jest.mock('bcrypt');

/**
 * Enlaces de acceso del portal (A2): emitir, enviar, inspeccionar y activar la invitación y el restablecimiento de una
 * persona (inquilino o titular). Las bases se simulan: lo que se prueba es el orden y las condiciones de cada escritura.
 */
function build(opts: { mailConfigured?: boolean; optedOut?: boolean; open?: any; link?: any; credential?: any; taken?: any; alive?: boolean; claimed?: number } = {}) {
  const accessLink: any = {
    findFirst: jest.fn().mockResolvedValue(opts.open ?? null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(async ({ data }: any) => ({ id: 'al-1', usedAt: null, revokedAt: null, sendCount: 0, ...data })),
    update: jest.fn(async ({ where, data }: any) => ({ ...(opts.open ?? {}), id: where.id, ...data })),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const contactConsent = { findFirst: jest.fn(async () => (opts.optedOut ? { id: 'c', status: 'OptOut', at: new Date() } : null)) };
  const client = { accessLink, contactConsent, messageOutbox: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) } };
  const tx: any = {
    $queryRaw: jest.fn(async (q: any) => (String(q.strings?.join(' ') ?? q).includes('FROM persons') ? (opts.alive === false ? [] : [{ id: 'per-1' }]) : [])),
    accessLinkSend: { count: jest.fn().mockResolvedValue(0), create: jest.fn() },
    tenant: { findUnique: jest.fn().mockResolvedValue({ createdAt: new Date('2020-01-01') }) },
    accessLink: {
      findUnique: jest.fn().mockResolvedValue({ usedAt: null, revokedAt: null, tokenHash: opts.link?.tokenHash }),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValueOnce({ count: opts.claimed ?? 1 }).mockResolvedValue({ count: 0 }),
    },
    portalCredential: {
      findUnique: jest.fn().mockResolvedValue(opts.credential ?? null),
      findFirst: jest.fn().mockResolvedValue(opts.taken ?? null),
      create: jest.fn().mockResolvedValue({ id: 'cred-new' }),
      update: jest.fn().mockResolvedValue({}),
    },
    portalRefreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  const baseClient: any = {
    accessLink: { findUnique: jest.fn().mockResolvedValue(opts.link ?? null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    messageOutbox: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    tenant: { findUnique: jest.fn().mockResolvedValue({ name: 'Inmobiliaria Sur' }) },
    person: { findFirst: jest.fn().mockResolvedValue({ id: 'per-1' }) },
    portalCredential: { findFirst: jest.fn().mockResolvedValue(opts.credential ?? null) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const config: any = { get: (k: string) => (k === 'WEB_BASE_URL' ? 'https://app.example.com' : undefined) };
  const email: any = { isConfigured: jest.fn().mockReturnValue(opts.mailConfigured ?? true) };
  const outbox: any = { enqueueTransactional: jest.fn().mockResolvedValue({ id: 'm', status: 'Pending', statusReason: null, created: true }) };
  const portalAccess: any = {
    accessFor: jest.fn().mockResolvedValue({ inquilino: false, titular: true }),
    portalName: jest.fn().mockReturnValue('portal de titulares'),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new AccessLinksService({ client, baseClient } as any, config, email, outbox, portalAccess, audit, { getTenantId: () => 't1', setTenantId: jest.fn() } as any);
  return { service, accessLink, client, baseClient, tx, outbox, portalAccess, contactConsent, audit };
}

const input = { tenantId: 't1', actorId: 'me', personId: 'per-1', email: ' Vera@Ejemplo.COM ', purpose: 'PortalInvitation' as const };

describe('AccessLinksService — portal', () => {
  describe('issuePortal', () => {
    it('CP-4452 — guarda solo el hash, el correo en minúsculas y la persona; la invitación vale 7 días y el restablecimiento 1 hora', async () => {
      const { service, accessLink } = build();
      const invitation = await service.issuePortal(input);
      const data = accessLink.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ tenantId: 't1', purpose: 'PortalInvitation', email: 'vera@ejemplo.com', personId: 'per-1', createdById: 'me' });
      expect(data.tokenHash).toBe(hashToken(invitation.token));
      expect(invitation.url).toBe(`https://app.example.com/activar#t=${encodeURIComponent(invitation.token)}`);
      expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);

      const reset = await service.issuePortal({ ...input, actorId: null, purpose: 'PortalPasswordReset' });
      const resetData = accessLink.create.mock.calls[1][0].data;
      expect(resetData.createdById).toBeNull();
      expect(resetData.expiresAt.getTime()).toBeLessThan(Date.now() + 61 * 60000);
      expect(reset.link.purpose).toBe('PortalPasswordReset');
    });

    it('CP-4452 — con una abierta (también vencida) la reutiliza rotando el token y cancela el correo que no salió', async () => {
      const open = { id: 'al-9', tenantId: 't1', purpose: 'PortalInvitation', personId: 'per-1', tokenHash: 'viejo', sendCount: 1, expiresAt: new Date('2020-01-01') };
      const { service, accessLink, baseClient } = build({ open });
      const issued = await service.issuePortal(input);
      expect(accessLink.create).not.toHaveBeenCalled();
      expect(accessLink.update.mock.calls[0][0].data.tokenHash).toBe(hashToken(issued.token));
      expect(accessLink.update.mock.calls[0][0].data.tokenHash).not.toBe('viejo');
      expect(baseClient.messageOutbox.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'Cancelled', statusReason: 'LINK_ROTATED', vars: {} }) }));
    });

    it('CP-4472 — un restablecimiento vencido se revoca y se emite uno nuevo con el contador en cero (el tope por enlace no bloquea para siempre)', async () => {
      const open = { id: 'al-r', tenantId: 't1', purpose: 'PortalPasswordReset', personId: 'per-1', tokenHash: 'viejo', sendCount: 5, expiresAt: new Date('2020-01-01') };
      const { service, accessLink, tx, baseClient } = build({ open });
      accessLink.updateMany = jest.fn().mockResolvedValue({ count: 1 });
      await service.issuePortal({ ...input, actorId: null, purpose: 'PortalPasswordReset' }, { forSend: true, sendKind: 'reset' });
      expect(accessLink.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'al-r' }), data: expect.objectContaining({ revokedAt: expect.any(Date) }) }));
      expect(baseClient.messageOutbox.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ statusReason: 'LINK_EXPIRED' }) }));
      expect(accessLink.create.mock.calls[0][0].data).toMatchObject({ sendCount: 1 });
      expect(accessLink.update).not.toHaveBeenCalled();
      expect(tx.accessLinkSend.create).toHaveBeenCalledWith({ data: { tenantId: 't1', accessLinkId: null, kind: 'reset' } });
    });

    it('CP-4452 — dos pedidos a la vez para la misma persona: la violación del índice único parcial responde 409', async () => {
      const { service, accessLink } = build();
      accessLink.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
      await expect(service.issuePortal(input)).rejects.toMatchObject({ response: { error: 'INVITATION_ALREADY_PENDING' } });
    });
  });

  describe('send', () => {
    const issued = (purpose: string) => ({
      link: { id: 'al-1', tenantId: 't1', purpose, email: 'vera@ejemplo.com', personId: 'per-1', tokenHash: 'abcdef0123456789zz' } as any,
      token: 'tok',
      url: 'https://app.example.com/activar#t=tok',
    });

    it('CP-4453 — la invitación del portal sale por la puerta transaccional con la persona, el portal y la inmobiliaria', async () => {
      const { service, outbox } = build();
      expect(await service.send(issued('PortalInvitation'), 'me')).toBe(true);
      expect(outbox.enqueueTransactional).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          templateKey: 'portal_invitation',
          personId: 'per-1',
          to: 'vera@ejemplo.com',
          relatedType: 'AccessLink',
          relatedId: 'al-1',
          vars: { link: 'https://app.example.com/activar#t=tok', portalName: 'portal de titulares', agency: 'Inmobiliaria Sur' },
          idempotencyKey: 'AccessLink:al-1:abcdef0123456789',
        }),
      );
    });

    it('CP-4453 — el restablecimiento usa su plantilla, sin portal', async () => {
      const { service, outbox } = build();
      await service.send(issued('PortalPasswordReset'), null);
      expect(outbox.enqueueTransactional.mock.calls[0][1]).toMatchObject({ templateKey: 'portal_password_reset', vars: { agency: 'Inmobiliaria Sur' } });
    });

    it('CP-4453 — con la baja explícita del correo no se encola (el enlace vuelve en la respuesta) y sin servicio de correo tampoco', async () => {
      const optedOut = build({ optedOut: true });
      expect(await optedOut.service.send(issued('PortalInvitation'), 'me')).toBe(false);
      expect(optedOut.outbox.enqueueTransactional).not.toHaveBeenCalled();
      const noMail = build({ mailConfigured: false });
      expect(await noMail.service.send(issued('PortalInvitation'), 'me')).toBe(false);
      expect(noMail.outbox.enqueueTransactional).not.toHaveBeenCalled();
    });
  });

  describe('inspect', () => {
    const link = (over: Record<string, unknown> = {}) => ({
      id: 'al-1', tenantId: 't1', purpose: 'PortalInvitation', email: 'vera@ejemplo.com', personId: 'per-1',
      tokenHash: hashToken('tok'), usedAt: null, revokedAt: null, expiresAt: new Date(Date.now() + 86400000), ...over,
    });

    it('CP-4454 — dice a qué portales entra la persona, sin pedir nombre, con el correo tapado', async () => {
      const { service } = build({ link: link() });
      expect(await service.inspect('tok')).toEqual({
        purpose: 'PortalInvitation',
        agencyName: 'Inmobiliaria Sur',
        emailMasked: 'v***@ejemplo.com',
        needsName: false,
        portals: { inquilino: false, titular: true },
      });
    });

    it('CP-4454 — el enlace de una persona eliminada es inválido; el restablecimiento sin acceso activo también', async () => {
      const gone = build({ link: link() });
      gone.baseClient.person.findFirst.mockResolvedValue(null);
      await expect(gone.service.inspect('tok')).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      const reset = build({ link: link({ purpose: 'PortalPasswordReset' }), credential: null });
      await expect(reset.service.inspect('tok')).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
    });
  });

  describe('complete (portal)', () => {
    const link = (over: Record<string, unknown> = {}) => ({
      id: 'al-1', tenantId: 't1', purpose: 'PortalInvitation', email: 'vera@ejemplo.com', personId: 'per-1',
      tokenHash: hashToken('tok'), usedAt: null, revokedAt: null, expiresAt: new Date(Date.now() + 86400000), ...over,
    });
    const body = { token: 'tok', password: 'ClaveSegura123' };

    beforeEach(() => {
      (bcrypt.hash as jest.Mock).mockResolvedValue('hash-nuevo');
    });

    it('CP-4455 — la invitación crea la credencial con el correo de acceso del enlace, cierra las sesiones y deja sin efecto los demás enlaces', async () => {
      const { service, tx, audit } = build({ link: link({ deliveredToEmail: 'vera@ejemplo.com' }) });
      expect(await service.complete(body)).toEqual({ kind: 'portal', personId: 'per-1', tenantId: 't1', emailVerificationPending: false });
      expect(tx.accessLink.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'al-1', tokenHash: hashToken('tok'), usedAt: null, revokedAt: null, expiresAt: { gt: expect.any(Date) } },
        data: { usedAt: expect.any(Date) },
      });
      expect(tx.portalCredential.create).toHaveBeenCalledWith({
        data: { personId: 'per-1', tenantId: 't1', passwordHash: 'hash-nuevo', isActive: true, loginEmail: 'vera@ejemplo.com', emailVerificationPending: false, emailVerifiedAt: expect.any(Date) },
      });
      expect(tx.portalRefreshToken.updateMany).toHaveBeenCalledWith({ where: { personId: 'per-1', isRevoked: false }, data: { isRevoked: true, expiresAt: expect.any(Date) } });
      expect(tx.accessLink.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: expect.objectContaining({ personId: 'per-1', id: { not: 'al-1' } }) }));
      // La activación queda en la bitácora, sin el token ni la contraseña.
      expect(audit.record).toHaveBeenCalledWith(tx, expect.objectContaining({
        entity: 'PortalCredential', tenantId: 't1', userId: null,
        metadata: expect.objectContaining({ operation: 'portal-access-complete', personId: 'per-1', accessLinkId: 'al-1' }),
      }));
      expect(JSON.stringify(audit.record.mock.calls)).not.toContain('hash-nuevo');
    });

    it('CP-4455 — con una credencial previa (inactiva) la reactiva con la contraseña nueva y el correo del enlace', async () => {
      const { service, tx } = build({ link: link({ deliveredToEmail: 'vera@ejemplo.com' }), credential: { id: 'cred-1', isActive: false } });
      await service.complete(body);
      expect(tx.portalCredential.create).not.toHaveBeenCalled();
      expect(tx.portalCredential.update).toHaveBeenCalledWith({
        where: { id: 'cred-1' },
        data: { passwordHash: 'hash-nuevo', isActive: true, loginEmail: 'vera@ejemplo.com', emailVerificationPending: false, emailVerifiedAt: expect.any(Date) },
      });
    });

    it('CP-4455 — el correo en uso por otra persona de cualquier inmobiliaria responde EMAIL_IN_USE, no crea nada y gasta el enlace', async () => {
      const { service, tx, baseClient } = build({ link: link(), taken: { id: 'otra' } });
      await expect(service.complete(body)).rejects.toBeInstanceOf(ConflictException);
      expect(tx.portalCredential.create).not.toHaveBeenCalled();
      expect(baseClient.accessLink.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'al-1', usedAt: null, revokedAt: null }, data: { revokedAt: expect.any(Date) } }));
    });

    it('CP-4455 — el restablecimiento solo cambia la contraseña de un acceso activo; uno desactivado no se reactiva', async () => {
      const ok = build({ link: link({ purpose: 'PortalPasswordReset' }), credential: { id: 'cred-1', isActive: true } });
      await ok.service.complete(body);
      expect(ok.tx.portalCredential.update).toHaveBeenCalledWith({ where: { id: 'cred-1' }, data: { passwordHash: 'hash-nuevo' } });
      expect(ok.tx.portalCredential.findFirst).not.toHaveBeenCalled();

      const off = build({ link: link({ purpose: 'PortalPasswordReset' }), credential: { id: 'cred-1', isActive: false } });
      await expect(off.service.complete(body)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      expect(off.tx.portalCredential.update).not.toHaveBeenCalled();
    });

    it('CP-4455 — la persona se bloquea viva dentro de la transacción: si se eliminó, el enlace es inválido y no se crea nada', async () => {
      const { service, tx } = build({ link: link(), alive: false });
      await expect(service.complete(body)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      const sql = String(tx.$queryRaw.mock.calls.map((c: any) => c[0].strings?.join(' ') ?? c[0]).join('\n'));
      expect(sql).toMatch(/FOR UPDATE/);
      expect(sql).toMatch(/"deletedAt" IS NULL/);
      expect(tx.portalCredential.create).not.toHaveBeenCalled();
    });

    it('CP-4455 — el reclamo es atómico: si otro pedido gastó el enlace, responde usado y no toca la credencial', async () => {
      const { service, tx } = build({ link: link(), claimed: 0 });
      tx.accessLink.findUnique.mockResolvedValue({ usedAt: new Date(), revokedAt: null, tokenHash: hashToken('tok') });
      await expect(service.complete(body)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_USED' } });
      expect(tx.portalCredential.create).not.toHaveBeenCalled();
    });

    it('CP-4455 — los alias de cada puerta no activan los enlaces de la otra', async () => {
      const staff = build({ link: link({ purpose: 'StaffInvitation', personId: null }) });
      await expect(staff.service.complete(body, 'portal')).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      const portal = build({ link: link() });
      await expect(portal.service.complete(body, 'staff')).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
    });
  });

  describe('revokeOpenForPerson', () => {
    it('CP-4456 — revoca los enlaces del portal abiertos de la persona y cancela lo que seguía en cola', async () => {
      const { service, accessLink, baseClient } = build();
      accessLink.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
      expect(await service.revokeOpenForPerson('per-1', 'me')).toBe(1);
      expect(accessLink.findMany.mock.calls[0][0].where).toMatchObject({ personId: 'per-1', purpose: { in: ['PortalInvitation', 'PortalPasswordReset', 'EmailVerification'] }, usedAt: null, revokedAt: null });
      expect(baseClient.messageOutbox.updateMany).toHaveBeenCalledTimes(2);
    });
  });
});
