import { describe, expect, it } from 'vitest';
import { localizedTrend } from './revenue-trend';

describe('localizedTrend (CP-2022)', () => {
  const points = [
    { period: '2026-09', month: 'Septiembre', expected: 1, collected: 1 },
    { period: '2026-10', month: 'Octubre', expected: 2, collected: 1 },
  ];

  it('escribe el mes en español o en inglés desde el período, no con el texto de la API', () => {
    expect(localizedTrend(points, 'es').map((p) => p.month)).toEqual(['sept', 'oct']);
    expect(localizedTrend(points, 'en').map((p) => p.month)).toEqual(['Sep', 'Oct']);
  });

  it('conserva el resto de los datos del punto', () => {
    expect(localizedTrend(points, 'en')[1]).toMatchObject({ period: '2026-10', expected: 2, collected: 1 });
  });

  it('sin período deja el texto que mandó la API', () => {
    expect(localizedTrend([{ month: 'Noviembre' }], 'en')).toEqual([{ month: 'Noviembre' }]);
  });
});
