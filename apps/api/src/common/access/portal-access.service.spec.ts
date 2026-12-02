import { PortalAccessService } from './portal-access.service';

function build(found: { tenancy?: boolean; ownership?: boolean; lessor?: boolean; statement?: boolean } = {}) {
  const hit = (v?: boolean) => jest.fn().mockResolvedValue(v ? { id: 'x' } : null);
  const baseClient = {
    contractPerson: { findFirst: hit(found.tenancy) },
    propertyOwnership: { findFirst: hit(found.ownership) },
    contractLessor: { findFirst: hit(found.lessor) },
    ownerStatement: { findFirst: hit(found.statement) },
  };
  return { service: new PortalAccessService({ baseClient } as any), baseClient };
}

describe('PortalAccessService', () => {
  const at = new Date('2026-12-02T12:00:00Z');

  it('CP-4464 — sin nada vigente no accede a ningún portal', async () => {
    expect(await build().service.accessFor('p', 't', at)).toEqual({ inquilino: false, titular: false });
  });

  it('CP-4464 — es inquilina por un contrato que no está en borrador, de su inmobiliaria y con su rol', async () => {
    const { service, baseClient } = build({ tenancy: true });
    expect(await service.accessFor('p', 't', at)).toEqual({ inquilino: true, titular: false });
    expect(baseClient.contractPerson.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: 't',
      personId: 'p',
      role: 'Inquilino',
      contract: { status: { not: 'Borrador' } },
    });
  });

  it.each([
    ['una titularidad vigente', { ownership: true }],
    ['un contrato como locadora vigente', { lessor: true }],
    ['un estado de cuenta emitido', { statement: true }],
  ])('CP-4464 — es titular con %s', async (_name, found) => {
    expect(await build(found).service.accessFor('p', 't', at)).toEqual({ inquilino: false, titular: true });
  });

  it('CP-4464 — las consultas piden lo vigente a la fecha, la propiedad no eliminada y solo estados emitidos o enviados', async () => {
    const { service, baseClient } = build();
    await service.accessFor('p', 't', at);
    expect(baseClient.propertyOwnership.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: 't',
      personId: 'p',
      AND: [{ OR: [{ since: null }, { since: { lte: at } }] }, { OR: [{ until: null }, { until: { gt: at } }] }],
      property: { deletedAt: null },
    });
    expect(baseClient.contractLessor.findFirst.mock.calls[0][0].where).toMatchObject({
      validFrom: { lte: at },
      OR: [{ validTo: null }, { validTo: { gt: at } }],
      contract: { status: { not: 'Borrador' } },
    });
    expect(baseClient.ownerStatement.findFirst.mock.calls[0][0].where.status).toEqual({ in: ['Emitido', 'Enviado'] });
  });

  it('CP-4464 — el nombre del portal para el correo: inquilinos, titulares o clientes', () => {
    const { service } = build();
    expect(service.portalName({ inquilino: true, titular: false })).toBe('portal de inquilinos');
    expect(service.portalName({ inquilino: false, titular: true })).toBe('portal de titulares');
    expect(service.portalName({ inquilino: true, titular: true })).toBe('portal de clientes');
  });
});
