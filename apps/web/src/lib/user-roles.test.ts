import { describe, expect, it } from 'vitest';
import { roleLabels } from './user-roles';

const t = Object.assign((key: string) => `«${key}»`, { has: (key: string) => key !== 'Inexistente' });

describe('rótulos de los roles de un usuario (CP-3539)', () => {
  it('CP-3539 — traduce cada rol, en el orden de prioridad, sin repetidos; un valor desconocido se muestra tal cual', () => {
    expect(roleLabels({ roles: ['Ventas', 'Liquidaciones', 'Ventas'] }, t)).toEqual(['«Liquidaciones»', '«Ventas»']);
    expect(roleLabels({ role: 'Gerente' }, t)).toEqual(['«Gerente»']);
    expect(roleLabels({ roles: ['Inexistente'] }, t)).toEqual(['Inexistente']);
    expect(roleLabels(null, t)).toEqual([]);
  });
});
