import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EmitInvoiceDtoSchema, EmitNotaCreditoDtoSchema } from '@realfy/shared';
import { amountsOf, buildInvoiceBody, normalizeDocNumber, tributosTotal, type WizardState } from './invoice-wizard-state';

/**
 * El fixture lo comparte con la prueba e2e de la API (`facturacion-de-punta-a-punta`): ahí se manda este mismo cuerpo
 * a `/invoices/emit` y `/invoices/emit-nc` en modo simulado y se emite. Si la web y la API divergen, falla una de las dos.
 */
const FIXTURE_PATH = join(__dirname, '../../../../../api/test/fixtures/asistente-factura.json');
const { cases } = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as {
  cases: { name: string; state: WizardState; expected: { path: string; body: Record<string, unknown> } }[];
};

describe('CP-2951: los números del asistente se leen según el idioma de la interfaz', () => {
  const base = cases[5].state;
  const typedIn = (locale: 'es' | 'en') => {
    const sep = locale === 'es' ? { dec: ',', mil: '.' } : { dec: '.', mil: ',' };
    return {
      ...base,
      items: {
        ...base.items,
        items: base.items.items.map((i) => ({ ...i, cantidad: '1', precioUnitario: `1${sep.mil}000${sep.dec}01` })),
      },
      advanced: { ...base.advanced, tributos: [] },
    } as WizardState;
  };

  it.each(['es', 'en'] as const)('%s: «1.000,01» / «1,000.01» viaja como 1000.01 y el total sale de ahí', (locale) => {
    const built = buildInvoiceBody(typedIn(locale), locale);
    expect(built.body.renglones?.every((r) => r.precioUnitario === '1000.01' && r.cantidad === '1')).toBe(true);
    expect(amountsOf(typedIn(locale), locale).impNeto).toBe('1000.01');
  });

});

describe('CP-1900: buildInvoiceBody: el cuerpo del asistente es el que valida el esquema compartido', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const built = buildInvoiceBody(c.state, 'en');

    expect(built.path).toBe(c.expected.path);
    expect(built.body).toEqual(c.expected.body);

    const schema = built.kind === 'creditNote' ? EmitNotaCreditoDtoSchema : EmitInvoiceDtoSchema;
    const parsed = schema.safeParse(built.body);
    expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
  });

  it('los importes, la cotización y las fechas viajan como texto en el formato del esquema', () => {
    for (const c of cases) {
      const { body } = buildInvoiceBody(c.state, 'en');
      for (const key of ['impTotal', 'impNeto', 'impIVA', 'impTotConc', 'impOpEx', 'impTrib', 'monCotiz'] as const) {
        expect(typeof body[key], `${c.name}: ${key}`).toBe('string');
      }
      expect(body.cbteFch).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(body).not.toHaveProperty('pdvId');
      expect(body).not.toHaveProperty('items');
      expect(body.receptor).not.toHaveProperty('razonSocial');
    }
  });

  it('manda el número del punto de venta y no su identificador', () => {
    const c = cases[0];
    expect(buildInvoiceBody({ ...c.state, issuer: { ...c.state.issuer, ptoVta: 7 } }, 'en').body.ptoVta).toBe(7);
  });

  it('una factura de productos no manda fechas de servicio y una nota de débito sin original queda sin cbtesAsoc', () => {
    const factura = cases[1];
    expect(buildInvoiceBody(factura.state, 'en').body).not.toHaveProperty('fchServDesde');
    const debit = cases[4];
    const sinOriginal = buildInvoiceBody({ ...debit.state, advanced: { ...debit.state.advanced, cbtesAsoc: [] } }, 'en');
    expect(sinOriginal.body).not.toHaveProperty('cbtesAsoc');
    expect(EmitInvoiceDtoSchema.safeParse(sinOriginal.body).success).toBe(false);
  });

  it('una nota de crédito sin comprobante asociado no pasa el esquema', () => {
    const credit = cases[3];
    const built = buildInvoiceBody({ ...credit.state, advanced: { ...credit.state.advanced, cbtesAsoc: [] } }, 'en');
    expect(built.kind).toBe('creditNote');
    expect(EmitNotaCreditoDtoSchema.safeParse(built.body).success).toBe(false);
  });

  it('los datos del receptor se normalizan: el consumidor final lleva 0 y el CUIT solo dígitos', () => {
    expect(normalizeDocNumber(99, 'cualquiera')).toBe('0');
    expect(normalizeDocNumber(80, '30-00000001-5')).toBe('30000000015');
    expect(normalizeDocNumber(96, '00.000.001')).toBe('00000001');
  });

  it('los importes salen de los renglones y de los tributos sin coma flotante', () => {
    const state = cases[5].state;
    expect(amountsOf(state, 'en')).toMatchObject({ impNeto: '1000.01', impTotal: '1030.01' });
    expect(tributosTotal([{ importe: '10.10' }, { importe: '20.20' }, { importe: 'x' }], 'en')).toBe('30.30');
    // 0.1 + 0.2 en coma flotante dan 0.30000000000000004
    expect(tributosTotal([{ importe: '0.1' }, { importe: '0.2' }], 'en')).toBe('0.30');
  });
});

describe('CP-3039 tributos y texto inválido', () => {
  const base = cases[5].state;
  const withTributo = (importe: string, baseImp = '1.000,01') =>
    ({
      ...base,
      items: { ...base.items, items: base.items.items.map((i) => ({ ...i, cantidad: '1', precioUnitario: '1.000,01' })) },
      advanced: { ...base.advanced, tributos: [{ id: '99', desc: 'IIBB', baseImp, alic: '3', importe }] },
    }) as WizardState;

  it('un tributo escrito «1.500,50» en español viaja como 1500.50 y suma en el total de tributos', () => {
    const { body } = buildInvoiceBody(withTributo('1.500,50'), 'es');
    expect(body.tributos).toEqual([expect.objectContaining({ importe: '1500.50', baseImp: '1000.01', alic: '3.00' })]);
    expect(body.impTrib).toBe('1500.50');
    expect(tributosTotal([{ importe: '1.500,50' }], 'es')).toBe('1500.50');
    expect(tributosTotal([{ importe: '1,500.50' }], 'en')).toBe('1500.50');
  });

  it('un importe que no se entiende no se reinterpreta con otro idioma ni suma', () => {
    // «0.1» en español es ambiguo: no vale 0,10 ni 0.1.
    expect(tributosTotal([{ importe: '0.1' }, { importe: '2,5' }], 'es')).toBe('2.50');
    expect(buildInvoiceBody(withTributo('1.5'), 'es').body.impTrib).toBe('0.00');
  });
});

