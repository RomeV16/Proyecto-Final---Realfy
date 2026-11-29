import {
  computeInvoiceAmounts,
  fiscalConditionForReceptorId,
  parseDecimal,
  requiresAssociatedVoucher,
  voucherTypeInfo,
  type EmitCreditNoteBody,
  type EmitInvoiceBody,
  type InvoiceAmounts,
} from '@realfy/shared';

/**
 * Lo que el asistente de "Nueva factura" guarda paso a paso. Los importes, las
 * cantidades y las cotizaciones son texto decimal (como las escribe la persona):
 * nada pasa por un número de coma flotante.
 */

export interface IssuerStepData {
  issuerId: string;
  /** Número (no el id) del punto de venta elegido. */
  ptoVta: number;
  cbteTipo: number;
  concepto: 1 | 2 | 3;
  /** `AAAA-MM-DD`. */
  cbteFch: string;
  issuerFiscalCondition: string;
}

export interface ReceptorStepData {
  docTipo: number;
  docNro: string;
  razonSocial: string;
  condicionIvaReceptorId: number;
  domicilio: string;
}

export interface LineItem {
  descripcion: string;
  cantidad: string;
  precioUnitario: string;
  alicuotaIvaId: number;
}

export interface ItemsStepData {
  items: LineItem[];
  monId: 'PES' | 'DOL';
  monCotiz: string;
}

export interface TributoRow {
  id: string;
  desc: string;
  baseImp: string;
  alic: string;
  importe: string;
}

export interface OpcionalRow {
  id: string;
  valor: string;
}

export interface CbteAsocRow {
  tipo: string;
  ptoVta: string;
  nro: string;
}

export interface AdvancedStepData {
  periodoDesde: string;
  periodoHasta: string;
  fchServDesde: string;
  fchServHasta: string;
  fchVtoPago: string;
  tributos: TributoRow[];
  opcionales: OpcionalRow[];
  cbtesAsoc: CbteAsocRow[];
}

export interface WizardState {
  issuer: IssuerStepData;
  receptor: ReceptorStepData;
  items: ItemsStepData;
  advanced: AdvancedStepData;
  clientRequestId: string;
  paymentId?: string;
}

/** Suma de los importes de los tributos, en centavos enteros y como texto con dos decimales. */
export function tributosTotal(tributos: Pick<TributoRow, 'importe'>[]): string {
  return (tributos.reduce((acc, t) => acc + cents(t.importe), 0) / 100).toFixed(2);
}

/** Importes del comprobante con lo que cargó la persona en el paso de renglones y en el de tributos. */
export function amountsOf(state: Pick<WizardState, 'issuer' | 'items' | 'advanced'>): InvoiceAmounts {
  const info = voucherTypeInfo(state.issuer.cbteTipo);
  return computeInvoiceAmounts(
    state.items.items.map((i) => ({ quantity: i.cantidad, unitPrice: i.precioUnitario, alicuotaId: i.alicuotaIvaId })),
    info?.letra ?? 'C',
    { impTrib: tributosTotal(state.advanced.tributos) },
  );
}

/** Centavos enteros de un texto decimal (0 si no es un importe); evita sumar importes como números de coma flotante. */
function cents(raw: string): number {
  const value = parseDecimal(raw);
  return value ? value.times(100).toDecimalPlaces(0).toNumber() : 0;
}

/** Documento tal como lo espera el esquema: solo dígitos, y `0` para consumidor final. */
export function normalizeDocNumber(docTipo: number, docNro: string): string {
  if (docTipo === 99) return '0';
  return docNro.replace(/\D/g, '');
}

export type BuiltInvoice =
  | { kind: 'invoice'; path: '/invoices/emit'; body: EmitInvoiceBody }
  | { kind: 'creditNote'; path: '/invoices/emit-nc'; body: EmitCreditNoteBody };

/**
 * Cuerpo exacto que se manda a la API: el tipo de entrada del esquema compartido, así que un campo que el esquema
 * renombre o exija deja de compilar acá. Las notas de crédito van a `/invoices/emit-nc`; el resto, a `/invoices/emit`
 * (y `/invoices/preview` recibe el mismo cuerpo que `/emit`).
 */
