/**
 * CP-2772 (M1): toda factura se puede acreditar por completo SIEMPRE, por notas parciales y por «Anular». Originales armados
 * como los arma la web (renglones con varias alícuotas, IVA por alícuota sobre la base de todos sus renglones), 3.000
 * secuencias de 3 y de 10 notas parciales con el esquema compartido y el tope acumulado real del servidor: 0 fallos.
 */
import { EmitNotaCreditoDtoSchema, IVA_RATES, computeInvoiceAmounts, creditRemaining, splitCreditNote } from '@realfy/shared';
import type { CreditableOriginal } from '@realfy/shared';
import { assertWithinOriginal } from './credit-note-cap';

const RATES = [3, 4, 5, 6, 8, 9];
const ISSUER = '11111111-1111-4111-8111-111111111111';

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function makeOriginal(rand: () => number) {
  const lines = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => ({
    quantity: '1',
    unitPrice: (1 + rand() * 50000).toFixed(2),
    alicuotaId: RATES[Math.floor(rand() * RATES.length)],
  }));
  if (rand() < 0.25) lines.push({ quantity: '1', unitPrice: (1 + rand() * 5000).toFixed(2), alicuotaId: 1 }); // no gravado
  if (rand() < 0.25) lines.push({ quantity: '1', unitPrice: (1 + rand() * 5000).toFixed(2), alicuotaId: 2 }); // exento
  const impTrib = rand() < 0.25 ? (1 + rand() * 900).toFixed(2) : '0.00';
  const a = computeInvoiceAmounts(lines, 'A', { impTrib });
  const creditable: CreditableOriginal = {
    impTotal: a.impTotal,
    impNeto: a.impNeto,
    impIva: a.impIVA,
    impTotConc: a.impTotConc,
    impOpEx: a.impOpEx,
    impTrib,
    iva: a.iva,
    tributos: Number(impTrib) > 0 ? [{ id: 2, baseImp: a.impNeto, alic: '1.00', importe: impTrib }] : [],
  };
  return creditable;
}

const asBody = (split: ReturnType<typeof splitCreditNote>) => ({
  issuerId: ISSUER,
  ptoVta: 1,
  cbteTipo: 3,
  concepto: 1,
  cbteFch: new Date().toISOString().slice(0, 10),
  receptor: { docTipo: 80, docNro: '30000000015', businessName: 'Cliente SA', fiscalCondition: 'ResponsableInscripto', condicionIVAReceptorId: 1 },
  impTotal: split.impTotal,
  impNeto: split.impNeto,
  impIVA: split.impIVA,
  impTotConc: split.impTotConc,
  impOpEx: split.impOpEx,
  impTrib: split.impTrib,
  iva: split.iva,
  ...(split.tributos.length > 0 ? { tributos: split.tributos } : {}),
  monId: 'PES',
  monCotiz: '1',
  cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
});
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

/** Lo acreditado hasta ahora por alícuota (original menos lo que queda). */
function priorOf(original: CreditableOriginal, remaining: CreditableOriginal) {
  return original.iva.map((l) => {
    const left = remaining.iva.find((r) => r.id === l.id);
    return {
      id: l.id,
      baseImp: (Math.round(Number(l.baseImp) * 100) - Math.round(Number(left?.baseImp ?? 0) * 100)) / 100,
      importe: (Math.round(Number(l.importe) * 100) - Math.round(Number(left?.importe ?? 0) * 100)) / 100,
    };
  }).map((l) => ({ id: l.id, baseImp: l.baseImp.toFixed(2), importe: l.importe.toFixed(2) }));
}

/** Una nota sobre lo que queda: el reparto, el esquema compartido y el tope acumulado real del servidor. */
function emit(original: CreditableOriginal, done: CreditableOriginal[], amount: string) {
  const remaining = creditRemaining(original, done);
  const split = splitCreditNote(remaining, amount, priorOf(original, remaining));
  const parsed = EmitNotaCreditoDtoSchema.safeParse(asBody(split));
  if (!parsed.success) return { ok: false as const, why: 'esquema: ' + JSON.stringify(parsed.error.issues[0]) };
  try {
    assertWithinOriginal(serverShape(original), done.map(serverShape), serverShape(asCreditable(split)));
  } catch (e) {
    return { ok: false as const, why: 'tope: ' + (e as { response?: { message?: string } }).response?.message };
  }
  return { ok: true as const, split, note: asCreditable(split) };
}

