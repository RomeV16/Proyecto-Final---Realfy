import { EmitInvoiceDtoSchema, EmitNotaCreditoDtoSchema, fiscalConditionForReceptorId } from './invoices';
import { FiscalCondition } from '../enums';

const ISSUER = 'b0000000-0000-4000-8000-000000000001';

function facturaC(overrides: Record<string, unknown> = {}) {
  return {
    issuerId: ISSUER,
    ptoVta: 1,
    cbteTipo: 11,
    concepto: 2,
    cbteFch: '2026-11-27',
    receptor: { docTipo: 99, docNro: '0', businessName: 'Consumidor Final', fiscalCondition: FiscalCondition.ConsumidorFinal, condicionIVAReceptorId: 5 },
    impTotal: '1000.00',
    impNeto: '1000.00',
    fchServDesde: '2026-11-01',
    fchServHasta: '2026-11-30',
    fchVtoPago: '2026-11-30',
    ...overrides,
  };
}

function facturaA(overrides: Record<string, unknown> = {}) {
  return {
    issuerId: ISSUER,
    ptoVta: 1,
    cbteTipo: 1,
    concepto: 1,
    cbteFch: '2026-11-27',
    receptor: { docTipo: 80, docNro: '30000000015', businessName: 'Cliente SA', fiscalCondition: FiscalCondition.ResponsableInscripto, condicionIVAReceptorId: 1 },
    impTotal: '121.00',
    impNeto: '100.00',
    impIVA: '21.00',
    iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }],
    ...overrides,
  };
}

