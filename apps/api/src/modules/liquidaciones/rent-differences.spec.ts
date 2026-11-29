import { rentDifferences } from './rent-differences';
import type { MonthDifferenceInput } from './rent-differences';

describe('la diferencia de alquiler de cada mes', () => {
  const month = (over: Partial<MonthDifferenceInput> = {}): MonthDifferenceInput => ({
    period: '2026-12',
    expected: '112000.00',
    emitted: '110000.00',
    charged: '0.00',
    settled: false,
    ...over,
  });

  it('es lo que corresponde menos lo emitido menos lo ya cobrado, con signo', () => {
    expect(rentDifferences([month()])).toEqual([{ period: '2026-12', status: 'pending', amount: '2000.00' }]);
    expect(rentDifferences([month({ charged: '2000' })])[0]).toMatchObject({ status: 'balanced', amount: '0.00' });
    expect(rentDifferences([month({ emitted: '112000' })])[0]).toMatchObject({ status: 'balanced' });
    expect(rentDifferences([month({ emitted: '113000.50' })])[0]).toMatchObject({ status: 'pending', amount: '-1000.50' });
  });

  it('un mes sin liquidación emitida espera y uno saldado no lleva nada', () => {
    expect(rentDifferences([month({ emitted: null })])[0]).toMatchObject({ status: 'waiting', amount: '0.00' });
    expect(rentDifferences([month({ settled: true })])[0]).toMatchObject({ status: 'settled', amount: '0.00' });
  });
});

/**
 * Prueba de propiedades: secuencias al azar (semilla fija) de generar, corregir, editar,
 * restablecer, confirmar, emitir, anular, borrar, volver a generar y dar por saldado, sobre cuatro
 * meses de un contrato con un ajuste provisorio de 110.000 que se corrige a 112.000. Cada
 * generación cobra, con `rentDifferences`, lo pendiente de los meses anteriores. Al final, con una
 * última generación, lo cobrado por cada mes con liquidación vigente es el definitivo (salvo los
 * saldados), y ninguna diferencia se cobró dos veces.
 */
describe('la cuenta de diferencias en secuencias al azar', () => {
  const P = 110000;
  const D = 112000;
  const MONTHS = [1, 2, 3, 4];
  const FLUSH = 9;
  type Status = 'draft' | 'emitted' | 'annulled';
  interface Liq {
    status: Status;
    rent: number;
    differences: { forMonth: number; amount: number }[];
    confirmed: boolean;
  }

  /** Generador determinista (mulberry32). */
  function random(seed: number) {
    let a = seed;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function simulate(seed: number) {
    const next = random(seed);
    const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)];
    const liqs = new Map<number, Liq>();
    const settled = new Set<number>();
    let corrected = false;
    const rentNow = () => (corrected ? D : P);

    const charged = (m: number) =>
      [...liqs.values()]
        .filter((l) => l.status !== 'annulled')
        .flatMap((l) => l.differences)
        .filter((x) => x.forMonth === m)
        .reduce((a, x) => a + x.amount, 0);

    const generate = (target: number) => {
      if (liqs.has(target)) return;
      const differences = corrected
        ? rentDifferences(
            MONTHS.filter((m) => m < target).map((m) => {
              const own = liqs.get(m);
              return {
                period: String(m),
                expected: String(D),
                emitted: own && own.status === 'emitted' ? String(own.rent) : null,
                charged: String(charged(m)),
                settled: settled.has(m),
              };
            }),
          )
            .filter((d) => d.status === 'pending')
            .map((d) => ({ forMonth: Number(d.period), amount: Number(d.amount) }))
        : [];
      liqs.set(target, { status: 'draft', rent: rentNow(), differences, confirmed: false });
    };

    const ops: Record<string, (m: number) => void> = {
      generate,
      correct: () => {
        corrected = true;
      },
      edit: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') {
          l.rent = pick([P, D, 111000, 113500]);
          l.confirmed = false;
        }
      },
      restore: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') l.rent = rentNow();
      },
      confirm: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') l.confirmed = true;
      },
      emit: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft' && (l.rent === rentNow() || l.confirmed)) l.status = 'emitted';
      },
      annul: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'emitted') l.status = 'annulled';
      },
      remove: (m) => {
        if (liqs.get(m)?.status === 'draft') liqs.delete(m);
      },
      settle: (m) => {
        if (corrected && liqs.get(m)?.status !== 'emitted') settled.add(m);
      },
    };
    const names = Object.keys(ops);
    const length = 6 + Math.floor(next() * 20);
    for (let i = 0; i < length; i++) ops[pick(names)](pick(MONTHS));

    // Cierre: la corrección llegó, todo borrador se emite tal como quedó (confirmado si hace falta) y
    // una última generación cobra lo pendiente.
    corrected = true;
    for (const l of liqs.values()) if (l.status === 'draft') l.status = 'emitted';
    generate(FLUSH);
    liqs.get(FLUSH)!.status = 'emitted';
    return { liqs, settled, charged };
  }

  it('CP-2400 — en 500 secuencias, cada mes con liquidación vigente se cobra el definitivo y ninguna diferencia dos veces', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { liqs, settled, charged } = simulate(seed);
      for (const m of MONTHS) {
        const own = liqs.get(m);
        if (!own || own.status !== 'emitted' || settled.has(m)) continue;
        expect({ seed, month: m, total: own.rent + charged(m) }).toEqual({ seed, month: m, total: D });
      }
      // Cada mes tiene a lo sumo una diferencia vigente por liquidación posterior que la cobró una vez.
      for (const l of liqs.values()) {
        const months = l.differences.map((x) => x.forMonth);
        expect(new Set(months).size).toBe(months.length);
      }
    }
  });
});
