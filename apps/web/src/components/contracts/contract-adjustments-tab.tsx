'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  adjustmentStatusOf,
  type ContractAdjustmentView,
  type UsedIndexValueView,
} from '@realfy/shared';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate, formatMoneyFixed, formatNumber, formatPercent } from '@/lib/format';
import { RentDifferences } from './rent-differences';

interface PreviewAdjustment {
  period: string;
  indexType: string;
  factor: string;
  currentRent: string;
  projectedRent: string;
  projectedDelta: string;
}

interface AdjustmentsTabProps {
  contractId: string;
  contractStatus: string;
  adjustments: ContractAdjustmentView[];
  currency?: string;
  /** Quien puede ver la vista previa y aplicar un ajuste (Admin y Gerente). */
  canAdminister: boolean;
  applying?: boolean;
  onApply: (adjustmentId: string) => void;
}

/** Variación de un ajuste: el signo marca si sube (rojo, el inquilino paga más) o baja. */
function Change({ value }: { value: string | null }) {
  if (value == null) return <>—</>;
  const pct = Number(value);
  return (
    <span className={`text-xs font-medium ${pct >= 0 ? 'text-red-600' : 'text-emerald-600'}`}>
      {pct >= 0 ? '+' : ''}
      {formatPercent(pct, { decimals: 2 })}
    </span>
  );
}

