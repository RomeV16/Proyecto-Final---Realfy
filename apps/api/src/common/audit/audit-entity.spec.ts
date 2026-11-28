import { deriveEntity, entityAliases, legacyEntity } from './audit-entity';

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
    expect(deriveEntity('/api/bills-intake')).toBe('Bills-intake');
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
