/**
 * CP-2521: notas de crédito parciales sucesivas. El reparto proporcional a lo que QUEDA por acreditar en cada alícuota hace
 * que la última nota siempre entre: 0 rechazos en 20.000 secuencias de dos y tres notas hasta completar el total, con el
 * esquema compartido y el tope real del servidor.
 */
import { EmitNotaCreditoDtoSchema, creditRemaining, splitCreditNote } from '@realfy/shared';
import type { CreditableOriginal } from '@realfy/shared';
import { assertWithinOriginal } from './credit-note-cap';

const RATE: Record<number, number> = { 3: 0, 4: 10.5, 5: 21, 6: 27, 8: 5, 9: 2.5 };
const ISSUER = '11111111-1111-4111-8111-111111111111';
const RECEPTOR = { docTipo: 80, docNro: '30000000015', businessName: 'Cliente SA', fiscalCondition: 'ResponsableInscripto', condicionIVAReceptorId: 1 } as const;

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function makeOriginal(rand: () => number): CreditableOriginal {
  const count = 1 + Math.floor(rand() * 3);
  const ids = Object.keys(RATE).map(Number).sort(() => rand() - 0.5).slice(0, count);
  const lines = ids.map((id) => ({ id, base: (Math.round(rand() * 5_000_000) + 1) / 100 }));
  const iva = lines.map((l) => ({ id: l.id, baseImp: l.base.toFixed(2), importe: (Math.round(l.base * RATE[l.id]) / 100).toFixed(2) }));
  const neto = lines.reduce((a, l) => a + Math.round(l.base * 100), 0);
  const ivaTotal = iva.reduce((a, l) => a + Math.round(Number(l.importe) * 100), 0);
  const conc = rand() < 0.2 ? Math.round(rand() * 100_000) : 0;
  const opex = rand() < 0.2 ? Math.round(rand() * 100_000) : 0;
  const trib = rand() < 0.2 ? Math.round(rand() * 50_000) : 0;
  const totalCents = neto + ivaTotal + conc + opex + trib;
  return {
    impTotal: (totalCents / 100).toFixed(2),
    impNeto: (neto / 100).toFixed(2),
    impIva: (ivaTotal / 100).toFixed(2),
    impTotConc: (conc / 100).toFixed(2),
    impOpEx: (opex / 100).toFixed(2),
    impTrib: (trib / 100).toFixed(2),
    iva,
    tributos: trib > 0 ? [{ id: 2, baseImp: (neto / 100).toFixed(2), alic: '1.00', importe: (trib / 100).toFixed(2) }] : [],
  };
}

const asCreditable = (split: ReturnType<typeof splitCreditNote>): CreditableOriginal => ({
  impTotal: split.impTotal,
  impNeto: split.impNeto,
  impIva: split.impIVA,
  impTotConc: split.impTotConc,
  impOpEx: split.impOpEx,
  impTrib: split.impTrib,
  iva: split.iva,
  tributos: split.tributos,
});

/** Lo ya acreditado por alícuota: el reparto de la nota se formula sobre el acumulado. */
const priorOf = (original: CreditableOriginal, remaining: CreditableOriginal) =>
  original.iva.map((l) => {
    const left = remaining.iva.find((r) => r.id === l.id);
    return {
      id: l.id,
      baseImp: ((Math.round(Number(l.baseImp) * 100) - Math.round(Number(left?.baseImp ?? 0) * 100)) / 100).toFixed(2),
      importe: ((Math.round(Number(l.importe) * 100) - Math.round(Number(left?.importe ?? 0) * 100)) / 100).toFixed(2),
    };
  });

const serverShape = (c: CreditableOriginal) => ({
  total: c.impTotal,
  iva: c.iva.map((l) => ({ Id: l.id, BaseImp: l.baseImp, Importe: l.importe })),
  neto: c.impNeto,
  ivaTotal: c.impIva,
  conc: c.impTotConc,
  opEx: c.impOpEx,
  trib: c.impTrib,
  tributos: c.tributos.map((t) => ({ id: t.id, importe: t.importe })),
});

