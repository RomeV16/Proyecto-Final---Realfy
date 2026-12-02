import { PortalPasswordResetService } from './portal-password-reset.service';

function build(opts: { credential?: any; mail?: boolean; issueFails?: boolean } = {}) {
  const prisma: any = { baseClient: { portalCredential: { findFirst: jest.fn().mockResolvedValue(opts.credential ?? null) } } };
  const tenantContext: any = { setTenantId: jest.fn() };
  const access: any = {
    issuePortal: opts.issueFails
      ? jest.fn().mockRejectedValue(new Error('tope'))
      : jest.fn().mockResolvedValue({ link: { id: 'al-1' }, token: 'tok', url: 'u' }),
    send: jest.fn().mockResolvedValue(true),
  };
  const email: any = { isConfigured: jest.fn().mockReturnValue(opts.mail ?? true) };
  return { service: new PortalPasswordResetService(prisma, tenantContext, access, email), prisma, tenantContext, access };
}

const CREDENTIAL = { personId: 'per-1', tenantId: 't1', loginEmail: 'vera@ejemplo.test' };

describe('PortalPasswordResetService', () => {
  it('CP-4467 — con un acceso activo emite el enlace de 1 hora con la inmobiliaria de la credencial y lo manda', async () => {
    const { service, access, tenantContext, prisma } = build({ credential: CREDENTIAL });
    await service.request({ email: ' Vera@Ejemplo.TEST ' });
    expect(prisma.baseClient.portalCredential.findFirst.mock.calls[0][0].where).toEqual({
      loginEmail: 'vera@ejemplo.test',
      isActive: true,
      person: { deletedAt: null },
    });
    expect(tenantContext.setTenantId).toHaveBeenCalledWith('t1');
    expect(access.issuePortal).toHaveBeenCalledWith(
      { tenantId: 't1', actorId: null, personId: 'per-1', email: 'vera@ejemplo.test', purpose: 'PortalPasswordReset' },
      { forSend: true },
    );
    expect(access.send).toHaveBeenCalledWith(expect.anything(), null);
  });

  it('CP-4467 — sin acceso, sin servicio de correo o con un tope alcanzado no manda nada y tampoco falla', async () => {
    const none = build();
    await expect(none.service.request({ email: 'nadie@ejemplo.test' })).resolves.toBeUndefined();
    expect(none.access.issuePortal).not.toHaveBeenCalled();
    const noMail = build({ credential: CREDENTIAL, mail: false });
    await noMail.service.request({ email: 'vera@ejemplo.test' });
    expect(noMail.access.issuePortal).not.toHaveBeenCalled();
    const capped = build({ credential: CREDENTIAL, issueFails: true });
    await expect(capped.service.request({ email: 'vera@ejemplo.test' })).resolves.toBeUndefined();
    expect(capped.access.send).not.toHaveBeenCalled();
  });

  it('CP-4467 — un correo mal escrito es un pedido inválido (400), no una respuesta que revele nada', async () => {
    await expect(build().service.request({ email: 'no-es-un-correo' })).rejects.toMatchObject({ status: 400 });
    await expect(build().service.request({})).rejects.toMatchObject({ status: 400 });
  });
});
