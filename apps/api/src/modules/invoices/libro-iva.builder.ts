import Decimal from 'decimal.js';
import { buildXlsx } from '../../common/export/tabular';
import type { TabularColumn } from '../../common/export/tabular';
import { AR_TIME_ZONE, IVA_RATES, voucherTypeInfo } from '@realfy/shared';

/** Lo que el libro necesita de cada comprobante. Los importes salen en pesos con la cotización del propio comprobante. */
export interface LibroIvaVoucher {
  cbteFch?: Date | string | null;
  emittedAt?: Date | string | null;
  createdAt?: Date | string | null;
  cbteTipo: number;
  puntoDeVenta: number;
  numero: number;
  docTipo: number;
  docNro?: string | null;
  /** Razón social del RECEPTOR (el comprador): el libro de ventas lista a quién se le vendió. */
  receptorName?: string | null;
  impTotal: unknown;
  impNeto: unknown;
  impIva: unknown;
  impTotConc?: unknown;
  impOpEx?: unknown;
  impExento?: unknown;
  impTrib?: unknown;
  ivaArray?: Array<{ Id?: number; BaseImp?: number | string; Importe?: number | string }> | null;
  cae?: string | null;
  /** `externo`: comprobante emitido fuera del sistema y registrado con lo que devolvió ARCA. */
  origin?: string | null;
  monId?: string | null;
  monCotiz?: unknown;
}

export const LIBRO_IVA_COLUMNS: TabularColumn[] = [
  { header: 'Fecha', key: 'fecha', width: 12 },
  { header: 'Tipo Cbte', key: 'tipo', width: 12, numeric: true },
  { header: 'Pto. Vta.', key: 'ptoVta', width: 10, numeric: true },
  { header: 'Número', key: 'numero', width: 12, numeric: true },
  { header: 'Doc. Tipo', key: 'docTipo', width: 10, numeric: true },
  { header: 'Doc. Nro.', key: 'docNro', width: 16 },
  { header: 'Razón Social', key: 'razonSocial', width: 35 },
  { header: 'Moneda', key: 'moneda', width: 8 },
  { header: 'Cotización', key: 'cotizacion', width: 12, numeric: true },
  { header: 'Imp. Total ($)', key: 'impTotal', width: 16, numeric: true },
  { header: 'Imp. No Gravado ($)', key: 'impNoGravado', width: 18, numeric: true },
  { header: 'Imp. Exento ($)', key: 'impExento', width: 16, numeric: true },
  { header: 'Imp. Neto ($)', key: 'impNeto', width: 16, numeric: true },
  { header: 'Alíc. IVA', key: 'alicuotaIva', width: 12, numeric: true },
  { header: 'IVA ($)', key: 'iva', width: 14, numeric: true },
  { header: 'Imp. Trib. ($)', key: 'impTrib', width: 14, numeric: true },
  { header: 'CAE', key: 'cae', width: 16 },
];

const MARKER_BY_ENVIRONMENT: Record<string, string> = {
  simulado: 'DOCUMENTO DE PRUEBA: comprobantes simulados, sin validez fiscal',
  homologacion: 'DOCUMENTO DE PRUEBA: comprobantes de homologación, sin validez fiscal',
};

/** Día del comprobante (dd/mm/aaaa). `cbteFch` ya es un día calendario; las otras fechas se pasan a hora de Buenos Aires. */
function voucherDay(voucher: LibroIvaVoucher): string {
  if (voucher.cbteFch) {
    const d = new Date(voucher.cbteFch);
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  }
  const instant = voucher.emittedAt ?? voucher.createdAt;
  if (!instant) return '';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: AR_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(instant));
}

function alicuotaOf(voucher: LibroIvaVoucher): number | string {
  // Un comprobante externo sin las alícuotas que devolvió ARCA no se puede abrir por alícuota: queda "Sin dato".
  if (voucher.origin === 'externo' && !(voucher.ivaArray && voucher.ivaArray.length > 0)) return 'Sin dato';
  const lines = (voucher.ivaArray ?? []).filter((l) => l && l.Id != null);
  const ids = [...new Set(lines.map((l) => Number(l.Id)))];
  if (ids.length > 1) return 'Varias';
  if (ids.length === 1) return Number(IVA_RATES[ids[0]] ?? 0);
  // Sin el código de ARCA (comprobantes viejos): la tasa se deduce de lo informado.
  const first = voucher.ivaArray?.[0];
  if (first?.BaseImp && Number(first.BaseImp) > 0) {
    return new Decimal(first.Importe ?? 0).div(first.BaseImp).times(100).toDecimalPlaces(2).toNumber();
  }
  return 0;
}

