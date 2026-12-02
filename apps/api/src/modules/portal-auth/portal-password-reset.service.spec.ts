import { PortalPasswordResetService, RESET_COOLDOWN_MS } from './portal-password-reset.service';

function build(opts: { credential?: any; mail?: boolean; issueFails?: boolean; open?: any } = {}) {
  const prisma: any = { baseClient: { portalCredential: { findFirst: jest.fn().mockResolvedValue(opts.credential ?? null) } } };
  const tenantContext: any = { setTenantId: jest.fn() };
  const access: any = {
    findOpenForPerson: jest.fn().mockResolvedValue(opts.open ?? null),
    issuePortal: opts.issueFails
      ? jest.fn().mockRejectedValue(new Error('tope'))
      : jest.fn().mockResolvedValue({ link: { id: 'al-1' }, token: 'tok', url: 'u' }),
    send: jest.fn().mockResolvedValue(true),
  };
  const email: any = { isConfigured: jest.fn().mockReturnValue(opts.mail ?? true) };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new PortalPasswordResetService(prisma, tenantContext, access, email, audit), prisma, tenantContext, access, audit };
}

const CREDENTIAL = { personId: 'per-1', tenantId: 't1', loginEmail: 'vera@ejemplo.test' };

describe('PortalPasswordResetService', () => {
  it('CP-4467 — con un acceso activo emite el enlace de 1 hora con la inmobiliaria de la credencial, con el presupuesto de restablecimientos, y lo manda', async () => {
    const { service, access, tenantContext, prisma } = build({ credential: CREDENTIAL });
    await service.process(' Vera@Ejemplo.TEST ');
    expect(prisma.baseClient.portalCredential.findFirst.mock.calls[0][0].where).toEqual({
      loginEmail: 'vera@ejemplo.test',
      isActive: true,
      person: { deletedAt: null },
    });
    expect(tenantContext.setTenantId).toHaveBeenCalledWith('t1');
    expect(access.issuePortal).toHaveBeenCalledWith(
      { tenantId: 't1', actorId: null, personId: 'per-1', email: 'vera@ejemplo.test', purpose: 'PortalPasswordReset' },
      { forSend: true, sendKind: 'reset' },
    );
    expect(access.send).toHaveBeenCalledWith(expect.anything(), null);
  });

  it('CP-4474 — el pedido queda en la bitácora sin el token ni el correo', async () => {
    const { service, audit, prisma } = build({ credential: CREDENTIAL });
    await service.process('vera@ejemplo.test');
    expect(audit.record).toHaveBeenCalledWith(
      prisma.baseClient,
      expect.objectContaining({ entity: 'PortalCredential', tenantId: 't1', userId: null, metadata: { operation: 'portal-password-reset-request', personId: 'per-1', accessLinkId: 'al-1' } }),
    );
    const dump = JSON.stringify(audit.record.mock.calls[0][1]);
    expect(dump).not.toContain('tok');
    expect(dump).not.toContain('vera@ejemplo.test');
  });

  it('CP-4467 — sin acceso, sin servicio de correo o con un tope alcanzado no manda nada y tampoco falla', async () => {
    const none = build();
    await expect(none.service.process('nadie@ejemplo.test')).resolves.toBeUndefined();
    expect(none.access.issuePortal).not.toHaveBeenCalled();
    const noMail = build({ credential: CREDENTIAL, mail: false });
    await noMail.service.process('vera@ejemplo.test');
    expect(noMail.access.issuePortal).not.toHaveBeenCalled();
    const capped = build({ credential: CREDENTIAL, issueFails: true });
    await expect(capped.service.process('vera@ejemplo.test')).resolves.toBeUndefined();
    expect(capped.access.send).not.toHaveBeenCalled();
    expect(capped.audit.record).not.toHaveBeenCalled();
  });

  it('CP-4475 — con un restablecimiento vigente enviado hace menos de 5 minutos no rota ni manda; pasado el enfriamiento, sí', async () => {
    const fresh = { id: 'al-0', expiresAt: new Date(Date.now() + 3_000_000), lastSentAt: new Date(Date.now() - 60_000) };
    const cooling = build({ credential: CREDENTIAL, open: fresh });
    await cooling.service.process('vera@ejemplo.test');
    expect(cooling.access.issuePortal).not.toHaveBeenCalled();
    const later = build({ credential: CREDENTIAL, open: { ...fresh, lastSentAt: new Date(Date.now() - RESET_COOLDOWN_MS - 1000) } });
    await later.service.process('vera@ejemplo.test');
    expect(later.access.issuePortal).toHaveBeenCalledTimes(1);
    const expired = build({ credential: CREDENTIAL, open: { ...fresh, expiresAt: new Date(Date.now() - 1000) } });
    await expired.service.process('vera@ejemplo.test');
    expect(expired.access.issuePortal).toHaveBeenCalledTimes(1);
  });

  it('CP-4467 — un correo mal escrito es un pedido inválido (400) y un pedido válido contesta sin esperar el trabajo', async () => {
    await expect(build().service.request({ email: 'no-es-un-correo' })).rejects.toMatchObject({ status: 400 });
    await expect(build().service.request({})).rejects.toMatchObject({ status: 400 });
    // La respuesta no espera el trabajo: con la búsqueda de la credencial colgada, el pedido igual contesta.
    const { service, prisma } = build({ credential: CREDENTIAL });
    prisma.baseClient.portalCredential.findFirst.mockReturnValue(new Promise(() => undefined));
    await expect(service.request({ email: 'vera@ejemplo.test' })).resolves.toBeUndefined();
  });
});
