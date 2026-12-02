import { generationConcurrency, poolConnectionLimit } from './generation-concurrency';

describe('generationConcurrency', () => {
  it.each([
    [1, 1],
    [3, 1],
    [4, 1],
    [8, 2],
    [15, 3],
    [16, 4],
    [100, 4],
  ])('CP-4098 — con connection_limit=%i procesa %i contratos a la vez', (limit, expected) => {
    expect(generationConcurrency(limit)).toBe(expected);
  });

  it('CP-4098 — lee connection_limit de DATABASE_URL y, sin él, usa el pool por defecto de Prisma', () => {
    expect(poolConnectionLimit('postgresql://u:p@h:5432/realfy?connection_limit=15&pool_timeout=10')).toBe(15);
    expect(poolConnectionLimit('postgresql://u:p@h:5432/realfy?schema=public&connection_limit=8')).toBe(8);
    expect(poolConnectionLimit('postgresql://u:p@h:5432/realfy')).toBeGreaterThanOrEqual(3);
    expect(poolConnectionLimit('postgresql://u:p@h:5432/realfy?connection_limit=0')).toBeGreaterThanOrEqual(3);
    expect(poolConnectionLimit(undefined)).toBeGreaterThanOrEqual(3);
  });
});
