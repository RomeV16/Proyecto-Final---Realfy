/**
 * CP-2781 (N1): el tope de una nota de crédito es ACUMULADO por componente: neto e IVA por alícuota, no gravado, exento y cada
 * tributo. Lo acreditado de un componente no puede superar lo que el original tenía en él, y una nota no puede acreditar por un
 * componente que el original no tiene (una nota de «no gravado» de 121 sobre una factura A de base 100 más IVA 21 deja el IVA
 * sin revertir). La nota que cierra deja cada componente exactamente en el original.
 */
import { assertWithinOriginal } from './credit-note-cap';

const original = {
  total: '121.00',
  neto: '100.00',
  ivaTotal: '21.00',
  conc: '0.00',
  opEx: '0.00',
  trib: '0.00',
  iva: [{ Id: 5, BaseImp: '100.00', Importe: '21.00' }],
  tributos: [],
};

describe('CP-2781 (N1): tope acumulado por componente', () => {
  it('el caso del revisor: una nota de «no gravado» 121 sobre una factura A de base 100 + IVA 21 se rechaza con 422 claro', () => {
    const note = { total: '121.00', neto: '0.00', ivaTotal: '0.00', conc: '121.00', opEx: '0.00', trib: '0.00', iva: [], tributos: [] };
    expect(() => assertWithinOriginal(original, [], note)).toThrow(/more than the original voucher has in impTotConc/);
    try {
      assertWithinOriginal(original, [], note);
    } catch (e) {
      expect((e as { getStatus: () => number }).getStatus()).toBe(422);
      expect((e as { getResponse: () => { error: string; component: string } }).getResponse()).toMatchObject({
        error: 'CREDIT_NOTE_COMPONENT_EXCEEDS_ORIGINAL',
        component: 'impTotConc',
      });
    }
  });

  it('una nota con neto de más (sin alícuotas) se rechaza; una nota que acredita exento donde el original no tiene, también', () => {
    expect(() => assertWithinOriginal(original, [], { total: '121.00', neto: '121.00', ivaTotal: '0.00', conc: '0.00', opEx: '0.00', trib: '0.00', iva: [], tributos: [] })).toThrow();
    expect(() => assertWithinOriginal(original, [], { total: '50.00', neto: '0.00', ivaTotal: '0.00', conc: '0.00', opEx: '50.00', trib: '0.00', iva: [], tributos: [] })).toThrow();
  });

  it('un tributo que el original no tiene, o de más, se rechaza; acumulado entre notas también', () => {
    const withTrib = { ...original, total: '131.00', trib: '10.00', tributos: [{ id: 2, importe: '10.00' }] };
    expect(() => assertWithinOriginal(original, [], { total: '5.00', neto: '0.00', ivaTotal: '0.00', conc: '0.00', opEx: '0.00', trib: '5.00', iva: [], tributos: [{ id: 2, importe: '5.00' }] })).toThrow();
    const six = { total: '6.00', neto: '0.00', ivaTotal: '0.00', conc: '0.00', opEx: '0.00', trib: '6.00', iva: [], tributos: [{ id: 2, importe: '6.00' }] };
    expect(() => assertWithinOriginal(withTrib, [six], six)).toThrow();
    expect(() => assertWithinOriginal(withTrib, [], six)).not.toThrow();
  });

  it('una nota sana pasa y la que cierra deja cada componente exactamente en el original', () => {
    const half = { total: '60.50', neto: '50.00', ivaTotal: '10.50', conc: '0.00', opEx: '0.00', trib: '0.00', iva: [{ Id: 5, BaseImp: '50.00', Importe: '10.50' }], tributos: [] };
    expect(() => assertWithinOriginal(original, [], half)).not.toThrow();
    expect(() => assertWithinOriginal(original, [half], half)).not.toThrow();
    // Cerrar con el resto exacto pasa; cerrar el total con otra composición no (la compensación entre componentes se rechaza).
    expect(() => assertWithinOriginal(original, [half], { ...half, total: '60.50' })).not.toThrow();
    expect(() => assertWithinOriginal(original, [half], { total: '60.50', neto: '60.50', ivaTotal: '0.00', conc: '0.00', opEx: '0.00', trib: '0.00', iva: [], tributos: [] })).toThrow();
  });
});