function CalculationDetail({ adjustment }: { adjustment: ContractAdjustmentView }) {
  const t = useTranslations('contracts.adjustments.detail');
  const tTypes = useTranslations('contracts.adjustmentTypes');
  const values = adjustment.indexValues;
  const observations: UsedIndexValueView[] = values?.observations ?? [];
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700" data-testid="adjustment-detail">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <div>
          <dt className="text-slate-500">{t('method')}</dt>
          <dd className="font-medium">{adjustment.indexType ? tTypes(adjustment.indexType) : '—'}</dd>
        </div>
        {values?.window && (
          <div>
            <dt className="text-slate-500">{t('window')}</dt>
            <dd className="font-medium">
              {formatDate(values.window.from, 'monthYear')} – {formatDate(values.window.until, 'monthYear')}
            </dd>
          </div>
        )}
        {values?.lagMonths != null && (
          <div>
            <dt className="text-slate-500">{t('lag')}</dt>
            <dd className="font-medium">{t('months', { count: values.lagMonths })}</dd>
          </div>
        )}
        <div>
          <dt className="text-slate-500">{t('calculatedAt')}</dt>
          <dd className="font-medium">{formatDate(adjustment.calculatedAt, 'medium')}</dd>
        </div>
      </dl>
      {adjustment.isProvisional && <p className="font-medium text-amber-700">{t('provisional')}</p>}
      {observations.length > 0 ? (
        <table className="w-full">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="pb-1 pr-3 font-medium">{t('observationIndex')}</th>
              <th className="pb-1 pr-3 font-medium">{t('observationPeriod')}</th>
              <th className="pb-1 text-right font-medium">{t('observationValue')}</th>
            </tr>
          </thead>
          <tbody>
            {observations.map((o) => (
              <tr key={`${o.indexType}-${o.period}`}>
                <td className="pr-3">{o.indexType}</td>
                <td className="pr-3">{o.period}</td>
                <td className="text-right tabular-nums">
                  {formatNumber(o.value, { decimals: 4 })}
                  {o.isEstimate && ` (${t('estimate')})`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-slate-500">{t('noObservations')}</p>
      )}
    </div>
  );
}

export function ContractAdjustmentsTab({
  contractId,
  contractStatus,
  adjustments,
  currency,
  canAdminister,
  applying,
  onApply,
}: AdjustmentsTabProps) {
  const t = useTranslations('contracts.adjustments');
  const tTypes = useTranslations('contracts.adjustmentTypes');
  const tCommon = useTranslations('common');

  const wantsPreview = canAdminister && contractStatus === 'Activo';
  const [preview, setPreview] = useState<PreviewAdjustment | null>(null);
  const [previewLoading, setPreviewLoading] = useState(wantsPreview);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [noAdjustmentConfig, setNoAdjustmentConfig] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  const retryPreview = useCallback(() => setReloadKey((k) => k + 1), []);

  // La vista previa depende de los ajustes: se vuelve a pedir al calcular o aplicar uno.
  const adjustmentsKey = adjustments.map((a) => `${a.id}:${a.appliedAt ?? ''}`).join('|');

  useEffect(() => {
    if (!wantsPreview) {
      setPreviewLoading(false);
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    setNoAdjustmentConfig(false);
    setPreview(null);
    apiClient<PreviewAdjustment>(`/contracts/${contractId}/preview-adjustment`, { method: 'POST' })
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && (err.statusCode === 404 || err.statusCode === 422)) {
          setNoAdjustmentConfig(true);
        } else {
          setPreviewError(err);
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contractId, wantsPreview, reloadKey, adjustmentsKey]);

  const rows = [...adjustments].sort((a, b) => b.periodNumber - a.periodNumber);

  return (
    <div className="space-y-6">
      {canAdminister && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">{t('nextProjected')}</h2>

          {contractStatus !== 'Activo' && <EmptyState title={t('notActive')} subtitle={t('notActiveHint')} />}

          {wantsPreview && previewLoading && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="space-y-1">
                  <Skeleton width="80px" height="12px" />
                  <Skeleton width="100px" height="18px" />
                </div>
              ))}
            </div>
          )}

          {wantsPreview && !previewLoading && noAdjustmentConfig && (
            <EmptyState title={t('noConfig')} subtitle={t('noConfigHint')} />
          )}

          {wantsPreview && !previewLoading && previewError != null && (
            <ErrorNotice error={previewError} fallback={tCommon('error')} onRetry={retryPreview} />
          )}

          {wantsPreview && !previewLoading && preview && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('period')}</p>
                <p className="text-sm font-semibold text-slate-900">{preview.period}</p>
              </div>
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('indexType')}</p>
                <p className="text-sm font-semibold text-slate-900">{preview.indexType}</p>
              </div>
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('factor')}</p>
                <p className="text-sm font-semibold tabular-nums text-slate-900">
                  {formatNumber(preview.factor, { decimals: 4 })}
                </p>
              </div>
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('currentRent')}</p>
                <p className="text-sm font-semibold tabular-nums text-slate-900">
                  {formatMoneyFixed(preview.currentRent, currency)}
                </p>
              </div>
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('projectedRent')}</p>
                <p className="text-sm font-bold tabular-nums text-slate-900">
                  {formatMoneyFixed(preview.projectedRent, currency)}
                </p>
              </div>
              <div>
                <p className="mb-0.5 text-xs text-slate-500">{t('projectedDelta')}</p>
                <p
                  className={`text-sm font-semibold tabular-nums ${
                    Number(preview.projectedDelta) >= 0 ? 'text-red-600' : 'text-emerald-600'
                  }`}
                >
                  {Number(preview.projectedDelta) >= 0 ? '+' : ''}
                  {formatMoneyFixed(preview.projectedDelta, currency)}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="mb-4 text-sm font-semibold text-slate-900">{t('history')}</h2>

        {rows.length === 0 ? (
          <EmptyState title={t('historyEmpty')} subtitle={t('historyEmptyHint')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="pb-2 pr-4 text-left text-xs font-medium text-slate-500">{t('col.period')}</th>
                  <th className="pb-2 pr-4 text-left text-xs font-medium text-slate-500">{t('col.date')}</th>
                  <th className="pb-2 pr-4 text-left text-xs font-medium text-slate-500">{t('col.type')}</th>
                  <th className="pb-2 pr-4 text-left text-xs font-medium text-slate-500">{t('col.status')}</th>
                  <th className="pb-2 pr-4 text-right text-xs font-medium text-slate-500">{t('col.prevRent')}</th>
                  <th className="pb-2 pr-4 text-right text-xs font-medium text-slate-500">{t('col.newRent')}</th>
                  <th className="pb-2 pr-4 text-right text-xs font-medium text-slate-500">{t('col.change')}</th>
                  <th className="pb-2 text-right text-xs font-medium text-slate-500">
                    <span className="sr-only">{t('col.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((adj) => {
                  const status = adjustmentStatusOf(adj);
                  const open = expanded === adj.id;
                  return (
                    <Fragment key={adj.id}>
                      <tr className="transition-colors hover:bg-slate-50/50">
                        <td className="py-2.5 pr-4 tabular-nums text-slate-700">{adj.periodNumber}</td>
                        <td className="py-2.5 pr-4 text-slate-700">{formatDate(adj.adjustmentDate, 'medium')}</td>
                        <td className="py-2.5 pr-4">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                            {adj.indexType ? tTypes(adj.indexType) : '—'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge variant={status === 'Applied' ? 'success' : 'info'}>
                            {t(`status.${status}`)}
                          </Badge>
                          {adj.isProvisional && (
                            <Badge variant="warning" className="ml-1">
                              {t('provisionalBadge')}
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-right tabular-nums text-slate-600">
                          {formatMoneyFixed(adj.previousAmount, adj.currency || currency)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-slate-900">
                          {formatMoneyFixed(adj.newAmount, adj.currency || currency)}
                        </td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">
                          <Change value={adj.percentage} />
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-expanded={open}
                              onClick={() => setExpanded(open ? null : adj.id)}
                            >
                              {open ? t('hideDetail') : t('showDetail')}
                            </Button>
                            {status === 'Calculated' && canAdminister && contractStatus === 'Activo' && (
                              <Button
                                variant="accent"
                                size="sm"
                                disabled={applying}
                                onClick={() => onApply(adj.id)}
                              >
                                {t('apply')}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={8} className="pb-3">
                            <CalculationDetail adjustment={adj} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Correcciones de ajustes provisorios, mes por mes ── */}
      <RentDifferences contractId={contractId} currency={currency} />
    </div>
  );
}
