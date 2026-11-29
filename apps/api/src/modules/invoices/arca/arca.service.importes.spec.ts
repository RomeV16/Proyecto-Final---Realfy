import Decimal from 'decimal.js';
import { BadRequestException } from '@nestjs/common';
import { FiscalCondition } from '@realfy/shared';
import { ArcaService, resolveIvaBreakdown, type ArcaEmitPayload } from './arca.service';

/** El cuerpo de FECAESolicitar que arma el servicio, sin pasar por la red. */
function build(payload: Partial<ArcaEmitPayload> & { letra: ArcaEmitPayload['letra'] }): any {
  const service = new ArcaService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  const base: ArcaEmitPayload = {
    puntoDeVenta: 1,
    cbteTipo: payload.letra === 'A' ? 1 : payload.letra === 'B' ? 6 : 11,
    amount: '1210.00',
    ivaRate: 21,
    concepto: 1,
    docTipo: 80,
    docNro: '30000000015',
    receptorFiscalCondition: FiscalCondition.ResponsableInscripto,
    ...payload,
  };
  return (service as any).buildVoucherData('30-00000003-1', 1, base, 8);
}

const D = (v: string) => new Decimal(v);

describe('CP-1908: resolveIvaBreakdown', () => {
  it('una factura C no lleva desglose', () => {
    expect(resolveIvaBreakdown('C', D('100'), D('0'), [{ Id: 5, BaseImp: 100, Importe: 21 }])).toBeUndefined();
  });

  it('usa el desglose que manda quien emite', () => {
    const given = [{ Id: 4, BaseImp: 100, Importe: 10.5 }];
    expect(resolveIvaBreakdown('A', D('100'), D('10.5'), given)).toBe(given);
  });

  it('sin IVA informa el neto con la alícuota de 0 %', () => {
    expect(resolveIvaBreakdown('B', D('100'), D('0'))).toEqual([{ Id: 3, BaseImp: 100, Importe: 0 }]);
    expect(resolveIvaBreakdown('B', D('0'), D('0'))).toBeUndefined();
  });

  it.each([
    ['10.5', '1000', '105', 4],
    ['21', '1000', '210', 5],
    ['27', '100', '27', 6],
    ['2.5', '1000', '25', 9],
    ['5', '200', '10', 8],
  ])('deduce la alícuota %s % cuando el IVA corresponde a una sola', (_rate, neto, iva, id) => {
    expect(resolveIvaBreakdown('A', D(neto), D(iva))).toEqual([{ Id: id, BaseImp: Number(neto), Importe: Number(iva) }]);
  });

  it('si el IVA no es el de una alícuota (o no hay neto) exige el desglose', () => {
    expect(() => resolveIvaBreakdown('A', D('1000'), D('199'))).toThrow(BadRequestException);
    expect(() => resolveIvaBreakdown('A', D('0'), D('21'))).toThrow(BadRequestException);
    // 21 % con un centavo de diferencia tampoco es una sola alícuota
    expect(() => resolveIvaBreakdown('A', D('1000'), D('210.01'))).toThrow(BadRequestException);
  });
});

describe('CP-1908: ArcaService: cuerpo del comprobante con importes calculados', () => {
  it('informa el no gravado, el exento y los tributos en lugar de ceros', () => {
    const data = build({
      letra: 'A',
      amount: '1349.00',
      impNeto: '1000.00',
      impIVA: '210.00',
      impTotConc: '40.00',
      impOpEx: '10.00',
      impTrib: '89.00',
      cbteFch: new Date('2026-11-28T00:00:00Z'),
      ivaArray: [{ Id: 5, BaseImp: 1000, Importe: 210 }],
    });
    expect(data).toMatchObject({
      CbteFch: 20261128,
      ImpTotal: 1349,
      ImpNeto: 1000,
      ImpIVA: 210,
      ImpTotConc: 40,
      ImpOpEx: 10,
      ImpTrib: 89,
      Iva: [{ Id: 5, BaseImp: 1000, Importe: 210 }],
    });
  });

  it('sin importes calculados deduce neto e IVA del total, como antes', () => {
    const data = build({ letra: 'A', amount: '1210.00' });
    expect(data).toMatchObject({ ImpNeto: 1000, ImpIVA: 210, ImpTotConc: 0, ImpOpEx: 0, ImpTrib: 0 });
    expect(data.Iva).toEqual([{ Id: 5, BaseImp: 1000, Importe: 210 }]);
  });

  it('una factura C informa todo como neto y sin IVA', () => {
    const data = build({ letra: 'C', amount: '1000.00', impNeto: '1000.00', impIVA: '0.00' });
    expect(data).toMatchObject({ ImpNeto: 1000, ImpIVA: 0 });
    expect(data).not.toHaveProperty('Iva');
  });

  it('los servicios llevan sus fechas y el período asociado se informa completo', () => {
    const data = build({
      letra: 'B',
      concepto: 2,
      impNeto: '100.00',
      impIVA: '0.00',
      amount: '100.00',
      fchServDesde: new Date('2026-11-01T00:00:00Z'),
      fchServHasta: new Date('2026-11-30T00:00:00Z'),
      fchVtoPago: new Date('2026-11-30T00:00:00Z'),
      periodoAsocDesde: new Date('2026-10-01T00:00:00Z'),
      periodoAsocHasta: new Date('2026-10-31T00:00:00Z'),
      opcionales: [{ Id: '2101', Valor: 'x' }],
    });
    expect(data).toMatchObject({
      FchServDesde: 20261101,
      FchServHasta: 20261130,
      FchVtoPago: 20261130,
      PeriodoAsoc: { FchDesde: 20261001, FchHasta: 20261031 },
      Opcionales: [{ Id: '2101', Valor: 'x' }],
      Iva: [{ Id: 3, BaseImp: 100, Importe: 0 }],
    });
  });
});
