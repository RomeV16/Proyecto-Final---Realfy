/**
 * El esquema no lanza nunca una excepción ante texto que no es un número (un 400, no un 500), rechaza lo que ARCA
 * rechazaría, y la nota de crédito parcial que arma la web (la misma función compartida) la acepta siempre.
 */
import { EmitInvoiceDtoSchema, EmitNotaCreditoDtoSchema } from './invoices';
import { splitCreditNote } from '../comprobante-engine/credit-note-split';
import { FiscalCondition } from '../enums';

const ISSUER = 'b0000000-0000-4000-8000-000000000001';
const RECEPTOR = { docTipo: 80, docNro: '30000000015', businessName: 'Cliente SA', fiscalCondition: FiscalCondition.ResponsableInscripto, condicionIVAReceptorId: 1 };

function facturaA(overrides: Record<string, unknown> = {}) {
  return {
    issuerId: ISSUER,
    ptoVta: 1,
    cbteTipo: 1,
    concepto: 1,
    cbteFch: '2026-11-27',
    receptor: RECEPTOR,
    impTotal: '121.00',
    impNeto: '100.00',
    impIVA: '21.00',
    iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }],
    ...overrides,
  };
}
const problems = (body: unknown) => {
  const result = EmitInvoiceDtoSchema.safeParse(body);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('CP-2310: el esquema no lanza y rechaza lo que ARCA rechazaría', () => {
  it.each([
    ['una base que es texto', { iva: [{ id: 5, baseImp: 'abc', importe: '21.00' }] }],
    ['un importe que es texto', { iva: [{ id: 5, baseImp: '100.00', importe: 'x' }] }],
    ['un tributo con la base en texto', { impTrib: '1.00', impTotal: '122.00', tributos: [{ id: 2, baseImp: 'x', alic: '1.00', importe: '1.00' }] }],
    ['un neto que es texto', { impNeto: 'diez' }],
    ['un renglón con cantidad en texto', { renglones: [{ descripcion: 'x', cantidad: 'dos', precioUnitario: '1', alicuotaId: 5 }] }],
  ])('%s es un 400 y no una excepción', (_name, change) => {
    const body = facturaA(change);
    expect(() => EmitInvoiceDtoSchema.safeParse(body)).not.toThrow();
    expect(problems(body).length).toBeGreaterThan(0);
  });

  it('rechaza una base negativa que se compensa con otra', () => {
    const body = facturaA({
      impNeto: '100.00',
      iva: [
        { id: 5, baseImp: '200.00', importe: '42.00' },
        { id: 4, baseImp: '-100.00', importe: '-10.50' },
      ],
      impIVA: '31.50',
      impTotal: '131.50',
    });
    expect(problems(body).length).toBeGreaterThan(0);
  });

  it('rechaza una alícuota repetida y una que no existe', () => {
    const dup = facturaA({
      iva: [
        { id: 5, baseImp: '50.00', importe: '10.50' },
        { id: 5, baseImp: '50.00', importe: '10.50' },
      ],
    });
    expect(problems(dup).join('|')).toMatch(/repeated/);
    expect(problems(facturaA({ iva: [{ id: 77, baseImp: '100.00', importe: '21.00' }] })).join('|')).toMatch(/not valid/);
    const renglon = facturaA({ renglones: [{ descripcion: 'x', cantidad: '1', precioUnitario: '100.00', alicuotaId: 77 }] });
    expect(problems(renglon).join('|')).toMatch(/renglones/);
  });

  it('rechaza más de dos decimales en el desglose', () => {
    expect(problems(facturaA({ iva: [{ id: 5, baseImp: '100.001', importe: '21.00' }] })).length).toBeGreaterThan(0);
    expect(problems(facturaA({ iva: [{ id: 5, baseImp: '100.00', importe: '21.005' }] })).length).toBeGreaterThan(0);
  });

  it('valida los tributos: forma, base y alícuota', () => {
    const tributo = { id: 2, baseImp: '100.00', alic: '3.00', importe: '3.00' };
    const ok = facturaA({ impTrib: '3.00', impTotal: '124.00', tributos: [tributo] });
    expect(problems(ok)).toEqual([]);
    expect(problems(facturaA({ impTrib: '3.00', impTotal: '124.00', tributos: [{ ...tributo, alic: '3,00' }] })).length).toBeGreaterThan(0);
    expect(problems(facturaA({ impTrib: '3.00', impTotal: '124.00', tributos: [{ ...tributo, baseImp: '-100.00' }] })).length).toBeGreaterThan(0);
    expect(problems(facturaA({ impTrib: '3.00', impTotal: '124.00', tributos: [{ ...tributo, id: 0 }] })).length).toBeGreaterThan(0);
  });

  it('una factura no lleva comprobante asociado', () => {
    const body = facturaA({ cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }] });
    expect(problems(body).join('|')).toMatch(/cbtesAsoc/);
  });
});

