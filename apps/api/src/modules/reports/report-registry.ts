/** Columna de un reporte: la misma definición sirve para el Excel y el PDF. */
export interface ReportColumn {
  header: string;
  /** Encabezado en inglés, para quien descarga con la interfaz en ese idioma. */
  headerEn: string;
  key: string;
  width: number;
  numeric?: boolean;
}

/** Idioma de los archivos y correos de un reporte. */
export type ReportLang = 'es' | 'en';

/** Método de ReportsService que arma los datos de un reporte. */
export type ReportMethod =
  | 'getOwnerStatement'
  | 'getPropertyProfitability'
  | 'getCashFlow'
  | 'getCommissionSummary'
  | 'getPipelineAnalytics'
  | 'getMorosidad';

export interface ReportDefinition {
  key: string;
  /** Título que lleva el reporte (también nombre de la hoja de Excel). */
  title: string;
  titleEn: string;
  method: ReportMethod;
  /** Prefijo del nombre del archivo descargado o adjunto. */
  fileName: string;
  /** Claves de los datos que se imprimen en el PDF, en orden. */
  pdf: { keys: string[] };
  /** Columnas de la planilla. */
  excel: ReportColumn[];
}

/** Columna de importe: `[encabezado, encabezado en inglés, clave, ancho]`. */
type ColumnSpec = [header: string, headerEn: string, key: string, width: number, numeric?: boolean];

function define(
  key: string,
  titles: [es: string, en: string],
  method: ReportMethod,
  fileName: string,
  columns: ColumnSpec[],
): ReportDefinition {
  const excel = columns.map(([header, headerEn, colKey, width, numeric]) => ({
    header,
    headerEn,
    key: colKey,
    width,
    numeric,
  }));
  return { key, title: titles[0], titleEn: titles[1], method, fileName, pdf: { keys: excel.map((c) => c.key) }, excel };
}

const MONEDA: ColumnSpec = ['Moneda', 'Currency', 'moneda', 10];

/**
 * Único lugar donde se declara qué reportes existen. El controlador, el
 * programador de envíos y los generadores de PDF y Excel leen de acá; para
 * agregar un reporte alcanza con sumar una entrada y el método del servicio.
 */
export const REPORT_REGISTRY = {
  ownerStatement: define('ownerStatement', ['Estado de Cuenta del Locador', 'Lessor Statement'], 'getOwnerStatement', 'estado-locador', [
    ['Período', 'Period', 'periodo', 14],
    ['Propiedad', 'Property', 'propiedad', 30],
    MONEDA,
    ['Cobrado', 'Collected', 'cobrado', 16, true],
    ['Comisión', 'Commission', 'comision', 16, true],
    ['Honorarios', 'Fees', 'honorarios', 16, true],
    ['Deducciones', 'Deductions', 'deducciones', 16, true],
    ['Depósito Neto', 'Net Deposit', 'depositoNeto', 18, true],
  ]),
  propertyProfitability: define('propertyProfitability', ['Rentabilidad por Propiedad', 'Property Profitability'], 'getPropertyProfitability', 'rentabilidad-propiedad', [
    ['Propiedad', 'Property', 'propiedad', 30],
    MONEDA,
    ['Cobrado', 'Collected', 'cobrado', 16, true],
    ['Facturado', 'Invoiced', 'facturado', 16, true],
    ['Comisiones', 'Commissions', 'comisiones', 16, true],
    ['Ingreso Neto', 'Net Income', 'ingresoNeto', 18, true],
  ]),
  cashFlow: define('cashFlow', ['Flujo de Caja Mensual', 'Monthly Cash Flow'], 'getCashFlow', 'flujo-caja', [
    ['Mes', 'Month', 'mes', 22],
    MONEDA,
    ['Ingresos', 'Inflows', 'ingresos', 16, true],
    ['Egresos', 'Outflows', 'egresos', 16, true],
    ['Facturado', 'Invoiced', 'facturado', 16, true],
    ['Saldo Neto', 'Net Balance', 'saldoNeto', 18, true],
  ]),
  commissionSummary: define('commissionSummary', ['Resumen de Comisiones', 'Commission Summary'], 'getCommissionSummary', 'resumen-comisiones', [
    ['Propiedad', 'Property', 'propiedad', 30],
    ['Locador', 'Lessor', 'propietario', 25],
    ['Período', 'Period', 'periodo', 14],
    ['Tipo Comisión', 'Commission Type', 'tipoComision', 16],
    MONEDA,
    ['Comisión', 'Commission', 'comision', 16, true],
    ['Honorarios', 'Fees', 'honorarios', 16, true],
    ['Total', 'Total', 'total', 16, true],
  ]),
  pipelineAnalytics: define('pipelineAnalytics', ['Analítica de Pipeline', 'Pipeline Analytics'], 'getPipelineAnalytics', 'analitica-pipeline', [
    ['Etapa', 'Stage', 'etapa', 25],
    ['Interesados Actuales', 'Current Leads', 'leadsActuales', 16, true],
    ['Convertidos', 'Converted', 'convertidos', 16, true],
    ['Perdidos', 'Lost', 'perdidos', 16, true],
    ['Tasa Conversión', 'Conversion Rate', 'tasaConversion', 18],
    ['Promedio Conversión (días)', 'Average Conversion (days)', 'promedioConversionDias', 22, true],
  ]),
  morosidad: define('morosidad', ['Reporte de Morosidad', 'Delinquency Report'], 'getMorosidad', 'morosidad', [
    ['Propiedad', 'Property', 'propiedad', 30],
    ['Inquilino', 'Tenant', 'inquilino', 25],
    ['Período', 'Period', 'periodo', 14],
    ['Vencimiento', 'Due Date', 'vencimiento', 14],
    ['Días Vencidos', 'Days Overdue', 'diasVencidos', 16, true],
    ['Monto', 'Amount', 'monto', 16, true],
    MONEDA,
  ]),
} as const satisfies Record<string, ReportDefinition>;

export type ReportKey = keyof typeof REPORT_REGISTRY;

export const REPORT_KEYS = Object.keys(REPORT_REGISTRY) as ReportKey[];

/** Definición de un reporte por su clave; undefined si no existe. */
export function findReport(key: string): ReportDefinition | undefined {
  return (REPORT_REGISTRY as Record<string, ReportDefinition>)[key];
}
