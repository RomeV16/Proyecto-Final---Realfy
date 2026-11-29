/**
 * CP-2903: «Anular» (la nota de crédito por todo lo pendiente) en comprobantes con uno, dos y tres tributos, además de no
 * gravado y exento, directo y después de cualquier prefijo de notas parciales armadas como las arma la web
 * (`splitCreditNote`). La nota de la anulación tiene que pasar el esquema compartido y el tope real del servidor, y dejar el
 * comprobante acreditado por completo: 0 rechazos en 3.000 secuencias por cantidad de tributos.
 */
import { EmitNotaCreditoDtoSchema, creditRemaining, splitCreditNote } from '@realfy/shared';
import type { CreditableOriginal } from '@realfy/shared';
import { assertWithinOriginal, isFullyCredited, pendingCreditNote } from './credit-note-cap';
import type { CreditedAmount } from './credit-note-cap';

const RATE: Record<number, number> = { 3: 0, 4: 10.5, 5: 21, 6: 27, 8: 5, 9: 2.5 };
const RATE_IDS = [3, 4, 5, 6, 8, 9];
const TRIBUTO_IDS = [1, 2, 3, 4, 7, 99];
const ISSUER = '11111111-1111-4111-8111-111111111111';
const RECEPTOR = { docTipo: 80, docNro: '30000000015', businessName: 'Cliente SA', fiscalCondition: 'ResponsableInscripto', condicionIVAReceptorId: 1 } as const;

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function makeOriginal(rand: () => number, tributosCount: number): CreditableOriginal {
  const count = 1 + Math.floor(rand() * 3);
  const start = Math.floor(rand() * RATE_IDS.length);
  const ids = Array.from({ length: count }, (_, i) => RATE_IDS[(start + i) % RATE_IDS.length]);
  const lines = ids.map((id) => ({ id, base: (Math.round(rand() * 5_000_000) + 1) / 100 }));
  const iva = lines.map((l) => ({ id: l.id, baseImp: l.base.toFixed(2), importe: (Math.round(l.base * RATE[l.id]) / 100).toFixed(2) }));
  const neto = lines.reduce((a, l) => a + Math.round(l.base * 100), 0);
  const ivaTotal = iva.reduce((a, l) => a + Math.round(Number(l.importe) * 100), 0);
  const conc = rand() < 0.4 ? Math.round(rand() * 100_000) : 0;
  const opex = rand() < 0.4 ? Math.round(rand() * 100_000) : 0;
  const tStart = Math.floor(rand() * TRIBUTO_IDS.length);
  const tributos = Array.from({ length: tributosCount }, (_, i) => {
    // Importes de distinto tamaño (uno de centavos) para que el reparto proporcional se pruebe de verdad.
    const cents = i === 1 ? 1 + Math.round(rand() * 20) : 1 + Math.round(rand() * 50_000);
    return { id: TRIBUTO_IDS[(tStart + i) % TRIBUTO_IDS.length], desc: `Tributo ${i + 1}`, baseImp: (neto / 100).toFixed(2), alic: '1.00', importe: (cents / 100).toFixed(2) };
  });
  const trib = tributos.reduce((a, t) => a + Math.round(Number(t.importe) * 100), 0);
  return {
    impTotal: ((neto + ivaTotal + conc + opex + trib) / 100).toFixed(2),
    impNeto: (neto / 100).toFixed(2),
    impIva: (ivaTotal / 100).toFixed(2),
    impTotConc: (conc / 100).toFixed(2),
    impOpEx: (opex / 100).toFixed(2),
    impTrib: (trib / 100).toFixed(2),
    iva,
    tributos,
  };
}

/** El comprobante tal como lo guarda el servidor. */
const asRow = (c: CreditableOriginal) => ({
  impTotal: c.impTotal,
  impNeto: c.impNeto,
  impIva: c.impIva,
  impTotConc: c.impTotConc,
  impOpEx: c.impOpEx,
  impTrib: c.impTrib,
  ivaArray: c.iva.map((l) => ({ Id: l.id, BaseImp: l.baseImp, Importe: l.importe })),
  tributos: c.tributos,
});

const serverShape = (c: CreditableOriginal): CreditedAmount => ({
  total: c.impTotal,
  iva: c.iva.map((l) => ({ Id: l.id, BaseImp: l.baseImp, Importe: l.importe })),
  neto: c.impNeto,
  ivaTotal: c.impIva,
  conc: c.impTotConc,
  opEx: c.impOpEx,
  trib: c.impTrib,
  tributos: c.tributos.map((t) => ({ id: t.id, importe: t.importe })),
});

