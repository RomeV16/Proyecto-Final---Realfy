import { ForbiddenException } from '@nestjs/common';
import { OwnerScopeService } from './owner-scope.service';

const scopeFor = (personId?: string) => new OwnerScopeService({ getPersonId: () => personId } as any);

describe('OwnerScopeService', () => {
  it('la persona sale siempre de la sesión', () => {
    const scope = scopeFor('p1');
    expect(scope.sessionPersonId()).toBe('p1');
    expect(scope.personIds()).toEqual(['p1']);
  });

  it('sin persona en la sesión rechaza', () => {
    expect(() => scopeFor().sessionPersonId()).toThrow(ForbiddenException);
  });

  it('las titularidades vigentes son las ya empezadas y sin fin o con fin futuro, de una propiedad no eliminada', () => {
    const at = new Date('2026-06-01');
    expect(scopeFor('p1').ownershipWhere(at)).toEqual({
      personId: { in: ['p1'] },
      AND: [{ OR: [{ since: null }, { since: { lte: at } }] }, { OR: [{ until: null }, { until: { gt: at } }] }],
      property: { deletedAt: null },
    });
  });

  it('los locadores vigentes son de un contrato en curso, ni borrador ni terminado', () => {
    const at = new Date('2026-06-01');
    const where: any = scopeFor('p1').lessorWhere(at);
    expect(where.personId).toEqual({ in: ['p1'] });
    expect(where.validFrom).toEqual({ lte: at });
    expect(where.contract).toEqual({ status: { not: 'Borrador' }, isActive: true, property: { deletedAt: null } });
  });
});