describe('CP-2772 (M1): una factura siempre se puede acreditar por completo', () => {
  it.each([3, 10])('3.000 secuencias de %i notas parciales hasta completar el total: 0 fallos y todo queda en cero', (count) => {
    const rand = rng(count * 31 + 11);
    const failures: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const original = makeOriginal(rand);
      const total = Math.round(Number(original.impTotal) * 100);
      const done: CreditableOriginal[] = [];
      let left = total;
      for (let k = 0; k < count; k++) {
        const part = k === count - 1 ? left : Math.max(1, Math.floor(total / count));
        const result = emit(original, done, (part / 100).toFixed(2));
        if (!result.ok) {
          failures.push(`#${n} nota ${k + 1}/${count}: ${result.why}`);
          break;
        }
        done.push(result.note);
        left -= part;
      }
      if (failures.length === 0 || !failures[failures.length - 1].startsWith(`#${n} `)) {
        const rest = creditRemaining(original, done);
        if (Number(rest.impTotal) !== 0 || rest.iva.some((l) => Number(l.baseImp) !== 0 || Number(l.importe) !== 0)) failures.push(`#${n}: quedó un resto ${rest.impTotal}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it('«Anular» (lo pendiente exacto) después de cualquier prefijo de notas parciales siempre pasa', () => {
    const rand = rng(777);
    const failures: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const original = makeOriginal(rand);
      const total = Math.round(Number(original.impTotal) * 100);
      const done: CreditableOriginal[] = [];
      const prefix = Math.floor(rand() * 8);
      for (let k = 0; k < prefix; k++) {
        const remaining = Math.round(Number(creditRemaining(original, done).impTotal) * 100);
        if (remaining <= 1) break;
        const part = Math.max(1, Math.min(remaining - 1, rand() < 0.5 ? Math.floor(total / 10) : Math.round(total * (0.02 + rand() * 0.2))));
        const result = emit(original, done, (part / 100).toFixed(2));
        if (!result.ok) {
          failures.push(`#${n} prefijo ${k + 1}: ${result.why}`);
          break;
        }
        done.push(result.note);
      }
      const pending = creditRemaining(original, done);
      if (Number(pending.impTotal) <= 0) continue;
      const annul = EmitNotaCreditoDtoSchema.safeParse(asBody({ ...pending, impIVA: pending.impIva } as ReturnType<typeof splitCreditNote>));
      if (!annul.success) failures.push(`#${n} anular tras ${done.length} notas: esquema ${JSON.stringify(annul.error.issues[0])}`);
      try {
        assertWithinOriginal(serverShape(original), done.map(serverShape), serverShape(pending));
      } catch (e) {
        failures.push(`#${n} anular tras ${done.length} notas: tope ${(e as { response?: { message?: string } }).response?.message}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it('una nota cuyo IVA acumulado no corresponde a su base acumulada se rechaza con 422, salvo la que cierra el original', () => {
    const original: CreditableOriginal = {
      impTotal: '121.00', impNeto: '100.00', impIva: '21.00', impTotConc: '0.00', impOpEx: '0.00', impTrib: '0.00',
      iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }], tributos: [],
    };
    expect(() => assertWithinOriginal(serverShape(original), [], { total: '60.50', iva: [{ Id: 5, BaseImp: '50.00', Importe: '10.50' }] })).not.toThrow();
    expect(() => assertWithinOriginal(serverShape(original), [], { total: '60.50', iva: [{ Id: 5, BaseImp: '50.00', Importe: '10.40' }] })).toThrow(/does not match its base/);
    expect(() => assertWithinOriginal(serverShape(original), [], serverShape(original))).not.toThrow();
  });

  it('el tope acumulado sigue siendo exacto: una nota que se pasa de una alícuota se rechaza', () => {
    const original: CreditableOriginal = {
      impTotal: '231.50', impNeto: '200.00', impIva: '31.50', impTotConc: '0.00', impOpEx: '0.00', impTrib: '0.00',
      iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }, { id: 4, baseImp: '100.00', importe: '10.50' }], tributos: [],
    };
    expect(() =>
      assertWithinOriginal(serverShape(original), [], { total: '23.15', iva: [{ Id: 5, BaseImp: '100.50', Importe: '21.00' }] }),
    ).toThrow();
    expect(IVA_RATES[5]).toBeDefined();
  });
});
