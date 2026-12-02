import { hashRefreshToken } from './refresh-token-hash';

describe('hashRefreshToken (CP-4554)', () => {
  it('es el SHA-256 en hexadecimal: 64 caracteres, estable y distinto del valor', () => {
    const token = '3f2a6c1e-8b4d-4f6a-9c2e-5d7b1a0e4c11';
    const hash = hashRefreshToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(token)).toBe(hash);
    expect(hash).not.toBe(token);
    // El valor que calcula la migración con `encode(sha256(convert_to(token, 'UTF8')), 'hex')`.
    expect(hashRefreshToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('dos tokens distintos no comparten hash', () => {
    expect(hashRefreshToken('a')).not.toBe(hashRefreshToken('b'));
  });
});