export function buildInvoiceBody(state: WizardState): BuiltInvoice {
  const { issuer, receptor, items, advanced } = state;
  const info = voucherTypeInfo(issuer.cbteTipo);
  const letra = info?.letra ?? 'C';
  const amounts = amountsOf(state);
  const services = issuer.concepto !== 1;

  const tributos = advanced.tributos
    .filter((t) => t.id.trim() !== '' || t.importe.trim() !== '')
    .map((t) => ({
      id: Number(t.id) || 0,
      ...(t.desc.trim() ? { desc: t.desc.trim() } : {}),
      baseImp: (parseDecimal(t.baseImp) ?? parseDecimal(amounts.impNeto))?.toFixed(2) ?? '0.00',
      alic: (parseDecimal(t.alic) ?? parseDecimal('0'))!.toFixed(2),
      importe: (parseDecimal(t.importe) ?? parseDecimal('0'))!.toFixed(2),
    }));
  const opcionales = advanced.opcionales
    .filter((o) => o.id.trim() !== '')
    .map((o) => ({ id: o.id.trim(), valor: o.valor.trim() }));
  const cbtesAsoc = requiresAssociatedVoucher(issuer.cbteTipo)
    ? advanced.cbtesAsoc.map((c) => ({ tipo: Number(c.tipo), ptoVta: Number(c.ptoVta), nro: Number(c.nro) }))
    : [];

  const description = items.items
    .map((i) => i.descripcion.trim())
    .filter(Boolean)
    .join(' / ')
    .slice(0, 500);

  const body: EmitInvoiceBody = {
    clientRequestId: state.clientRequestId,
    issuerId: issuer.issuerId,
    ptoVta: issuer.ptoVta,
    cbteTipo: issuer.cbteTipo,
    concepto: issuer.concepto,
    cbteFch: issuer.cbteFch,
    receptor: {
      docTipo: receptor.docTipo,
      docNro: normalizeDocNumber(receptor.docTipo, receptor.docNro),
      businessName: receptor.razonSocial.trim(),
      fiscalCondition: fiscalConditionForReceptorId(receptor.condicionIvaReceptorId),
      condicionIVAReceptorId: receptor.condicionIvaReceptorId,
      ...(receptor.domicilio.trim() ? { address: receptor.domicilio.trim() } : {}),
    },
    impTotal: amounts.impTotal,
    impNeto: amounts.impNeto,
    impIVA: amounts.impIVA,
    impTotConc: amounts.impTotConc,
    impOpEx: amounts.impOpEx,
    impTrib: tributosTotal(tributos),
    monId: items.monId,
    monCotiz: items.monId === 'PES' ? '1' : (parseDecimal(items.monCotiz)?.toString() ?? '0'),
    ...(letra !== 'C' && amounts.iva.length > 0 ? { iva: amounts.iva } : {}),
    ...(tributos.length > 0 ? { tributos } : {}),
    ...(opcionales.length > 0 ? { opcionales } : {}),
    ...(services
      ? { fchServDesde: advanced.fchServDesde, fchServHasta: advanced.fchServHasta, fchVtoPago: advanced.fchVtoPago }
      : {}),
    ...(advanced.periodoDesde && advanced.periodoHasta
      ? { periodoAsocDesde: advanced.periodoDesde, periodoAsocHasta: advanced.periodoHasta }
      : {}),
    ...(description ? { description } : {}),
    // Los renglones tal como se cargaron: el servidor recalcula los importes con ellos y los guarda para el PDF.
    renglones: items.items.map((i) => ({
      descripcion: i.descripcion.trim().slice(0, 200),
      cantidad: i.cantidad.trim().replace(',', '.'),
      precioUnitario: i.precioUnitario.trim().replace(',', '.'),
      alicuotaId: i.alicuotaIvaId,
    })),
    ...(state.paymentId ? { paymentId: state.paymentId } : {}),
  };

  if (info?.kind === 'credito') {
    const creditNote: EmitCreditNoteBody = { ...body, cbtesAsoc };
    return { kind: 'creditNote', path: '/invoices/emit-nc', body: creditNote };
  }
  return { kind: 'invoice', path: '/invoices/emit', body: cbtesAsoc.length > 0 ? { ...body, cbtesAsoc } : body };
}