const problems = (schema: typeof EmitInvoiceDtoSchema | typeof EmitNotaCreditoDtoSchema, body: unknown) => {
  const result = schema.safeParse(body);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('CP-1903: EmitInvoiceDtoSchema', () => {
  it('acepta el cuerpo del asistente y completa los valores por defecto', () => {
    const parsed = EmitInvoiceDtoSchema.parse(facturaC());
    expect(parsed).toMatchObject({ impTotConc: '0', impOpEx: '0', impTrib: '0', impIVA: '0', monId: 'PES', monCotiz: '1' });
  });

  it('rechaza el cuerpo con los nombres y formatos que mandaba la web', () => {
    const legacy = {
      issuerId: ISSUER,
      pdvId: ISSUER,
      cbteTipo: 11,
      concepto: 2,
      cbteFch: '20261127',
      receptor: { docTipo: 99, docNro: '0', razonSocial: 'X', condicionIvaReceptorId: 5 },
      impNeto: 1000,
      impIva: 0,
      impTotal: 1000,
    };
    const list = problems(EmitInvoiceDtoSchema, legacy);
    expect(list.join('|')).toMatch(/ptoVta/);
    expect(list.join('|')).toMatch(/cbteFch/);
    expect(list.join('|')).toMatch(/businessName/);
    expect(list.join('|')).toMatch(/impTotal/);
  });

  it('los importes son texto decimal con dos decimales como máximo', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: 1000 }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1000.005', impNeto: '1000.005' }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '-1', impNeto: '-1' }))).not.toEqual([]);
  });

  it('la suma de las partes es exacta, sin tolerancia', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1000.01' }))).toEqual(['impTotal: impTotal mismatch with sum of parts']);
    // 0.1 + 0.2 no es 0.3 en coma flotante, pero sí en decimales.
    expect(problems(EmitInvoiceDtoSchema, facturaA({ impTotal: '0.36', impNeto: '0.30', impIVA: '0.06', iva: [{ id: 5, baseImp: '0.30', importe: '0.06' }] }))).toEqual([]);
  });

  it('exige las fechas de servicio con su orden y fechas que existen', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ fchServDesde: undefined }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ fchServDesde: '2026-12-01' }))).toEqual([
      'fchServHasta: fchServHasta must not be before fchServDesde',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ fchVtoPago: '2026-11-20' }))).toEqual([
      'fchVtoPago: fchVtoPago must not be before cbteFch',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ cbteFch: '2026-02-31' }))).not.toEqual([]);
  });

  it('valida el documento del receptor según su tipo', () => {
    const receptor = (docTipo: number, docNro: string, condicionIVAReceptorId = 5) => ({
      docTipo,
      docNro,
      businessName: 'X',
      fiscalCondition: FiscalCondition.ConsumidorFinal,
      condicionIVAReceptorId,
    });
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(99, '123') }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(96, '00000001') }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(96, '123') }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(80, '30-00000001-5') }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(80, '3071') }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: receptor(50, '1') }))).not.toEqual([]);
  });

  it('la condición frente al IVA del receptor es uno de los códigos de ARCA', () => {
    const condicion: Record<number, FiscalCondition> = { 1: FiscalCondition.ResponsableInscripto, 4: FiscalCondition.Exento, 5: FiscalCondition.ConsumidorFinal, 6: FiscalCondition.Monotributista, 7: FiscalCondition.NoResponsable, 8: FiscalCondition.NoResponsable, 9: FiscalCondition.NoResponsable, 10: FiscalCondition.Exento, 13: FiscalCondition.Monotributista, 15: FiscalCondition.NoResponsable, 16: FiscalCondition.Monotributista };
    for (const id of [1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16]) {
      const receptor = { docTipo: 99, docNro: '0', businessName: 'X', fiscalCondition: condicion[id], condicionIVAReceptorId: id };
      expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor }))).toEqual([]);
    }
    const bad = { docTipo: 99, docNro: '0', businessName: 'X', fiscalCondition: FiscalCondition.ConsumidorFinal, condicionIVAReceptorId: 2 };
    expect(problems(EmitInvoiceDtoSchema, facturaC({ receptor: bad }))).not.toEqual([]);
  });

  it('una factura A pide CUIT y un receptor responsable inscripto o monotributo', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaA())).toEqual([]);
    const consumer = { docTipo: 99, docNro: '0', businessName: 'X', fiscalCondition: FiscalCondition.ConsumidorFinal, condicionIVAReceptorId: 5 };
    expect(problems(EmitInvoiceDtoSchema, facturaA({ receptor: consumer })).join('|')).toMatch(/condicionIVAReceptorId/);
    const dni = { ...consumer, docTipo: 96, docNro: '00000001', condicionIVAReceptorId: 1 };
    expect(problems(EmitInvoiceDtoSchema, facturaA({ receptor: dni })).join('|')).toMatch(/docTipo/);
  });

  it('el desglose de IVA suma el neto y el IVA, y una factura C no lo lleva', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaA({ iva: [{ id: 5, baseImp: '90.00', importe: '18.90' }] }))).toEqual([
      'iva: iva baseImp must add up to impNeto',
      'iva: iva importe must add up to impIVA',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ iva: [{ id: 5, baseImp: '100.00', importe: '20.00' }] }))).toEqual([
      'iva: iva importe must add up to impIVA',
      'iva.0.importe: IVA amount of rate 21% does not match its base',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ iva: [{ id: 77, baseImp: '100.00', importe: '21.00' }] }))).toEqual([
      'iva.0.id: IVA rate 77 is not valid',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1210.00', impNeto: '1000.00', impIVA: '210.00' }))).toEqual([
      'impIVA: A type C voucher does not break down IVA',
    ]);
  });

  it('los tributos explican el importe de tributos', () => {
    const tributo = { id: 2, baseImp: '1000.00', alic: '3.00', importe: '30.00' };
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1030.00', impTrib: '30.00', tributos: [tributo] }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1030.00', impTrib: '30.00' }))).toEqual([
      'tributos: impTrib needs the tributos that explain it',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1030.00', impTrib: '30.00', tributos: [{ ...tributo, importe: '20.00' }] }))).toEqual([
      'tributos: tributos importe must add up to impTrib',
    ]);
  });

  it('moneda: pesos con cotización 1 y dólares con una cotización mayor que cero', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ monId: 'PES', monCotiz: '2' }))).toEqual(['monCotiz: monCotiz must be 1 for PES']);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ monId: 'DOL', monCotiz: '1050.5' }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ monId: 'DOL', monCotiz: '0' }))).toEqual(['monCotiz: monCotiz must be greater than 0']);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ monId: 'EUR' }))).not.toEqual([]);
  });

  it('la nota de débito necesita su comprobante y la de crédito va por su propia ruta', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 2 })).join('|')).toMatch(/cbtesAsoc/);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 2, cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }] }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 3, cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }] }))).toEqual([
      'cbteTipo: Credit notes are emitted with /invoices/emit-nc',
    ]);
    // La letra del comprobante asociado tiene que ser la misma.
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 2, cbtesAsoc: [{ tipo: 6, ptoVta: 1, nro: 5 }] }))).toEqual([
      'cbtesAsoc.0.tipo: The associated voucher must have the same letter',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 4 }))).toEqual(['cbteTipo: cbteTipo 4 is not a supported voucher type']);
  });
});

