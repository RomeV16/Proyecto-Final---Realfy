'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useCallback, useEffect, useRef } from 'react';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { downloadFile } from '@/lib/download';
import { Button } from '@/components/ui/button';
import { ResponsiveTable, Column } from '@/components/ui/responsive-table';
import { EntityRow, Badge } from '@/components/ui/entity-card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { StatTile } from '@/components/ui/stat-tile';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/cn';
import { ReportSchedulingSection } from './report-scheduling';
import { ReportChart, type ReportChartSpec } from './report-chart';
import {
  REPORT_ENTITY_FILTER,
  ReportEntityFilter,
  type EntitySelection,
} from './report-entity-filter';
import { formatMoney, formatNumber, formatDateTime, formatPercent, formatPeriod } from '@/lib/format';
import { today } from '@/lib/today';
import { useCan } from '@/lib/permissions';

/* ──────────── Types ──────────── */

const REPORT_TYPES = [
  'ownerStatement',
  'propertyProfitability',
  'cashFlow',
  'commissionSummary',
  'pipelineAnalytics',
  'morosidad',
] as const;

type ReportType = (typeof REPORT_TYPES)[number];

/** Clave sintética para identificar filas que no tienen id propio. */
const ROW_ID = '__rowId';

type ReportRow = Record<string, string>;

/** Column keys per report type — matches backend row fields */
const COLUMN_KEYS: Record<ReportType, string[]> = {
  ownerStatement: ['periodo', 'propiedad', 'moneda', 'cobrado', 'comision', 'honorarios', 'deducciones', 'depositoNeto'],
  propertyProfitability: ['propiedad', 'moneda', 'cobrado', 'facturado', 'comisiones', 'ingresoNeto'],
  cashFlow: ['mes', 'moneda', 'ingresos', 'egresos', 'facturado', 'saldoNeto'],
  commissionSummary: ['propiedad', 'propietario', 'periodo', 'tipoComision', 'moneda', 'comision', 'honorarios', 'total'],
  pipelineAnalytics: ['etapa', 'leadsActuales', 'convertidos', 'perdidos', 'tasaConversion', 'promedioConversionDias'],
  morosidad: ['propiedad', 'inquilino', 'periodo', 'vencimiento', 'diasVencidos', 'monto', 'moneda'],
};

/** Money columns — right-aligned and rendered with the currency prefix. */
const CURRENCY_COLUMNS = new Set([
  'cobrado', 'comision', 'honorarios', 'deducciones', 'depositoNeto',
  'facturado', 'comisiones', 'ingresoNeto',
  'ingresos', 'egresos', 'saldoNeto',
  'total', 'monto', 'totalVencido',
]);

/** Plain counts — right-aligned, no currency prefix. */
const COUNT_COLUMNS = new Set([
  'leadsActuales', 'convertidos', 'perdidos', 'promedioConversionDias',
  'diasVencidos', 'cantidadVencidas', 'totalLeads', 'totalConvertidos',
]);

/** Summary keys that are not columns of the report and need their own label. */
const SUMMARY_ONLY_KEYS = new Set([
  'totalVencido', 'cantidadVencidas',
  'totalLeads', 'totalConvertidos', 'tasaConversionGeneral',
]);

/** Report types whose leading column is the identity of the row. */
const ROW_ACCENT: Record<ReportType, 'brand' | 'info' | 'warning' | 'danger'> = {
  ownerStatement: 'brand',
  propertyProfitability: 'brand',
  cashFlow: 'info',
  commissionSummary: 'brand',
  pipelineAnalytics: 'info',
  morosidad: 'danger',
};

const SERIES_COLORS = {
  primary: 'var(--color-brand-500)',
  secondary: 'color-mix(in oklab, var(--color-warning) 75%, var(--color-surface))',
  muted: 'color-mix(in oklab, var(--color-muted) 42%, var(--color-surface))',
} as const;

