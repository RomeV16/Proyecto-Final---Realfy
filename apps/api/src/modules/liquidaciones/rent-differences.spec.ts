import { rentDifferences } from './rent-differences';
import type { MonthDifferenceInput } from './rent-differences';

describe('la diferencia de alquiler de cada mes', () => {
  const month = (over: Partial<MonthDifferenceInput> = {}): MonthDifferenceInput => ({
    period: '2026-12',
    expected: { rent: '112000.00', discounts: '0.00' },
    emitted: { rent: '110000.00', discounts: '0.00' },
    charged: '0.00',
    settled: false,
    ...over,
  });

  it('es lo que corresponde menos lo emitido menos lo ya cobrado, con signo', () => {
    expect(rentDifferences([month()])).toEqual([
      { period: '2026-12', status: 'pending', amount: '2000.00', expected: '112000.00', emitted: '110000.00' },
    ]);
    expect(rentDifferences([month({ charged: '2000' })])[0]).toMatchObject({ status: 'balanced', amount: '0.00' });
    expect(rentDifferences([month({ emitted: { rent: '112000', discounts: '0' } })])[0]).toMatchObject({ status: 'balanced' });
    expect(rentDifferences([month({ emitted: { rent: '113000.50', discounts: '0' } })])[0]).toMatchObject({
      status: 'pending',
      amount: '-1000.50',
    });
  });

  it('CP-2408 — se mide neto de las bonificaciones: con una del 10 % la diferencia es la del alquiler neto', () => {
    const tenPct = month({
      expected: { rent: '112000.00', discounts: '11200.00' },
      emitted: { rent: '110000.00', discounts: '11000.00' },
    });
    expect(rentDifferences([tenPct])[0]).toMatchObject({ status: 'pending', amount: '1800.00', expected: '100800.00', emitted: '99000.00' });
    // El cargo de un ajuste tardío ya es neto de la bonificación: con él, el mes queda saldado.
    expect(rentDifferences([{ ...tenPct, charged: '1800.00' }])[0]).toMatchObject({ status: 'balanced', amount: '0.00' });
    // Una bonificación fija no cambia la diferencia.
    const fixed = month({
      expected: { rent: '112000.00', discounts: '2000.00' },
      emitted: { rent: '110000.00', discounts: '2000.00' },
    });
    expect(rentDifferences([fixed])[0]).toMatchObject({ amount: '2000.00' });
  });

  it('un mes sin liquidación emitida espera y uno saldado no lleva nada', () => {
    expect(rentDifferences([month({ emitted: null })])[0]).toMatchObject({ status: 'waiting', amount: '0.00', emitted: null });
    expect(rentDifferences([month({ settled: true })])[0]).toMatchObject({ status: 'settled', amount: '0.00' });
  });
});

/**
 * Prueba de propiedades: secuencias al azar (semilla fija) de generar, aplicar un ajuste
 * provisorio tarde, corregirlo, editar el alquiler o la bonificación, restablecer, confirmar,
 * emitir, anular, borrar y dar por saldado, sobre cuatro meses de un contrato de 100.000 con un
 * provisorio de 110.000 que se corrige a 112.000. Cada semilla elige una bonificación (ninguna, del
 * 10 % o del 25 %, con o sin un importe fijo) y si el contrato cobra el ajuste tardío de lo emitido
 * (un cargo neto de la bonificación, del mes que corresponde). Cada generación posterior a la
 * corrección cobra, con `rentDifferences`, lo pendiente de los meses anteriores. Al final, con una
 * última generación, lo cobrado neto por cada mes con liquidación vigente es el definitivo neto
 * (salvo los saldados), y ninguna diferencia se cobró dos veces.
 */