describe('CP-1903: EmitNotaCreditoDtoSchema', () => {
  it('acepta una nota de crédito asociada y rechaza una factura', () => {
    expect(problems(EmitNotaCreditoDtoSchema, facturaA({ cbteTipo: 3, cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }] }))).toEqual([]);
    expect(problems(EmitNotaCreditoDtoSchema, facturaA({ cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }] }))).toEqual([
      'cbteTipo: Use a credit note type (3, 8 or 13)',
    ]);
    expect(problems(EmitNotaCreditoDtoSchema, facturaA({ cbteTipo: 3 })).join('|')).toMatch(/cbtesAsoc/);
    expect(
      problems(EmitNotaCreditoDtoSchema, facturaA({ cbteTipo: 3, cbtesAsoc: [{ tipo: 3, ptoVta: 1, nro: 5 }] })),
    ).toEqual(['cbtesAsoc.0.tipo: A credit note cannot be the associated voucher']);
  });
});

describe('fiscalConditionForReceptorId', () => {
  it('traduce el código de ARCA a la condición de la plataforma', () => {
    expect(fiscalConditionForReceptorId(1)).toBe(FiscalCondition.ResponsableInscripto);
    expect(fiscalConditionForReceptorId(5)).toBe(FiscalCondition.ConsumidorFinal);
    expect(fiscalConditionForReceptorId(6)).toBe(FiscalCondition.Monotributista);
    expect(fiscalConditionForReceptorId(13)).toBe(FiscalCondition.Monotributista);
    expect(fiscalConditionForReceptorId(4)).toBe(FiscalCondition.Exento);
    expect(fiscalConditionForReceptorId(9)).toBe(FiscalCondition.NoResponsable);
  });
});

describe('CP-1943: validación del servidor de punta a punta', () => {
  it('una factura C no lleva no gravado ni exento', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1000.00', impNeto: '800.00', impOpEx: '200.00' }))).toEqual([
      'impOpEx: A type C voucher has no exempt amount (impOpEx must be 0)',
    ]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '1000.00', impNeto: '800.00', impTotConc: '200.00' }))).toEqual([
      'impTotConc: A type C voucher has no untaxed amount (impTotConc must be 0)',
    ]);
  });

  it('el CUIT del receptor lleva su dígito verificador', () => {
    const cuit = (docNro: string) => ({ docTipo: 80, docNro, businessName: 'X', fiscalCondition: FiscalCondition.ResponsableInscripto, condicionIVAReceptorId: 1 });
    expect(problems(EmitInvoiceDtoSchema, facturaA({ receptor: cuit('30-00000001-5') }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ receptor: cuit('30-00000001-4') }))).toEqual([
      'receptor.docNro: docNro does not match the document type',
    ]);
  });

  it('la condición frente al IVA coincide con el código de ARCA', () => {
    const receptor = { docTipo: 80, docNro: '30000000015', businessName: 'X', fiscalCondition: FiscalCondition.Monotributista, condicionIVAReceptorId: 1 };
    expect(problems(EmitInvoiceDtoSchema, facturaA({ receptor }))).toEqual([
      'receptor.fiscalCondition: fiscalCondition does not match condicionIVAReceptorId',
    ]);
  });

  it('una factura B no se emite a un responsable inscripto', () => {
    const ri = { docTipo: 80, docNro: '30000000015', businessName: 'X', fiscalCondition: FiscalCondition.ResponsableInscripto, condicionIVAReceptorId: 1 };
    expect(problems(EmitInvoiceDtoSchema, facturaA({ cbteTipo: 6, receptor: ri })).join('|')).toMatch(/condicionIVAReceptorId/);
  });

  it('los renglones tienen que dar los importes', () => {
    const renglones = [{ descripcion: 'Honorarios', cantidad: '1', precioUnitario: '100.00', alicuotaId: 5 }];
    expect(problems(EmitInvoiceDtoSchema, facturaA({ renglones }))).toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaA({ renglones: [{ ...renglones[0], precioUnitario: '90.00' }] }))).toEqual([
      'renglones: renglones do not add up to the amounts of the voucher',
    ]);
  });

  it('el comprobante asociado y el período asociado son excluyentes', () => {
    const nd = facturaA({ cbteTipo: 2, cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 5 }], periodoAsocDesde: '2026-11-01', periodoAsocHasta: '2026-11-30' });
    expect(problems(EmitInvoiceDtoSchema, nd)).toEqual(['periodoAsocDesde: cbtesAsoc and periodoAsoc are mutually exclusive']);
  });

  it('los importes están acotados al rango de la base', () => {
    expect(problems(EmitInvoiceDtoSchema, facturaC({ impTotal: '12345678901234.00', impNeto: '12345678901234.00' }))).not.toEqual([]);
    expect(problems(EmitInvoiceDtoSchema, facturaC({ monId: 'DOL', monCotiz: '1234567.5' }))).not.toEqual([]);
  });
});