// ─── La nota parcial de la web es siempre aceptada ───────────────────────────────

describe('CP-2311: la nota de crédito parcial usa el mismo reparto que valida el servidor', () => {
  /** Generador determinista (sin dependencias) para que la prueba sea repetible. */
  function rng(seed: number) {
    let s = seed;
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
  }
  const RATES = [3, 4, 5, 6, 8, 9]; // 0, 10.5, 21, 27, 5, 2.5

  it('20.000 casos aleatorios (de una a tres alícuotas, con no gravado, exento y tributos) dan 0 rechazos', () => {
    const rand = rng(20261129);
    let rejected = 0;
    const samples: string[] = [];
    for (let n = 0; n < 20_000; n++) {
      const count = 1 + Math.floor(rand() * 3);
      const ids = [...RATES].sort(() => rand() - 0.5).slice(0, count);
      const lines = ids.map((id) => ({ id, base: (Math.round(rand() * 5_000_000) + 1) / 100 }));
      const rateOf: Record<number, number> = { 3: 0, 4: 10.5, 5: 21, 6: 27, 8: 5, 9: 2.5 };
      const iva = lines.map((l) => ({ id: l.id, baseImp: l.base.toFixed(2), importe: (Math.round(l.base * rateOf[l.id]) / 100).toFixed(2) }));
      const neto = lines.reduce((a, l) => a + Math.round(l.base * 100), 0);
      const ivaTotal = iva.reduce((a, l) => a + Math.round(Number(l.importe) * 100), 0);
      const conc = rand() < 0.2 ? Math.round(rand() * 100_000) : 0;
      const opex = rand() < 0.2 ? Math.round(rand() * 100_000) : 0;
      const trib = rand() < 0.2 ? Math.round(rand() * 50_000) : 0;
      const totalCents = neto + ivaTotal + conc + opex + trib;
      const original = {
        impTotal: (totalCents / 100).toFixed(2),
        impNeto: (neto / 100).toFixed(2),
        impIva: (ivaTotal / 100).toFixed(2),
        impTotConc: (conc / 100).toFixed(2),
        impOpEx: (opex / 100).toFixed(2),
        impTrib: (trib / 100).toFixed(2),
        iva: iva.map((l) => ({ id: l.id, baseImp: l.baseImp, importe: l.importe })),
        tributos: trib > 0 ? [{ id: 2, baseImp: (neto / 100).toFixed(2), alic: '1.00', importe: (trib / 100).toFixed(2) }] : [],
      };
      const partCents = Math.max(1, Math.round(totalCents * (0.01 + rand() * 0.99)));
      const split = splitCreditNote(original, (partCents / 100).toFixed(2));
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
      const result = EmitNotaCreditoDtoSchema.safeParse(body);
      if (!result.success) {
        rejected++;
        if (samples.length < 3) samples.push(JSON.stringify({ original, part: partCents, body, issues: result.error.issues.map((i) => i.message) }));
      }
    }
    expect(samples).toEqual([]);
    expect(rejected).toBe(0);
  });

  it('acreditar el total devuelve el comprobante tal cual', () => {
    const original = {
      impTotal: '121.00',
      impNeto: '100.00',
      impIva: '21.00',
      impTotConc: '0.00',
      impOpEx: '0.00',
      impTrib: '0.00',
      iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }],
      tributos: [],
    };
    expect(splitCreditNote(original, '121.00')).toMatchObject({ impNeto: '100.00', impIVA: '21.00', iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }] });
  });
});
