import { describe, expect, it } from 'vitest';
import { today } from './today';

describe('today', () => {
  it('CP-2151 — a las 22:00 de Buenos Aires sigue siendo el mismo día aunque en UTC ya sea el siguiente', () => {
    expect(today(new Date('2026-11-30T01:00:00Z'))).toBe('2026-11-29');
  });

  it('CP-2151 — de día coincide con el día de UTC', () => {
    expect(today(new Date('2026-11-29T15:00:00Z'))).toBe('2026-11-29');
  });
});
