import { Logger } from '@nestjs/common';
import { normalizeLoginEmail, pickOldestAccount, sameEmail } from './login-email';

describe('correo de ingreso (CP-1667, CP-1671, CP-1673)', () => {
  it('quita espacios de los extremos y pasa a minúsculas', () => {
    expect(normalizeLoginEmail('  Juan.Perez@Ejemplo.COM ')).toBe('juan.perez@ejemplo.com');
  });

  it('compara sin distinguir mayúsculas', () => {
    expect(sameEmail(' A@B.com')).toEqual({ equals: 'a@b.com', mode: 'insensitive' });
  });

  it('CP-1671: escapa `%`, `_` y `\\` para que no valgan como comodines del ILIKE', () => {
    expect(sameEmail('%@x.test').equals).toBe('\\%@x.test');
    expect(sameEmail('juan_perez@x.test').equals).toBe('juan\\_perez@x.test');
    expect(sameEmail('a\\b@x.test').equals).toBe('a\\\\b@x.test');
  });

  it('CP-1673: gana la cuenta más antigua y, a igual fecha, la de menor id; avisa sin datos personales', () => {
    const logger = new Logger('test');
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const vieja = { id: 'b', email: 'ana@x.com', createdAt: new Date('2025-01-01') };
    const nueva = { id: 'a', email: 'Ana@x.com', createdAt: new Date('2026-01-01') };
    const gemela = { id: 'c', email: 'ana@x.com', createdAt: new Date('2025-01-01') };
    expect(pickOldestAccount([nueva, vieja], logger, 'Login')).toBe(vieja);
    expect(pickOldestAccount([gemela, vieja], logger, 'Login')).toBe(vieja);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('ana@x.com');
    warn.mockClear();
    expect(pickOldestAccount([vieja], logger, 'Login')).toBe(vieja);
    expect(pickOldestAccount([], logger, 'Login')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
