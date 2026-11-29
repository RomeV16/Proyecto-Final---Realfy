'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Spinner } from '@/components/ui/spinner';
import { formatMoneyFixed } from '@/lib/format';
import { isPositiveAmount } from '@/lib/money';
import { useCan } from '@/lib/permissions';

/** Un mes cubierto por la corrección de un ajuste provisorio que todavía no está saldado. */
export interface RentDifferenceMonth {
  /** `YYYY-MM`. */
  period: string;
  /** `pending`: se cobra (o acredita) en la próxima liquidación; `waiting`: el mes no tiene una liquidación emitida. */
  status: 'pending' | 'waiting';
  /** Lo que falta cobrar (positivo) o acreditar (negativo). */
  delta: string;
  /** Lo que corresponde por el definitivo, neto de bonificaciones. */
  expected: string;
  /** Lo emitido en la liquidación del mes, neto de bonificaciones; null si no hay. */
  emitted: string | null;
  charged: string;
}

/** La corrección de un ajuste provisorio (`GET /contracts/:id/adjustments?pendingTrueUp=true`). */
export interface RentDifferenceReport {
  adjustmentId: string;
  provisionalAdjustmentId: string | null;
  periodNumber: number;
  /** `YYYY-MM`. */
  effectiveFrom: string;
  provisionalRent: string | null;
  officialRent: string;
  monthlyDelta: string | null;
  months: RentDifferenceMonth[];
  total: string;
}

/** `YYYY-MM` como `MM/YYYY`, igual que en las descripciones de los renglones. */
const monthLabel = (period: string) => period.split('-').reverse().join('/');

/**
 * Las correcciones de ajustes provisorios del contrato, mes por mes: lo que falta cobrar o acreditar
 * y los meses que esperan una liquidación emitida. Admin o Gerente puede dar por saldada la
 * diferencia de un mes, con un motivo: desde entonces ese mes no genera ni consume diferencia.
 */
export function RentDifferences({ contractId, currency }: { contractId: string; currency?: string }) {
  const t = useTranslations('contracts.rentDifferences');
  const canSettle = useCan('liquidaciones.settleRentDifference');
  const [reports, setReports] = useState<RentDifferenceReport[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [settling, setSettling] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await apiClient<RentDifferenceReport[]>(`/contracts/${contractId}/adjustments?pendingTrueUp=true`);
      setReports(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err);
    }
  }, [contractId]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (value: string) => formatMoneyFixed(value, currency);

  function open(period: string) {
    setSettling(period);
    setReason('');
    setDialogError(null);
    setFeedback(null);
  }

  async function settle() {
    if (!settling) return;
    setBusy(true);
    setDialogError(null);
    try {
      const next = await apiClient<RentDifferenceReport[]>('/liquidaciones/rent-differences/settle', {
        method: 'POST',
        body: JSON.stringify({ contractId, period: settling, reason: reason.trim() }),
      });
      setReports(Array.isArray(next) ? next : []);
      setFeedback(t('settled', { month: monthLabel(settling) }));
      setSettling(null);
    } catch (err) {
      setDialogError(err instanceof ApiRequestError ? err.message : t('settleError'));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ErrorNotice error={error} onRetry={() => void load()} />;
  if (!reports || (reports.length === 0 && !feedback)) return null;

  return (
    <section
      aria-labelledby="rent-differences-title"
      className="space-y-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6"
    >
      <div>
        <h2 id="rent-differences-title" className="text-sm font-semibold text-[var(--color-text)]">
          {t('title')}
        </h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">{t('intro')}</p>
      </div>
      {feedback && (
        <p role="status" className="text-sm text-[var(--color-success)]">
          {feedback}
        </p>
      )}
      {reports.length === 0 && <p className="text-sm text-[var(--color-muted)]">{t('none')}</p>}

      {reports.map((report) => (
        <div key={report.adjustmentId} className="space-y-2">
          <p className="text-sm text-[var(--color-text)]">
            {report.provisionalRent
              ? t('adjustment', {
                  from: monthLabel(report.effectiveFrom),
                  provisional: money(report.provisionalRent),
                  official: money(report.officialRent),
                })
              : t('adjustmentWithoutProvisional', { from: monthLabel(report.effectiveFrom), official: money(report.officialRent) })}
          </p>
          <ul className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {report.months.map((m) => (
              <li key={m.period} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div>
                  <span className="font-medium text-[var(--color-text)]">{monthLabel(m.period)}</span>
                  <span className="ml-2 text-[var(--color-muted)]">
                    {m.status === 'waiting'
                      ? t('waiting')
                      : isPositiveAmount(m.delta)
                        ? t('pendingCharge', { amount: money(m.delta) })
                        : t('pendingCredit', { amount: money(m.delta.replace(/^-/, '')) })}
                  </span>
                </div>
                {canSettle && (
                  <Button size="sm" variant="secondary" onClick={() => open(m.period)}>
                    {t('settle')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!canSettle && reports.length > 0 && <p className="text-xs text-[var(--color-muted)]">{t('settleOnlyManagers')}</p>}

      <Dialog open={settling !== null} onClose={() => setSettling(null)} size="sm" busy={busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void settle();
          }}
        >
          <DialogHeader>
            <h3 className="text-base font-semibold text-[var(--color-text)]">
              {t('settleTitle', { month: settling ? monthLabel(settling) : '' })}
            </h3>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <p className="text-sm text-[var(--color-text)]">{t('settleBody')}</p>
            <label className="block text-xs font-medium text-[var(--color-muted)]">
              {t('reason')}
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('reasonPlaceholder')}
                required
                minLength={3}
                maxLength={500}
                rows={3}
                className="mt-1 block w-full rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text)]"
              />
            </label>
            {dialogError && (
              <p role="alert" className="text-sm text-[var(--color-danger)]">
                {dialogError}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => setSettling(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy || reason.trim().length < 3}>
              {busy && <Spinner className="h-3 w-3 text-white" />}
              {t('settleSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </section>
  );
}
