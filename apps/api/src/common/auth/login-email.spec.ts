import { normalizeLoginEmail, pickByTypedEmail, sameEmail } from './login-email';

describe('correo de ingreso (CP-1667)', () => {
  it('quita espacios de los extremos y pasa a minúsculas', () => {
    expect(normalizeLoginEmail('  Juan.Perez@Ejemplo.COM ')).toBe('juan.perez@ejemplo.com');
  });

  it('compara sin distinguir mayúsculas', () => {
    expect(sameEmail(' A@B.com')).toEqual({ equals: 'a@b.com', mode: 'insensitive' });
  });

  it('entre cuentas que difieren en las mayúsculas gana la escrita igual y, si no, la más antigua', () => {
    const vieja = { email: 'ana@x.com', createdAt: new Date('2025-01-01') };
    const nueva = { email: 'Ana@x.com', createdAt: new Date('2026-01-01') };
    expect(pickByTypedEmail([nueva, vieja], ' Ana@x.com')).toBe(nueva);
    expect(pickByTypedEmail([nueva, vieja], 'ANA@x.com')).toBe(vieja);
    expect(pickByTypedEmail([], 'ana@x.com')).toBeUndefined();
  });
});
