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
import { readAmount, EXCHANGE_RATE_SPEC, INVOICE_QUANTITY, INVOICE_UNIT_PRICE, MONEY, PERCENT, type AmountSpec, type NumberLocale } from '@/lib/amount-input';

/**
 * Lo que el asistente de "Nueva factura" guarda paso a paso. Los importes, las
 * cantidades y las cotizaciones son texto tal como los escribe la persona, en el idioma de la interfaz
 * («1.500,25» en español, «1,500.25» en inglés): se leen con `readAmount` y viajan como decimal con punto;
 * nada pasa por un número de coma flotante.
 */

/** Cantidad de un renglón: mayor que cero, hasta 6 decimales. */
export const QUANTITY: AmountSpec = INVOICE_QUANTITY;
/** Precio unitario: sin signo, hasta 6 decimales. */
export const UNIT_PRICE: AmountSpec = INVOICE_UNIT_PRICE;
/** Importe y base de un tributo, y su alícuota. */
export const TRIBUTE_AMOUNT: AmountSpec = { ...MONEY, pad: false };
export const TRIBUTE_RATE: AmountSpec = PERCENT;
/** Cotización de la moneda: mayor que cero. */
export const EXCHANGE_RATE: AmountSpec = EXCHANGE_RATE_SPEC;

/** Lo escrito como decimal con punto; lo que no se entiende queda vacío (nunca se reinterpreta con otro idioma). */
const canon = (raw: string, locale: NumberLocale, spec: AmountSpec): string => readAmount(raw, locale, spec) ?? '';

/** Los renglones y la cotización con los números ya leídos (decimal con punto). */
export function canonicalItems(items: ItemsStepData, locale: NumberLocale): ItemsStepData {
  return {
    ...items,
    items: items.items.map((i) => ({
      ...i,
      cantidad: canon(i.cantidad, locale, QUANTITY),
      precioUnitario: canon(i.precioUnitario, locale, UNIT_PRICE),
    })),
    monCotiz: canon(items.monCotiz, locale, EXCHANGE_RATE),
  };
}

/** Los tributos con los números ya leídos (decimal con punto). */
export function canonicalTributos(tributos: TributoRow[], locale: NumberLocale): TributoRow[] {
  return tributos.map((t) => ({
    ...t,
    baseImp: canon(t.baseImp, locale, TRIBUTE_AMOUNT),
    alic: canon(t.alic, locale, TRIBUTE_RATE),
    importe: canon(t.importe, locale, TRIBUTE_AMOUNT),
  }));
}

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
export function tributosTotal(tributos: Pick<TributoRow, 'importe'>[], locale: NumberLocale): string {
  return canonicalTributosTotal(tributos.map((t) => ({ importe: canon(t.importe, locale, TRIBUTE_AMOUNT) })));
}

/** Lo mismo con los importes ya leídos: un texto que no es un importe no suma. */
function canonicalTributosTotal(tributos: Pick<TributoRow, 'importe'>[]): string {
  return (tributos.reduce((acc, t) => acc + cents(t.importe), 0) / 100).toFixed(2);
}

/** Importes del comprobante con lo que cargó la persona en el paso de renglones y en el de tributos. */
export function amountsOf(state: Pick<WizardState, 'issuer' | 'items' | 'advanced'>, locale: NumberLocale): InvoiceAmounts {
  return amountsOfCanonical({
    issuer: state.issuer,
    items: canonicalItems(state.items, locale),
    advanced: { ...state.advanced, tributos: canonicalTributos(state.advanced.tributos, locale) },
  });
}

/** Los importes de un estado cuyos números ya son decimales con punto (ya pasó por `canonicalItems` y `canonicalTributos`). */
function amountsOfCanonical(state: Pick<WizardState, 'issuer' | 'items' | 'advanced'>): InvoiceAmounts {
  const info = voucherTypeInfo(state.issuer.cbteTipo);
  return computeInvoiceAmounts(
    state.items.items.map((i) => ({ quantity: i.cantidad, unitPrice: i.precioUnitario, alicuotaId: i.alicuotaIvaId })),
    info?.letra ?? 'C',
    { impTrib: canonicalTributosTotal(state.advanced.tributos) },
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
export function buildInvoiceBody(typed: WizardState, locale: NumberLocale): BuiltInvoice {
  // Los números escritos se leen una sola vez, acá; de acá para abajo todo es decimal con punto.
  const state: WizardState = {
    ...typed,
    items: canonicalItems(typed.items, locale),
    advanced: { ...typed.advanced, tributos: canonicalTributos(typed.advanced.tributos, locale) },
  };
  const { issuer, receptor, items, advanced } = state;
  const info = voucherTypeInfo(issuer.cbteTipo);
  const letra = info?.letra ?? 'C';
  const amounts = amountsOfCanonical(state);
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
    impTrib: canonicalTributosTotal(tributos),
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
      cantidad: i.cantidad,
      precioUnitario: i.precioUnitario,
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
