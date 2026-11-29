'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  ResponsiveContainer,
} from 'recharts';
import { formatMoneyCompact, formatMoneyRounded, formatDate } from '@/lib/format';

/* ──────────────── Types ──────────────── */

interface OccupancyPoint {
  month: string;
  occupancyPct: number;
}

interface ProfitabilityRow {
  propertyId: string;
  label: string;
  revenue: number;
  expenses: number;
  net: number;
  /** Moneda de los importes de la fila: cada propiedad tiene una fila por moneda. */
  currency?: string;
}

/** Cuántas propiedades entran en el gráfico de rentabilidad. */
const TOP_PROPERTIES = 6;

/* ──────────────── Formatting ──────────────── */

/** Las etiquetas de propiedad son direcciones: se cortan para no comerse el eje. */
export const shortLabel = (label: string) => (label.length > 18 ? `${label.slice(0, 17)}…` : label);

const TOOLTIP_STYLE = {
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 'var(--radius-lg)',
  fontSize: '0.75rem',
  color: 'var(--color-text)',
} as const;

/* ──────────────── Small pieces ──────────────── */

function AnalyticsCard({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="card-lux p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="h3">{title}</h3>
        <span className="micro">{hint}</span>
      </div>
      <div>{children}</div>
    </div>
  );
}

function ChartSkeleton() {
  return (
    <div className="flex h-[240px] items-end gap-3" aria-hidden="true">
      {['60%', '80%', '45%', '92%', '70%', '55%'].map((height, i) => (
        <Skeleton key={i} className="flex-1 rounded-[var(--radius-lg)]" style={{ height }} />
      ))}
    </div>
  );
}

/* ──────────────── Component ──────────────── */

/**
 * Ocupación y rentabilidad de la cartera. Cuelga de los widgets de métricas
 * del panel (`/dashboard/occupancy-trend` y `/dashboard/profitability`), que
 * están restringidos a Admin y Gerencia.
 */
export function PortfolioAnalytics() {
  const t = useTranslations('dashboard.analytics');

  const [occupancy, setOccupancy] = useState<OccupancyPoint[]>([]);
  const [profitability, setProfitability] = useState<ProfitabilityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        setError(false);
        const [trend, rows] = await Promise.all([
          apiClient<OccupancyPoint[]>('/dashboard/occupancy-trend?months=12'),
          apiClient<ProfitabilityRow[]>('/dashboard/profitability'),
        ]);
        if (cancelled) return;
        setOccupancy(Array.isArray(trend) ? trend : []);
        setProfitability(Array.isArray(rows) ? rows : []);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const occupancyData = occupancy.map((point) => ({
    ...point,
    label: formatDate(`${point.month}-01`, { month: 'short', year: '2-digit' }).replace('.', ''),
  }));

  // Los importes de monedas distintas no se suman ni se grafican juntos: un gráfico por moneda.
  const profitabilityGroups = [...new Set(profitability.map((row) => row.currency ?? 'ARS'))]
    .sort((a, b) => (a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b)))
    .map((currency) => ({
      currency,
      rows: profitability
        .filter((row) => (row.currency ?? 'ARS') === currency)
        .slice(0, TOP_PROPERTIES)
        .map((row) => ({ ...row, label: shortLabel(row.label) })),
    }));

  if (error) {
    return (
      <div className="card-lux p-5 sm:p-6">
        <p className="text-sm text-[var(--color-muted)]">{t('loadError')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AnalyticsCard title={t('occupancyTitle')} hint={t('lastTwelveMonths')}>
        {loading ? (
          <ChartSkeleton />
        ) : occupancyData.length === 0 ? (
          <EmptyState
            variant="filtered"
            iconName="properties"
            title={t('occupancyEmpty')}
            subtitle={t('occupancyEmptyHint')}
          />
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={occupancyData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id="gOccupancy" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-brand-500)" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="var(--color-brand-500)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="2 4" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fill: 'var(--color-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(value: number) => `${value}%`}
                tick={{ fontSize: 12, fill: 'var(--color-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                formatter={(value) => [`${value}%`, t('occupancyLabel')]}
                contentStyle={TOOLTIP_STYLE}
                cursor={{ stroke: 'var(--color-border)' }}
              />
              <Area
                type="monotone"
                dataKey="occupancyPct"
                stroke="var(--color-brand-500)"
                strokeWidth={2.5}
                fill="url(#gOccupancy)"
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
        {!loading && occupancyData.length > 0 && (
          <p className="mt-2 text-xs text-[var(--color-muted)]">{t('occupancyNote')}</p>
        )}
      </AnalyticsCard>

      <AnalyticsCard title={t('profitabilityTitle')} hint={t('topProperties', { count: TOP_PROPERTIES })}>
        {loading ? (
          <ChartSkeleton />
        ) : profitabilityGroups.length === 0 ? (
          <EmptyState
            variant="filtered"
            iconName="liquidaciones"
            title={t('profitabilityEmpty')}
            subtitle={t('profitabilityEmptyHint')}
          />
        ) : (
          <div className="space-y-5">
            {profitabilityGroups.map((group) => (
              <div key={group.currency} data-testid={`profitability-${group.currency}`}>
                {profitabilityGroups.length > 1 && (
                  <p className="micro mb-1">{t('profitabilityCurrency', { currency: group.currency })}</p>
                )}
                <ProfitabilityChart rows={group.rows} currency={group.currency} />
              </div>
            ))}
          </div>
        )}
      </AnalyticsCard>
    </div>
  );
}

/** Rentabilidad por propiedad de una moneda. */
function ProfitabilityChart({ rows, currency }: { rows: Array<ProfitabilityRow & { label: string }>; currency: string }) {
  const t = useTranslations('dashboard.analytics');
  return (
      <ResponsiveContainer width="100%" height={240}>
        <BarChart
          data={rows}
          layout="vertical"
          margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
          barGap={2}
        >
          <CartesianGrid
            horizontal={false}
            stroke="var(--color-border)"
            strokeDasharray="2 4"
          />
          <XAxis
            type="number"
            tickFormatter={(value: number) => formatMoneyCompact(value, undefined, currency)}
            tick={{ fontSize: 12, fill: 'var(--color-muted)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={138}
            tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
            interval={0}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            formatter={(value, name) => [
              formatMoneyRounded(Number(value), currency),
              name === 'revenue' ? t('revenue') : t('expenses'),
            ]}
            contentStyle={TOOLTIP_STYLE}
            cursor={{ fill: 'color-mix(in oklab, var(--color-brand-500) 8%, transparent)' }}
          />
          <Legend
            formatter={(value) => (
              <span className="text-xs text-[var(--color-muted)]">
                {value === 'revenue' ? t('revenue') : t('expenses')}
              </span>
            )}
          />
          <Bar
            dataKey="revenue"
            fill="var(--color-brand-500)"
            radius={[0, 4, 4, 0]}
            maxBarSize={12}
          />
          <Bar
            dataKey="expenses"
            fill="color-mix(in oklab, var(--color-warning) 70%, var(--color-surface))"
            radius={[0, 4, 4, 0]}
            maxBarSize={12}
          />
        </BarChart>
      </ResponsiveContainer>
  );
}