const priorOf = (original: CreditableOriginal, remaining: CreditableOriginal) =>
  original.iva.map((l) => {
    const left = remaining.iva.find((r) => r.id === l.id);
    return {
      id: l.id,
      baseImp: ((Math.round(Number(l.baseImp) * 100) - Math.round(Number(left?.baseImp ?? 0) * 100)) / 100).toFixed(2),
      importe: ((Math.round(Number(l.importe) * 100) - Math.round(Number(left?.importe ?? 0) * 100)) / 100).toFixed(2),
    };
  });

const bodyOf = (n: { impTotal: string; impNeto: string; impIVA: string; impTotConc: string; impOpEx: string; impTrib: string; iva: unknown[]; tributos: unknown[] }) => ({
  issuerId: ISSUER,
  ptoVta: 1,
  cbteTipo: 3,
  concepto: 1,
  cbteFch: '2026-11-27',
  receptor: RECEPTOR,
  monId: 'PES',
  monCotiz: '1',
  impTotal: n.impTotal,
  impNeto: n.impNeto,
  impIVA: n.impIVA,
  impTotConc: n.impTotConc,
  impOpEx: n.impOpEx,
  impTrib: n.impTrib,
  iva: n.iva,
  ...(n.tributos.length > 0 ? { tributos: n.tributos } : {}),
  cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
});

describe('CP-2903 (DEF-530): «Anular» acredita lo pendiente tributo por tributo', () => {
  it.each([1, 2, 3])('3.000 comprobantes con %i tributo(s): «Anular» directo y después de cualquier prefijo de notas parciales siempre entra y cierra', (tributosCount) => {
    const rand = rng(tributosCount * 104729 + 20261129);
    let runs = 0;
    const problems: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const original = makeOriginal(rand, tributosCount);
      const done: CreditableOriginal[] = [];
      const prefix = Math.floor(rand() * 10);
      for (let k = 0; k < prefix; k++) {
        const remaining = creditRemaining(original, done);
        const remainingCents = Math.round(Number(remaining.impTotal) * 100);
        if (remainingCents <= 1) break;
        const partCents = Math.max(1, Math.min(remainingCents - 1, Math.round(remainingCents * (0.02 + rand() * 0.6))));
        const split = splitCreditNote(remaining, (partCents / 100).toFixed(2), priorOf(original, remaining));
        done.push({ impTotal: split.impTotal, impNeto: split.impNeto, impIva: split.impIVA, impTotConc: split.impTotConc, impOpEx: split.impOpEx, impTrib: split.impTrib, iva: split.iva, tributos: split.tributos });
      }
      runs++;
      const credited = done.map((d) => ({ amount: serverShape(d), tributos: d.tributos }));
      const pending = pendingCreditNote(asRow(original), credited);
      if (!pending) {
        problems.push(`nada pendiente sin haber cerrado: ${JSON.stringify(original)}`);
        continue;
      }
      const parsed = EmitNotaCreditoDtoSchema.safeParse(bodyOf({ ...pending, impTotal: pending.total }));
      const note: CreditedAmount = {
        total: pending.total,
        iva: pending.iva.map((l) => ({ Id: l.id, BaseImp: l.baseImp, Importe: l.importe })),
        neto: pending.impNeto,
        ivaTotal: pending.impIVA,
        conc: pending.impTotConc,
        opEx: pending.impOpEx,
        trib: pending.impTrib,
        tributos: pending.tributos.map((t) => ({ id: Number(t.id), importe: t.importe })),
      };
      try {
        if (!parsed.success) throw new Error(`esquema: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
        assertWithinOriginal(serverShape(original), credited.map((c) => c.amount), note);
        if (!isFullyCredited(serverShape(original), [...credited.map((c) => c.amount), note])) throw new Error('no cierra');
      } catch (err) {
        if (problems.length < 3) {
          problems.push(JSON.stringify({ prefix: done.length, error: (err as { getResponse?: () => unknown }).getResponse?.() ?? String(err), tributos: original.tributos, pending: pending.tributos }));
        } else problems.push('…');
      }
    }
    expect(runs).toBe(3000);
    expect(problems).toEqual([]);
  });
});