describe('CP-2521 y CP-2567 (M9): notas de crédito parciales sucesivas hasta completar el total', () => {
  const sumBy = (notes: CreditableOriginal[], id: number, field: 'baseImp' | 'importe') =>
    notes.reduce((acc, n) => acc + Math.round(Number(n.iva.find((l) => l.id === id)?.[field] ?? 0) * 100), 0);

  it.each([2, 3, 10])('20.000 secuencias de hasta %i notas: el tope acumulado es exacto en cada paso y la última siempre entra', (maxNotes) => {
    const rand = rng(maxNotes * 7919 + 20261129);
    let rejected = 0;
    const samples: string[] = [];
    for (let n = 0; n < 20_000; n++) {
      const original = makeOriginal(rand);
      const notesCount = maxNotes === 2 ? 2 : 2 + Math.floor(rand() * (maxNotes - 1));
      const done: CreditableOriginal[] = [];
      for (let k = 0; k < notesCount; k++) {
        const remaining = creditRemaining(original, done);
        const remainingCents = Math.round(Number(remaining.impTotal) * 100);
        if (remainingCents <= 0) break;
        const last = k === notesCount - 1;
        const fraction = 0.02 + rand() * 0.9;
        const partCents = last ? remainingCents : Math.max(1, Math.min(remainingCents - 1, Math.round(remainingCents * fraction)));
        const split = splitCreditNote(remaining, (partCents / 100).toFixed(2), priorOf(original, remaining));
        const body = {
          issuerId: ISSUER,
          ptoVta: 1,
          cbteTipo: 3,
          concepto: 1,
          cbteFch: '2026-11-27',
          receptor: RECEPTOR,
          monId: 'PES',
          monCotiz: '1',
          impTotal: split.impTotal,
          impNeto: split.impNeto,
          impIVA: split.impIVA,
          impTotConc: split.impTotConc,
          impOpEx: split.impOpEx,
          impTrib: split.impTrib,
          iva: split.iva,
          ...(split.tributos.length > 0 ? { tributos: split.tributos } : {}),
          cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
        };
        let problem: string | null = null;
        const parsed = EmitNotaCreditoDtoSchema.safeParse(body);
        if (!parsed.success) problem = parsed.error.issues.map((i) => i.message).join('; ');
        else {
          try {
            assertWithinOriginal(serverShape(original), done.map(serverShape), serverShape(asCreditable(split)));
          } catch (err) {
            problem = `tope: ${JSON.stringify((err as { getResponse?: () => unknown }).getResponse?.() ?? String(err))}`;
          }
        }
        done.push(asCreditable(split));
        // El acumulado por alícuota (base e IVA) nunca supera al original.
        for (const line of original.iva) {
          if (sumBy(done, line.id, 'baseImp') > Math.round(Number(line.baseImp) * 100) || sumBy(done, line.id, 'importe') > Math.round(Number(line.importe) * 100)) {
            problem = problem ?? `acumulado de la alícuota ${line.id} por encima del original`;
          }
        }
        if (problem) {
          rejected++;
          if (samples.length < 3) samples.push(JSON.stringify({ original, k, remaining, partCents, problem }));
          break;
        }
      }
    }
    expect(samples).toEqual([]);
    expect(rejected).toBe(0);
  });

  it('con montos mínimos (notas de un par de centavos) el tope acumulado sigue siendo exacto y el cierre siempre es coherente sobre el acumulado', () => {
    const rand = rng(424242);
    let capViolations = 0;
    const runs = 10_000;
    for (let n = 0; n < runs; n++) {
      const original = makeOriginal(rand);
      const done: CreditableOriginal[] = [];
      for (let k = 0; k < 10; k++) {
        const remaining = creditRemaining(original, done);
        const remainingCents = Math.round(Number(remaining.impTotal) * 100);
        if (remainingCents <= 0) break;
        const last = k === 9;
        const partCents = last ? remainingCents : Math.max(1, Math.min(remainingCents - 1, rand() < 0.5 ? 1 + Math.floor(rand() * 40) : Math.round(remainingCents * 0.97)));
        const split = splitCreditNote(remaining, (partCents / 100).toFixed(2), priorOf(original, remaining));
        try {
          assertWithinOriginal(serverShape(original), done.map(serverShape), serverShape(asCreditable(split)));
        } catch {
          capViolations++;
          break;
        }
        done.push(asCreditable(split));
      }
    }
    expect(capViolations).toBe(0);
  });

  it('el caso adversario del revisor se rechaza: base de 21 % acreditada de más, compensada con otra alícuota', () => {
    const original: CreditableOriginal = {
      impTotal: '2315.00', impNeto: '2000.00', impIva: '315.00', impTotConc: '0.00', impOpEx: '0.00', impTrib: '0.00',
      iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }, { id: 4, baseImp: '1000.00', importe: '105.00' }],
      tributos: [],
    };
    // 0,10 de base de más en el 21 %, compensados con 0,10 de menos en el 10,5 %: el total no se pasa, la alícuota sí.
    const adversary = {
      total: '1157.50',
      iva: [{ Id: 5, BaseImp: '500.10', Importe: '105.02' }, { Id: 4, BaseImp: '499.90', Importe: '52.49' }],
    };
    const prior = [{ total: '1157.50', iva: [{ Id: 5, BaseImp: '500.00', Importe: '105.00' }, { Id: 4, BaseImp: '500.00', Importe: '52.50' }] }];
    expect(() => assertWithinOriginal(serverShape(original), [], adversary)).not.toThrow();
    expect(() => assertWithinOriginal(serverShape(original), prior, { total: '1157.50', iva: [{ Id: 5, BaseImp: '500.10', Importe: '105.00' }, { Id: 4, BaseImp: '499.90', Importe: '52.50' }] })).toThrow(
      /exceeds what is left to credit for IVA rate 5/,
    );
    // Diez notas de un centavo de más por alícuota tampoco: el tope no tiene tolerancia que se acumule.
    const tenNotes = Array.from({ length: 10 }, () => ({ total: '1.00', iva: [{ Id: 5, BaseImp: '0.83', Importe: '0.17' }] }));
    // Lo que queda del 21 % son 991,70 de base y 208,30 de IVA: eso entra y un centavo más de base, no.
    expect(() => assertWithinOriginal(serverShape(original), tenNotes, { total: '1200.00', iva: [{ Id: 5, BaseImp: '991.70', Importe: '208.30' }] })).not.toThrow();
    expect(() => assertWithinOriginal(serverShape(original), tenNotes, { total: '1200.01', iva: [{ Id: 5, BaseImp: '991.71', Importe: '208.30' }] })).toThrow(/rate 5/);
  });

  it('acreditar todo lo que queda devuelve lo que queda tal cual', () => {
    const original = makeOriginal(rng(1));
    const first = splitCreditNote(original, (Number(original.impTotal) / 3).toFixed(2));
    const remaining = creditRemaining(original, [asCreditable(first)]);
    const last = splitCreditNote(remaining, remaining.impTotal);
    expect(last.impTotal).toBe(remaining.impTotal);
    expect(last.iva.map((l) => [l.id, l.baseImp, l.importe])).toEqual(remaining.iva.map((l) => [l.id, l.baseImp, l.importe]));
  });
});