/** Reportes que además de la tabla se dibujan. */
const CHARTS: Partial<Record<ReportType, ReportChartSpec>> = {
  cashFlow: {
    category: 'mes',
    series: [
      { key: 'ingresos', color: SERIES_COLORS.primary },
      { key: 'egresos', color: SERIES_COLORS.secondary },
    ],
    unit: 'money',
  },
  propertyProfitability: {
    category: 'propiedad',
    series: [
      { key: 'cobrado', color: SERIES_COLORS.primary },
      { key: 'comisiones', color: SERIES_COLORS.secondary },
    ],
    unit: 'money',
    horizontal: true,
  },
  pipelineAnalytics: {
    category: 'etapa',
    series: [{ key: 'leadsActuales', color: SERIES_COLORS.primary }],
    unit: 'count',
    horizontal: true,
  },
};

/** Valores que la API manda como clave interna y necesitan nombre. */
const COMMISSION_TYPES = new Set(['FixedPercent', 'FixedAmount', 'Mixed']);

interface ReportResult {
  type: string;
  title: string;
  columns: string[];
  rows: ReportRow[];
  summary?: Record<string, string>;
  /** Totales de los importes, uno por moneda: las monedas distintas nunca se suman. */
  totals?: Array<{ moneda: string; values: Record<string, string> }>;
  generatedAt: string;
  filters: Record<string, unknown>;
}

/* ──────────── Helpers ──────────── */

const PERCENT_VALUE = /^-?\d+(\.\d+)?%$/;

/** Muestra el valor tal cual si no es numérico (columnas de texto en un reporte). */
function formatReportNumber(value: string, decimals: number): string {
  return Number.isNaN(Number(value)) ? value : formatNumber(value, { decimals });
}

function formatCell(key: string, value: string | undefined, currency?: string): string {
  // Los importes llevan la moneda de su fila: nunca un "$" fijo.
  if (CURRENCY_COLUMNS.has(key)) return formatMoney(value ?? '0', currency || 'ARS', { decimals: 2 });
  if (COUNT_COLUMNS.has(key)) return formatReportNumber(value ?? '0', 0);
  // "Embudo — Etapa" llega con raya larga: se muestra con un separador liviano.
  if (key === 'etapa') return (value ?? '—').replace(' — ', ' · ');
  // Las tasas llegan como "8.3%": se escriben con la coma y el espacio del resto de la app.
  if (value && PERCENT_VALUE.test(value)) return formatPercent(value.slice(0, -1));
  return value ?? '—';
}

/**
 * Del 1 de enero al último día del mes en curso: los meses que todavía no
 * llegaron no aportan filas vacías, y lo cobrado hoy entra en el reporte (la
 * API toma "hasta" a las 0 h, así que cortar en hoy lo dejaría afuera).
 * El año y el mes son los de Buenos Aires.
 */
