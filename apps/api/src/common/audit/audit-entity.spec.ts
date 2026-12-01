import { deriveEntity, entityAliases, legacyEntity, resolveAuditTarget } from './audit-entity';

describe('nombre de entidad de la auditoría', () => {
  it('CP-1610 — el mapa da el nombre del modelo y no el plural sin la "s"', () => {
    expect(deriveEntity('/api/properties/abc')).toBe('Property');
    expect(deriveEntity('/api/ticket-categories')).toBe('TicketCategory');
    expect(deriveEntity('/api/liquidaciones/1/line-items/2')).toBe('Liquidacion');
    expect(deriveEntity('/api/import/batches?dryRun=1')).toBe('ImportBatch');
    expect(deriveEntity('/api/contracts/1/lessors')).toBe('Contract');
  });

  it('CP-1610 — una ruta sin mapear conserva la regla anterior', () => {
    expect(deriveEntity('/api/widgets/1')).toBe('Widget');
    expect(deriveEntity('/api/ticket-widgets')).toBe('Ticket-widget');
    expect(deriveEntity('/api/bills-intake')).toBe('BillDocument');
    expect(deriveEntity('/api/')).toBe('Unknown');
    expect(legacyEntity('properties')).toBe('Propertie');
  });

  it('CP-1611 — los nombres viejos y los nuevos de una entidad se buscan juntos', () => {
    expect(entityAliases('Property').sort()).toEqual(['Propertie', 'Property']);
    expect(entityAliases('Propertie').sort()).toEqual(['Propertie', 'Property']);
    expect(entityAliases('TicketCategory').sort()).toEqual(['Ticket-categorie', 'TicketCategory']);
    expect(entityAliases('Contract')).toEqual(['Contract']);
    expect(entityAliases('Algo')).toEqual(['Algo']);
  });
});

describe('rutas anidadas', () => {
  it('CP-1627 — una colección anidada resuelve el hijo, su id y el padre', () => {
    expect(
      resolveAuditTarget('/api/properties/:id/media/:mediaId', '/api/properties/p1/media/m1', { id: 'p1', mediaId: 'm1' }),
    ).toEqual({
      entity: 'PropertyMedia',
      entityId: 'm1',
      parent: { entity: 'Property', id: 'p1' },
      route: '/api/properties/:id/media/:mediaId',
    });
    expect(resolveAuditTarget('/api/properties/:id/operations/:opId/state', '/x', { id: 'p1', opId: 'o1' })).toMatchObject({
      entity: 'PropertyOperation',
      entityId: 'o1',
    });
  });

  it('CP-3854 — quitar una tasación o una titularidad se registra sobre la fila quitada, con la propiedad como padre', () => {
    expect(
      resolveAuditTarget('/api/properties/:propertyId/valuations/:valuationId', '/x', { propertyId: 'p1', valuationId: 'v1' }),
    ).toMatchObject({ entity: 'PropertyValuation', entityId: 'v1', parent: { entity: 'Property', id: 'p1' } });
    expect(resolveAuditTarget('/api/properties/:propertyId/valuations', '/x', { propertyId: 'p1' })).toEqual({ entity: 'Property' });
    expect(
      resolveAuditTarget('/api/properties/:id/ownerships/:ownershipId', '/x', { id: 'p1', ownershipId: 'o1' }),
    ).toMatchObject({ entity: 'PropertyOwnership', entityId: 'o1', parent: { entity: 'Property', id: 'p1' } });
  });

  it('CP-1627 — una ruta de un solo recurso, o una acción sobre el padre, conserva la entidad del padre', () => {
    expect(resolveAuditTarget('/api/persons/:id', '/api/persons/p1', { id: 'p1' })).toEqual({ entity: 'Person' });
    expect(resolveAuditTarget('/api/contracts/:id/activate', '/x', { id: 'c1' })).toEqual({ entity: 'Contract' });
    expect(resolveAuditTarget('/api/invoices/issuers/:id', '/x', { id: 'i1' })).toEqual({ entity: 'ArcaIssuer' });
    expect(resolveAuditTarget(undefined, '/api/persons/p1/roles/r1', {})).toEqual({ entity: 'Person' });
  });
});