describe('la cuenta de diferencias en secuencias al azar', () => {
  const RENT = [100000, 110000, 112000];
  const MONTHS = [1, 2, 3, 4];
  const FLUSH = 9;
  type Status = 'draft' | 'emitted' | 'annulled';
  interface Liq {
    status: Status;
    rent: number;
    discount: number;
    /** Etapa del contrato con la que se armó (o se restableció) por última vez. */
    basis: number;
    touched: boolean;
    confirmed: boolean;
    differences: { forMonth: number; amount: number }[];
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
    const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
    const pct = pick([0, 10, 25]);
    const fixed = pick([0, 2000]);
    const retroactive = next() < 0.5;
    const discountOf = (rent: number) => Math.round((rent * pct) / 100) + fixed;
    const net = (rent: number, discount: number) => rent - discount;
    const netAt = (stage: number) => net(RENT[stage], discountOf(RENT[stage]));

    const liqs = new Map<number, Liq>();
    const settled = new Set<number>();
    /** Cargos del ajuste tardío, del mes que corresponden (anular la liquidación que los trajo los libera: siguen contando). */
    const lateCharges: { forMonth: number; amount: number }[] = [];
    let stage = 0;

    const charged = (m: number) =>
      [...liqs.values()]
        .filter((l) => l.status !== 'annulled')
        .flatMap((l) => l.differences)
        .concat(lateCharges)
        .filter((x) => x.forMonth === m)
        .reduce((a, x) => a + x.amount, 0);

    const fresh = (l: Liq) => {
      l.rent = RENT[stage];
      l.discount = discountOf(l.rent);
      l.basis = stage;
      l.touched = false;
    };

    const generate = (target: number) => {
      if (liqs.has(target)) return;
      const differences =
        stage === 2
          ? rentDifferences(
              MONTHS.filter((m) => m < target).map((m) => {
                const own = liqs.get(m);
                return {
                  period: String(m),
                  expected: { rent: String(RENT[2]), discounts: String(discountOf(RENT[2])) },
                  emitted: own && own.status === 'emitted' ? { rent: String(own.rent), discounts: String(own.discount) } : null,
                  charged: String(charged(m)),
                  settled: settled.has(m),
                };
              }),
            )
              .filter((d) => d.status === 'pending')
              .map((d) => ({ forMonth: Number(d.period), amount: Number(d.amount) }))
          : [];
      const l = { status: 'draft', confirmed: false, differences } as Liq;
      fresh(l);
      liqs.set(target, l);
    };

    const conforms = (l: Liq) => l.rent === RENT[stage] && l.discount === discountOf(RENT[stage]);

    const ops: Record<string, (m: number) => void> = {
      generate,
      // El provisorio se aplica tarde: los borradores sin tocar se recalculan; lo emitido con el
      // alquiler anterior lleva el cargo neto de la diferencia, si el contrato lo cobra.
      provisional: () => {
        if (stage !== 0) return;
        stage = 1;
        for (const [m, l] of liqs) {
          if (l.status === 'draft' && !l.touched) fresh(l);
          if (l.status === 'emitted' && l.basis === 0 && retroactive) lateCharges.push({ forMonth: m, amount: netAt(1) - netAt(0) });
        }
      },
      // La corrección con el índice oficial: no toca los borradores (se restablecen o se confirman).
      correct: () => {
        if (stage === 1) stage = 2;
      },
      edit: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') {
          l.rent = pick([RENT[0], RENT[1], RENT[2], 111000, 113500]);
          l.touched = true;
          l.confirmed = false;
        }
      },
      editDiscount: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') {
          l.discount = pick([0, 5000, discountOf(l.rent)]);
          l.touched = true;
          l.confirmed = false;
        }
      },
      restore: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') fresh(l);
      },
      confirm: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft') l.confirmed = true;
      },
      emit: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'draft' && (conforms(l) || l.confirmed)) l.status = 'emitted';
      },
      annul: (m) => {
        const l = liqs.get(m);
        if (l?.status === 'emitted') l.status = 'annulled';
      },
      remove: (m) => {
        if (liqs.get(m)?.status === 'draft') liqs.delete(m);
      },
      settle: (m) => {
        if (stage === 2 && liqs.get(m)?.status !== 'emitted') settled.add(m);
      },
    };
    const names = Object.keys(ops);
    const length = 6 + Math.floor(next() * 24);
    for (let i = 0; i < length; i++) ops[pick(names)](pick(MONTHS));

    // Cierre: el provisorio y la corrección llegaron, todo borrador se emite tal como quedó
    // (confirmado si hace falta) y una última generación cobra lo pendiente.
    ops.provisional(0);
    ops.correct(0);
    for (const l of liqs.values()) if (l.status === 'draft') l.status = 'emitted';
    generate(FLUSH);
    liqs.get(FLUSH)!.status = 'emitted';
    return { liqs, settled, charged, expectedNet: netAt(2), net, pct, fixed, retroactive };
  }

  it('CP-2400, CP-2408 — en 1000 secuencias, cada mes con liquidación vigente se cobra el definitivo neto y ninguna diferencia dos veces', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 1000; seed++) {
      const { liqs, settled, charged, expectedNet, net, pct, fixed, retroactive } = simulate(seed);
      seen.add(`${pct}|${fixed}|${retroactive}`);
      for (const m of MONTHS) {
        const own = liqs.get(m);
        if (!own || own.status !== 'emitted' || settled.has(m)) continue;
        expect({ seed, month: m, total: net(own.rent, own.discount) + charged(m) }).toEqual({ seed, month: m, total: expectedNet });
      }
      // Cada liquidación posterior cobra a lo sumo una diferencia por mes.
      for (const l of liqs.values()) {
        const months = l.differences.map((x) => x.forMonth);
        expect(new Set(months).size).toBe(months.length);
      }
    }
    // Las semillas recorren todas las bonificaciones, con y sin el cargo del ajuste tardío.
    expect(seen.size).toBe(12);
  });
});