function yearToDateRange(now: Date = new Date()): { from: string; to: string } {
  const [year, month] = today(now).split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-01-01`, to: `${year}-${pad(month)}-${pad(lastDay)}` };
}

const SELECT_CLASS =
  'h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text)] focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)]';

/* ──────────── Component ──────────── */

export function ReportsPage() {
  const t = useTranslations('reports');
  const locale = useLocale();
  const tColumns = useTranslations('reports.columns');
  const tSummary = useTranslations('reports.summaryLabels');
  const tEmpty = useTranslations('emptyStates.reports');

  const [reportType, setReportType] = useState<ReportType | ''>('');
  const [range, setRange] = useState(() => yearToDateRange());
  const [entity, setEntity] = useState<EntitySelection | null>(null);

  const [data, setData] = useState<ReportResult | null>(null);
  // Los filtros con que se generó lo que se ve: las descargas usan estos y no los del formulario.
  const [shownParams, setShownParams] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [excelDownloading, setExcelDownloading] = useState(false);
  const [pdfDownloading, setPdfDownloading] = useState(false);

  const canAccess = useCan('reports.view');
  const canSchedule = useCan('reports.schedule');

  // Sólo se muestra el resultado del último pedido: cambiar de reporte o de
  // filtro mientras otro está en viaje no debe pisar lo que se ve.
  const requestSeq = useRef(0);

  const entityFilter = reportType ? REPORT_ENTITY_FILTER[reportType] : undefined;

  /** Query string compartido por el pedido JSON y las dos descargas. */
  const buildParams = useCallback(
    (type: ReportType, current: { from: string; to: string }, selected: EntitySelection | null) => {
      const params = new URLSearchParams();
      if (current.from) params.set('from', current.from);
      if (current.to) params.set('to', current.to);
      const filter = REPORT_ENTITY_FILTER[type];
      if (filter && selected) params.set(filter.key, selected.id);
      return params.toString();
    },
    [],
  );

  const runReport = useCallback(
    async (type: ReportType, current: { from: string; to: string }, selected: EntitySelection | null) => {
      // El estado de cuenta se emite contra un locador concreto.
      if (REPORT_ENTITY_FILTER[type]?.required && !selected) {
        toast.error(t('errors.ownerIdRequired'));
        return;
      }

      const seq = ++requestSeq.current;
      const params = buildParams(type, current, selected);
      setLoading(true);
      setLoadError(null);
      try {
        const res = await apiClient<ReportResult>(`/reports/${type}?${params}`);
        if (seq !== requestSeq.current) return;
        // Las filas del reporte son agregaciones sin id propio: la posición es la
        // única clave estable que tienen para la lista.
        setData({
          ...res,
          rows: (res.rows ?? []).map((row, index) => ({ ...row, [ROW_ID]: String(index) })),
        });
        setShownParams(params);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setData(null);
        setLoadError(err);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [buildParams, t],
  );

  async function handleDownload(format: 'excel' | 'pdf') {
    if (!reportType || !data) return;

    const setDownloading = format === 'excel' ? setExcelDownloading : setPdfDownloading;
    setDownloading(true);

    try {
      const ext = format === 'excel' ? 'xlsx' : 'pdf';
      await downloadFile(
        `/reports/${reportType}/${format}?${shownParams}&lang=${locale === 'en' ? 'en' : 'es'}`,
        `reporte-${reportType}-${today()}.${ext}`,
        { preferServerName: true },
      );
    } catch {
      toast.error(t('errors.downloadFailed'));
    } finally {
      setDownloading(false);
    }
  }

  function selectType(rt: ReportType) {
    setReportType(rt);
    setData(null);
    setEntity(null);
    setLoadError(null);
    requestSeq.current += 1;
    setLoading(false);
    // Todo reporte que no necesita un dato obligatorio se genera al elegirlo.
    if (!REPORT_ENTITY_FILTER[rt]?.required) void runReport(rt, range, null);
  }

  /** Elegir (o quitar) el locador, la propiedad, el contrato o el embudo vuelve a generar el reporte. */
  function selectEntity(value: EntitySelection | null) {
    if (!reportType) return;
    setEntity(value);
    if (value || !REPORT_ENTITY_FILTER[reportType]?.required) {
      void runReport(reportType, range, value);
      return;
    }
    // Sin el dato obligatorio no hay reporte: se saca el anterior de la vista
    // para que no quede a nombre de nadie ni se pueda descargar.
    requestSeq.current += 1;
    setLoading(false);
    setData(null);
  }

  /** Restablecer vuelve a los filtros iniciales y deja de mostrar el reporte que ya no los refleja. */
  function clearFilters() {
    const initial = yearToDateRange();
    setRange(initial);
    setEntity(null);
    if (!reportType) return;
    if (REPORT_ENTITY_FILTER[reportType]?.required) {
      requestSeq.current += 1;
      setLoading(false);
      setData(null);
    } else {
      void runReport(reportType, initial, null);
    }
  }

  const filtersChanged = data !== null && reportType !== '' && shownParams !== buildParams(reportType, range, entity);

  if (!canAccess) {
    return <EmptyState iconName="reports" title={t('forbidden')} subtitle={t('forbiddenHint')} />;
  }

  const columnKeys = reportType ? COLUMN_KEYS[reportType] : [];
  const cellText = (key: string, row: ReportRow) =>
    key === 'tipoComision' && row[key] && COMMISSION_TYPES.has(row[key])
      ? t(`commissionTypes.${row[key]}`)
      : key === 'mes' && row.mesKey
        ? formatPeriod(`${row.mesKey}-01`, undefined, locale)
        : formatCell(key, row[key], row.moneda);
  const chart = reportType ? CHARTS[reportType] : undefined;
  const labelOf = (key: string) =>
    SUMMARY_ONLY_KEYS.has(key) && !columnKeys.includes(key)
      ? tSummary(key)
      : tColumns(`${reportType}.${key}`);

  const columns: Column<ReportRow>[] = columnKeys.map((key) => ({
    key,
    header: labelOf(key),
    alignRight: CURRENCY_COLUMNS.has(key) || COUNT_COLUMNS.has(key),
    render: (row) => (
      <span
        className={cn(
          CURRENCY_COLUMNS.has(key) || COUNT_COLUMNS.has(key)
            ? 'tabular-nums text-[var(--color-text)]'
            : 'text-[var(--color-text)]',
        )}
      >
        {cellText(key, row)}
      </span>
    ),
  }));

  const summaryEntries = data?.summary ? Object.entries(data.summary) : [];
  const totals = data?.totals ?? [];
  const rows = data?.rows ?? [];
  // Un gráfico por moneda: las barras de pesos y de dólares nunca comparten eje.
  const chartGroups = chart
    ? [...new Set(rows.map((row) => row.moneda ?? ''))].map((currency) => ({
        currency,
        rows: rows.filter((row) => (row.moneda ?? '') === currency),
      }))
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
        </div>
        {data && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDownload('excel')}
              disabled={excelDownloading}
            >
              <Icon name="download" className="h-4 w-4" strokeWidth={2} />
              {excelDownloading ? t('download.downloading') : t('download.excel')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDownload('pdf')}
              disabled={pdfDownloading}
            >
              <Icon name="download" className="h-4 w-4" strokeWidth={2} />
              {pdfDownloading ? t('download.downloading') : t('download.pdf')}
            </Button>
          </div>
        )}
      </div>

      {/* Report type picker */}
      <div className="space-y-4 rounded-[var(--radius-2xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6">
        <p className="eyebrow">{t('selectType')}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {REPORT_TYPES.map((rt) => {
            const selected = reportType === rt;
            return (
              <button
                key={rt}
                type="button"
                aria-pressed={selected}
                onClick={() => selectType(rt)}
                className={cn(
                  'rounded-[var(--radius-lg)] border p-4 text-left transition-colors duration-200',
                  selected
                    ? 'border-brand-500 bg-[color-mix(in_oklab,var(--color-brand-500)_8%,var(--color-surface))]'
                    : 'border-[var(--color-border)] hover:border-brand-500/40 hover:bg-[var(--color-bg)]',
                )}
              >
                <p
                  className={cn(
                    'text-sm font-medium',
                    selected ? 'text-[var(--color-brand-700)]' : 'text-[var(--color-text)]',
                  )}
                >
                  {t(`types.${rt}`)}
                </p>
                <p className="mt-1 text-xs text-[var(--color-muted)]">{t(`typeDescriptions.${rt}`)}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      {reportType && (
        <div className="space-y-4 rounded-[var(--radius-2xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="report-from" className="text-[0.8rem] font-medium text-[var(--color-text)]">
                {t('filters.from')}
              </label>
              <input
                id="report-from"
                type="date"
                value={range.from}
                onChange={(e) => setRange((prev) => ({ ...prev, from: e.target.value }))}
                className={SELECT_CLASS}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="report-to" className="text-[0.8rem] font-medium text-[var(--color-text)]">
                {t('filters.to')}
              </label>
              <input
                id="report-to"
                type="date"
                value={range.to}
                onChange={(e) => setRange((prev) => ({ ...prev, to: e.target.value }))}
                className={SELECT_CLASS}
              />
            </div>

            {entityFilter && (
              <div className="sm:col-span-2">
                <ReportEntityFilter
                  key={reportType}
                  filterKey={entityFilter.key}
                  value={entity}
                  onChange={selectEntity}
                />
                {entityFilter.required && !entity && (
                  <p className="mt-1 text-xs text-[var(--color-muted)]">{t('filters.ownerIdChoose')}</p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              onClick={() => reportType && void runReport(reportType, range, entity)}
              disabled={loading}
            >
              <Icon name="reports" className="h-4 w-4" strokeWidth={2} />
              {t('generate')}
            </Button>
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              {t('filters.clear')}
            </Button>
            {filtersChanged && (
              <p role="status" className="text-xs text-[var(--color-muted)]">
                {t('filtersChanged')}
              </p>
            )}
          </div>
        </div>
      )}

      {loadError != null && (
        <ErrorNotice
          error={loadError}
          fallback={t('errors.loadFailed')}
          onRetry={() => reportType && void runReport(reportType, range, entity)}
        />
      )}

      {/* Summary of the generated report: un juego de totales por moneda */}
      {data && (summaryEntries.length > 0 || totals.length > 0) && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="eyebrow">{t('summary')}</p>
            <Badge variant="neutral">{t('rowCount', { count: rows.length })}</Badge>
            <span className="text-xs text-[var(--color-muted)]">
              {t('generatedAt')}: {formatDateTime(data.generatedAt, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {summaryEntries.map(([key, value]) => (
              <StatTile
                key={key}
                label={labelOf(key)}
                value={formatCell(key, value)}
                tone={reportType === 'morosidad' ? 'danger' : 'brand'}
                className="!min-h-0"
              />
            ))}
            {totals.flatMap((total) =>
              Object.entries(total.values).map(([key, value]) => (
                <StatTile
                  key={`${total.moneda}-${key}`}
                  label={`${reportType === 'morosidad' ? tSummary('totalVencido') : labelOf(key)} (${total.moneda})`}
                  value={formatCell(key, value, total.moneda)}
                  tone={reportType === 'morosidad' ? 'danger' : 'brand'}
                  className="!min-h-0"
                />
              )),
            )}
          </div>
        </div>
      )}

      {/* Chart of the generated report */}
      {data &&
        reportType &&
        chart &&
        rows.length > 0 &&
        chartGroups.map((group) => (
          <ReportChart
            key={group.currency}
            title={group.currency ? `${t(`types.${reportType}`)} (${group.currency})` : t(`types.${reportType}`)}
            unitHint={chart.unit === 'money' ? t('chart.money', { currency: group.currency || 'ARS' }) : t('chart.count')}
            rows={group.rows.map((row) => ({ ...row, [chart.category]: cellText(chart.category, row) }))}
            category={chart.category}
            series={chart.series.map((serie) => ({ ...serie, label: labelOf(serie.key) }))}
            unit={chart.unit}
            currency={group.currency || 'ARS'}
            horizontal={chart.horizontal}
          />
        ))}

      {/* Results */}
      {reportType ? (
        <ResponsiveTable<ReportRow>
          items={rows}
          columns={columns}
          keyExtractor={(row) => row[ROW_ID]}
          loading={loading}
          skeletonRows={5}
          empty={{
            iconName: 'reports',
            title: tEmpty('emptyResultTitle'),
            subtitle: tEmpty('emptyResultSubtitle'),
          }}
          cardRenderer={(row) => (
            <EntityRow
              accent={ROW_ACCENT[reportType]}
              title={cellText(columnKeys[0], row)}
              subtitle={
                columnKeys[1] ? `${labelOf(columnKeys[1])}: ${cellText(columnKeys[1], row)}` : undefined
              }
              meta={
                <EntityRow.Meta
                  items={columnKeys.slice(2).map((key) => ({
                    label: `${labelOf(key)}: ${cellText(key, row)}`,
                  }))}
                />
              }
            />
          )}
        />
      ) : (
        <p className="rounded-[var(--radius-xl)] border border-dashed border-[var(--color-border)] px-4 py-6 text-center text-sm text-[var(--color-muted)]">
          {tEmpty('noTypeSubtitle')}
        </p>
      )}

      {/* Scheduled deliveries */}
      {canSchedule && <ReportSchedulingSection reportTypes={REPORT_TYPES} />}
    </div>
  );
}
