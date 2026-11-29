import { describe, expect, it } from 'vitest';
import { auditDetail } from './audit-diff';

describe('auditDetail', () => {
  it('con antes y después lista solo los campos que cambiaron', () => {
    const detail = auditDetail({
      before: { name: 'Vieja', city: 'Córdoba', rent: 100 },
      after: { name: 'Nueva', city: 'Córdoba', rent: 120 },
    });
    expect(detail.hasState).toBe(true);
    expect(detail.rows).toEqual([
      { field: 'name', before: 'Vieja', after: 'Nueva' },
      { field: 'rent', before: '100', after: '120' },
    ]);
  });

  it('una alta (solo después) o una baja (solo antes) muestra todos los campos', () => {
    expect(auditDetail({ after: { name: 'Nueva', active: true } }).rows).toEqual([
      { field: 'name', before: null, after: 'Nueva' },
      { field: 'active', before: null, after: 'true' },
    ]);
    expect(auditDetail({ before: { name: 'Vieja' } }).rows).toEqual([{ field: 'name', before: 'Vieja', after: null }]);
  });

  it('los datos sueltos que acompañan al estado se agregan, y los valores anidados salen como JSON', () => {
    const detail = auditDetail({ before: { tags: ['a'] }, after: { tags: ['a', 'b'] }, operation: 'role-change' });
    expect(detail.rows).toEqual([
      { field: 'tags', before: '["a"]', after: '["a","b"]' },
      { field: 'operation', before: null, after: 'role-change' },
    ]);
  });

  it('sin estado lista los datos del pedido tal como se guardaron, con lo enmascarado a la vista', () => {
    const detail = auditDetail({ email: 'ana@correo.test', password: '[REDACTED]', dni: null, nested: { a: 1 } });
    expect(detail.hasState).toBe(false);
    expect(detail.rows).toEqual([
      { field: 'email', before: null, after: 'ana@correo.test' },
      { field: 'password', before: null, after: '[REDACTED]' },
      { field: 'dni', before: null, after: null },
      { field: 'nested', before: null, after: '{"a":1}' },
    ]);
  });

  it('un registro sin contenido o con un valor que no es un objeto no tiene filas', () => {
    expect(auditDetail(null).rows).toEqual([]);
    expect(auditDetail(undefined).rows).toEqual([]);
    expect(auditDetail('texto').rows).toEqual([]);
    expect(auditDetail([1, 2]).rows).toEqual([]);
    expect(auditDetail({ before: 'x', after: 'y' }).rows).toEqual([]);
  });
});