/**
 * Libro IVA Ventas de un emisor y un período, en pesos: cada importe se convierte con la cotización del
 * comprobante (las columnas Moneda y Cotización dicen cómo) y las notas de crédito restan. Un libro de pruebas
 * (simulado u homologación) lleva la leyenda al pie y en el nombre de la hoja.
 */
export async function buildLibroIvaExcel(
  vouchers: LibroIvaVoucher[],
  period: string,
  options: { environment?: string; issuerLabel?: string } = {},
): Promise<Buffer> {
  const sign = (v: LibroIvaVoucher) => (voucherTypeInfo(v.cbteTipo)?.kind === 'credito' ? new Decimal(-1) : new Decimal(1));
  const rate = (v: LibroIvaVoucher) => new Decimal(String(v.monCotiz ?? '1'));
  const pesos = (v: LibroIvaVoucher, value: unknown) =>
    new Decimal(String(value ?? '0')).times(rate(v)).times(sign(v)).toDecimalPlaces(2);

  // Redondeo coherente: cada importe se redondea al centavo y el IVA de la fila es lo que falta para el total, de modo que
  // las columnas de una fila siempre suman su total (si no, un renglón en dólares queda con diferencias de centavos).
  const rows = vouchers.map((v) => {
    const total = pesos(v, v.impTotal);
    const noGravado = pesos(v, v.impTotConc);
    const exento = pesos(v, v.impOpEx ?? v.impExento);
    const neto = pesos(v, v.impNeto);
    const trib = pesos(v, v.impTrib);
    // Solo si lo informado es coherente (las partes suman el total); si no, se informa tal cual, sin tapar la diferencia.
    const raw = (value: unknown) => new Decimal(String(value ?? '0'));
    const coherent = raw(v.impTotConc).plus(raw(v.impOpEx ?? v.impExento)).plus(raw(v.impNeto)).plus(raw(v.impTrib)).plus(raw(v.impIva)).eq(raw(v.impTotal));
    const iva = coherent ? total.minus(noGravado).minus(exento).minus(neto).minus(trib) : pesos(v, v.impIva);
    return { v, total, noGravado, exento, neto, trib, iva };
  }).map(({ v, total, noGravado, exento, neto, trib, iva }) => ({
    fecha: voucherDay(v),
    tipo: v.cbteTipo,
    ptoVta: v.puntoDeVenta,
    numero: v.numero,
    docTipo: v.docTipo,
    docNro: v.docNro ?? '',
    razonSocial: v.origin === 'externo' ? `(externo) ${v.receptorName ?? 'Sin dato'}` : (v.receptorName ?? ''),
    moneda: v.monId ?? 'PES',
    cotizacion: rate(v).toDecimalPlaces(4).toNumber(),
    impTotal: total.toNumber(),
    impNoGravado: noGravado.toNumber(),
    impExento: exento.toNumber(),
    impNeto: neto.toNumber(),
    alicuotaIva: alicuotaOf(v),
    iva: iva.toNumber(),
    impTrib: trib.toNumber(),
    cae: v.cae ?? '',
  }));

  const sum = (field: 'impTotal' | 'impNeto' | 'iva') =>
    rows.reduce((acc, row) => acc.plus(row[field]), new Decimal(0)).toDecimalPlaces(2).toNumber();
  const marker = options.environment ? MARKER_BY_ENVIRONMENT[options.environment] : undefined;
  const name = `Libro IVA Ventas ${period}${marker ? ' PRUEBA' : ''}`;

  return buildXlsx([
    {
      name,
      columns: LIBRO_IVA_COLUMNS,
      rows,
      total: { values: { fecha: 'TOTAL', impTotal: sum('impTotal'), impNeto: sum('impNeto'), iva: sum('iva') } },
      ...(marker ? { footnote: marker } : {}),
    },
  ]);
}
