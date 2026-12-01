'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { editableAmount, type NumberLocale } from '@/lib/amount-input';
import { CHARGE_AMOUNT, readChargeAmount } from '@/lib/charges';
import { AmountInput } from '@/components/ui/amount-input';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Spinner } from '@/components/ui/spinner';
import { formatLocalDate, formatMoneyFixed } from '@/lib/format';
import { isPositiveAmount } from '@/lib/money';
import { useCan } from '@/lib/permissions';
import { useErrorText } from '@/lib/use-error-text';

/** Un mes cubierto por la corrección de un ajuste provisorio que no está al día. */
export interface RentDifferenceMonth {
  /** `YYYY-MM`. */
  period: string;
  /**
   * `pending`: se cobra (o acredita) en la próxima liquidación; `waiting`: el mes no tiene una
   * liquidación emitida; `annulled`: su liquidación se anuló después de cobrarse algo por él;
   * `settled`: alguien lo dio por saldado.
   */
  status: 'pending' | 'waiting' | 'annulled' | 'settled';
  /** Lo que falta cobrar (positivo) o acreditar (negativo). */
  delta: string;
  /** Lo que corresponde hoy por el definitivo, neto de bonificaciones (nulo en un saldo fuera de la cuenta). */
  expected: string | null;
  /** Lo que correspondía al aprobar la liquidación del mes; null si no hay. */
  base: string | null;
  charged: string;
  settlement?: {
    reason: string | null;
    settledAt: string | null;
    settledBy: { id: string; name: string | null } | null;
    cancelledChargeId?: string;
  } | null;
  /** Saldos deshechos del mes: quién lo saldó y quién lo deshizo, cuándo y por qué. */
  history?: {
    reason: string;
    settledBy: { id: string; name: string | null } | null;
    revokedAt: string;
    revokedBy: { id: string; name: string | null } | null;
    revokeReason: string | null;
  }[];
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
  /** El contrato todavía tiene una próxima liquidación donde cobrar lo pendiente. */
  nextBillable?: boolean;
  months: RentDifferenceMonth[];
  total: string;
}

/**
 * Un mes aprobado antes del cambio que un ajuste toca (`GET /liquidaciones/rent-differences/review`):
 * fuera de la cuenta automática, para resolverlo a mano.
 */
export interface RentDifferenceReview {
  period: string;
  liquidacionId: string;
  /** Lo emitido: alquiler neto de la liquidación del mes. */
  emitted: string;
  provisionalRent: string | null;
  officialRent: string | null;
  /** Lo que el sistema generaba para el mes cuando se emitió y lo que correspondería hoy. */
  generatedThen: string;
  expectedNow: string;
  lateAdjustments: { id: string; adjustmentDate: string; newAmount: string }[];
  /** Lo del mecanismo anterior atribuido a este mes («probablemente ya cobrado»): se descuenta. */
  alreadyCollected: OldItem[];
  /** Lo del mecanismo anterior que podría ser de este mes sin poder saberlo: se muestra, no se descuenta. */
  possible: OldItem[];
  collectedBefore: string;
  /** Diferencia SUGERIDA: lo de hoy menos lo generado entonces, lo cobrado con su mes y lo atribuido. */
  suggested: string;
  /** Sugiere 0 porque lo cobró el mecanismo anterior: se salda en 0 con otros. */
  coveredByOld: boolean;
}

/** Un renglón (en una liquidación) o un cargo del mecanismo anterior. */
export interface OldItem {
  kind: 'line' | 'charge';
  id: string;
  liquidacionId: string | null;
  /** `YYYY-MM` de la liquidación del renglón. */
  documentPeriod: string | null;
  description: string;
  amount: string;
  status?: string;
}

type Action = 'settle' | 'unsettle' | 'charge' | 'settleCovered';

/** `YYYY-MM` como `MM/YYYY`, igual que en las descripciones de los renglones. */
const monthLabel = (period: string) => period.split('-').reverse().join('/');

/**
 * Las correcciones de ajustes provisorios del contrato, mes por mes: lo que falta cobrar o acreditar,
 * los meses que esperan una liquidación emitida, los anulados después de cobrarse algo por ellos y
 * los saldados. Admin o Gerente puede dar por saldada la diferencia de un mes, con motivo, o, sin
 * una próxima liquidación, convertirla en un cargo al inquilino; Admin puede deshacer un saldo.
 * Los meses aprobados antes del cambio que un ajuste toca quedan aparte, «a revisar a mano», con una
 * diferencia sugerida: Admin o Gerente los convierte en un cargo (con el importe que decida) o los da
 * por saldados, con motivo.
 * `pendingOnly` (cierre, rescisión y egreso) muestra solo lo pendiente, con sus acciones, y no
 * muestra nada si no hay. Dentro de otro diálogo (rescisión, egreso) va con `readOnly`: lo muestra y
 * dice dónde se resuelve, sin abrir un diálogo encima.
 */
export function RentDifferences({
  contractId,
  currency,
  pendingOnly = false,
  readOnly = false,
}: Readonly<{
  contractId: string;
  currency?: string;
  pendingOnly?: boolean;
  readOnly?: boolean;
}>) {
  const t = useTranslations('contracts.rentDifferences');
  const errorText = useErrorText();
  const locale = useLocale() as NumberLocale;
  const canSettle = useCan('liquidaciones.settleRentDifference') && !readOnly;
  const canUnsettle = useCan('liquidaciones.unsettleRentDifference') && !readOnly;
  const canViewReview = useCan('liquidaciones.viewRentReview');
  const [reports, setReports] = useState<RentDifferenceReport[] | null>(null);
  const [review, setReview] = useState<RentDifferenceReview[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [action, setAction] = useState<{ kind: Action; period: string; manual?: boolean; row?: RentDifferenceReview } | null>(null);
  const [coveredChosen, setCoveredChosen] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [data, manual] = await Promise.all([
        apiClient<RentDifferenceReport[]>(`/contracts/${contractId}/adjustments?pendingTrueUp=true`),
        // La lista a revisar la ven los roles de liquidaciones; los demás no la piden.
        canViewReview ? apiClient<RentDifferenceReview[]>(`/liquidaciones/rent-differences/review?contractId=${contractId}`) : Promise.resolve([]),
      ]);
      setReports(Array.isArray(data) ? data : []);
      const rows = Array.isArray(manual) ? manual : [];
      setReview(rows);
      setCoveredChosen(new Set(rows.filter((r) => r.coveredByOld).map((r) => r.period)));
    } catch (err) {
      setError(err);
    }
  }, [contractId, canViewReview]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (value: string) => formatMoneyFixed(value, currency);

  function open(kind: Action, period: string, row?: RentDifferenceReview) {
    setAction({ kind, period, manual: row !== undefined, row });
    setReason('');
    // Con algo del mecanismo anterior atribuido o posible, el importe no viene cargado: se escribe.
    setAmount(row && row.alreadyCollected.length === 0 && row.possible.length === 0 ? editableAmount(row.suggested, locale) : '');
    setDialogError(null);
    setFeedback(null);
  }

  async function submit() {
    if (!action) return;
    setBusy(true);
    setDialogError(null);
    try {
      if (action.kind === 'settleCovered') {
        const periods = review.filter((r) => r.coveredByOld && coveredChosen.has(r.period)).map((r) => r.period);
        const next = await apiClient<RentDifferenceReview[]>('/liquidaciones/rent-differences/settle-covered', {
          method: 'POST',
          body: JSON.stringify({ contractId, periods, reason: reason.trim() }),
        });
        setReview(Array.isArray(next) ? next : []);
        setFeedback(t('settleCoveredDone', { count: periods.length }));
        setAction(null);
        return;
      }
      const body = { contractId, period: action.period, reason: reason.trim(), ...(action.manual && action.kind === 'charge' ? { amount: chargeAmount ?? '' } : {}) };
      const next = await apiClient<RentDifferenceReport[]>(`/liquidaciones/rent-differences/${action.kind}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setReports(Array.isArray(next) ? next : []);
      if (action.manual) setReview((rows) => rows.filter((r) => r.period !== action.period));
      setFeedback(t(`${action.kind}Done`, { month: monthLabel(action.period) }));
      setAction(null);
    } catch (err) {
      setDialogError(errorText(err, t(`${action.kind}Error`)));
    } finally {
      setBusy(false);
    }
  }

  // En el cierre o dentro de otro diálogo, un error de carga no tapa lo demás: la pestaña de ajustes lo muestra.
  if (error) return pendingOnly ? null : <ErrorNotice error={error} onRetry={() => void load()} />;
  if (!reports) return null;
  const shown = reports
    .map((r) => ({ ...r, months: pendingOnly ? r.months.filter((m) => m.status === 'pending') : r.months }))
    .filter((r) => r.months.length > 0);
  if (shown.length === 0 && review.length === 0 && !feedback) return null;
  const covered = review.filter((r) => r.coveredByOld);
  const toDecide = review.filter((r) => !r.coveredByOld);
  const documentOf = (x: OldItem) =>
    x.kind === 'line' && x.documentPeriod ? t('documentLiquidacion', { month: monthLabel(x.documentPeriod) }) : t('documentCharge', { description: x.description });
  const chargeAmount = readChargeAmount(amount, locale, currency);
  const amountValid = chargeAmount !== null;
  const canSubmit = reason.trim().length >= 3 && (!action?.manual || action.kind !== 'charge' || amountValid);

  function describe(m: RentDifferenceMonth) {
    if (m.status === 'waiting') return t('waiting');
    if (m.status === 'annulled') return t('annulled', { amount: money(m.charged.replace(/^-/, '')) });
    if (m.status === 'settled') {
      if (!m.settlement?.reason) return t('settledByCancelledCharge');
      return t('settledBy', {
        name: m.settlement.settledBy?.name ?? t('someone'),
        date: m.settlement.settledAt ? formatLocalDate(m.settlement.settledAt, 'long') : '',
        reason: m.settlement.reason,
      });
    }
    return isPositiveAmount(m.delta)
      ? t('pendingCharge', { amount: money(m.delta) })
      : t('pendingCredit', { amount: money(m.delta.replace(/^-/, '')) });
  }

  return (
    <section
      aria-labelledby={`rent-differences-title-${pendingOnly ? 'pending' : 'all'}`}
      className="space-y-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6"
    >
      <div>
        <h2 id={`rent-differences-title-${pendingOnly ? 'pending' : 'all'}`} className="text-sm font-semibold text-[var(--color-text)]">
          {pendingOnly ? t('pendingTitle') : t('title')}
        </h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">{pendingOnly ? t('pendingIntro') : t('intro')}</p>
      </div>
      {feedback && <output className="block text-sm text-[var(--color-success)]">{feedback}</output>}
      {shown.length === 0 && review.length === 0 && <p className="text-sm text-[var(--color-muted)]">{t('none')}</p>}

      {shown.map((report) => (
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
          {report.nextBillable === false && report.months.some((m) => m.status === 'pending') && (
            <p role="alert" className="text-sm text-[var(--color-warning)]">
              {t('noNextLiquidacion')}
            </p>
          )}
          <ul className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {report.months.map((m) => (
              <li key={m.period} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div>
                  <span className="font-medium text-[var(--color-text)]">{monthLabel(m.period)}</span>
                  <span className="ml-2 text-[var(--color-muted)]">{describe(m)}</span>
                  {(m.history ?? []).map((h) => (
                    <p key={h.revokedAt} className="text-xs text-[var(--color-muted)]">
                      {t('historyItem', {
                        name: h.revokedBy?.name ?? t('someone'),
                        date: formatLocalDate(h.revokedAt, 'long'),
                        reason: h.revokeReason ?? '',
                        settledBy: h.settledBy?.name ?? t('someone'),
                        settledReason: h.reason,
                      })}
                    </p>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canSettle && m.status === 'pending' && report.nextBillable === false && (
                    <Button size="sm" onClick={() => open('charge', m.period)}>
                      {t('charge')}
                    </Button>
                  )}
                  {canSettle && (m.status === 'pending' || m.status === 'waiting') && (
                    <Button size="sm" variant="secondary" onClick={() => open('settle', m.period)}>
                      {t('settle')}
                    </Button>
                  )}
                  {canUnsettle && m.status === 'settled' && m.settlement?.reason && (
                    <Button size="sm" variant="secondary" onClick={() => open('unsettle', m.period)}>
                      {t('unsettle')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {toDecide.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('reviewTitle')}</h3>
          <p className="text-sm text-[var(--color-muted)]">{t('reviewIntro')}</p>
          <ul className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {toDecide.map((r) => (
              <li key={r.period} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
                <div className="space-y-1">
                  <span className="font-medium text-[var(--color-text)]">{monthLabel(r.period)}</span>
                  <p className="text-[var(--color-muted)]">
                    {t('reviewAmounts', { emitted: money(r.emitted), generated: money(r.generatedThen), expected: money(r.expectedNow) })}
                  </p>
                  {r.provisionalRent && r.officialRent && (
                    <p className="text-[var(--color-muted)]">{t('reviewAdjustment', { provisional: money(r.provisionalRent), official: money(r.officialRent) })}</p>
                  )}
                  {r.lateAdjustments.map((a) => (
                    <p key={a.id} className="text-xs text-[var(--color-muted)]">
                      {t('reviewLate', { date: formatLocalDate(a.adjustmentDate, 'long'), amount: money(a.newAmount) })}
                    </p>
                  ))}
                  {r.alreadyCollected.map((x) => (
                    <p key={x.id} className="text-xs text-[var(--color-muted)]">
                      {t('reviewAlreadyCollected', { amount: money(x.amount), document: documentOf(x) })}
                    </p>
                  ))}
                  {r.possible.map((x) => (
                    <p key={x.id} className="text-xs text-[var(--color-warning)]">
                      {t('reviewPossible', { amount: money(x.amount), document: documentOf(x) })}
                    </p>
                  ))}
                  <p className="font-medium text-[var(--color-text)]">{t('reviewSuggested', { amount: money(r.suggested) })}</p>
                </div>
                {canSettle && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => open('charge', r.period, r)}>
                      {t('charge')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => open('settle', r.period, r)}>
                      {t('settle')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {covered.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('coveredTitle')}</h3>
          <p className="text-sm text-[var(--color-muted)]">{t('coveredIntro')}</p>
          <ul className="divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {covered.map((r) => (
              <li key={r.period} className="flex flex-wrap items-start gap-2 px-3 py-2 text-sm">
                {canSettle && (
                  <input
                    type="checkbox"
                    aria-label={t('coveredChoose', { month: monthLabel(r.period) })}
                    checked={coveredChosen.has(r.period)}
                    onChange={(e) =>
                      setCoveredChosen((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(r.period);
                        else next.delete(r.period);
                        return next;
                      })
                    }
                    className="mt-1"
                  />
                )}
                <div className="space-y-1">
                  <span className="font-medium text-[var(--color-text)]">{monthLabel(r.period)}</span>
                  {r.alreadyCollected.map((x) => (
                    <p key={x.id} className="text-xs text-[var(--color-muted)]">
                      {t('reviewAlreadyCollected', { amount: money(x.amount), document: documentOf(x) })}
                    </p>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {canSettle && (
            <Button size="sm" variant="secondary" disabled={coveredChosen.size === 0} onClick={() => open('settleCovered', '')}>
              {t('settleCovered', { count: covered.filter((r) => coveredChosen.has(r.period)).length })}
            </Button>
          )}
        </div>
      )}
      {readOnly && (shown.length > 0 || review.length > 0) && <p className="text-xs text-[var(--color-muted)]">{t('resolveInContract')}</p>}
      {!readOnly && !canSettle && (review.length > 0 || shown.some((r) => r.months.some((m) => m.status === 'pending' || m.status === 'waiting'))) && (
        <p className="text-xs text-[var(--color-muted)]">{t('settleOnlyManagers')}</p>
      )}

      <Dialog open={action !== null} onClose={() => setAction(null)} size="sm" busy={busy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <h3 className="text-base font-semibold text-[var(--color-text)]">
              {action ? (action.kind === 'settleCovered' ? t('settleCoveredTitle') : t(`${action.kind}Title`, { month: monthLabel(action.period) })) : ''}
            </h3>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <p className="text-sm text-[var(--color-text)]">{action ? t(action.manual && action.kind === 'charge' ? 'reviewChargeBody' : `${action.kind}Body`) : ''}</p>
            {action?.manual && action.kind === 'charge' && action.row && (action.row.alreadyCollected.length > 0 || action.row.possible.length > 0) && (
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-[var(--radius-lg)] border border-[var(--color-border)] p-3 text-sm">
                <dt className="text-[var(--color-muted)]">{t('breakdownExpected')}</dt>
                <dd className="text-right">{money(action.row.expectedNow)}</dd>
                <dt className="text-[var(--color-muted)]">{t('breakdownGenerated')}</dt>
                <dd className="text-right">{money(action.row.generatedThen)}</dd>
                <dt className="text-[var(--color-muted)]">{t('breakdownEmitted')}</dt>
                <dd className="text-right">{money(action.row.emitted)}</dd>
                <dt className="text-[var(--color-muted)]">{t('breakdownCollected')}</dt>
                <dd className="text-right">{money(action.row.collectedBefore)}</dd>
                <dt className="font-medium">{t('breakdownSuggested')}</dt>
                <dd className="text-right font-medium">{money(action.row.suggested)}</dd>
                {action.row.possible.length > 0 && <dd className="col-span-2 text-xs text-[var(--color-warning)]">{t('breakdownPossible')}</dd>}
              </dl>
            )}
            {action?.manual && action.kind === 'charge' && (
              <label className="block text-xs font-medium text-[var(--color-muted)]">
                {t('amount')}
                <AmountInput
                  spec={{ ...CHARGE_AMOUNT, currency }}
                  value={amount}
                  onChange={setAmount}
                  required
                  className="mt-1 block w-full rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text)]"
                />
                <span className="mt-1 block font-normal">
                  {action.row && (action.row.alreadyCollected.length > 0 || action.row.possible.length > 0) ? t('amountHintWrite') : t('amountHint')}
                </span>
              </label>
            )}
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
            <Button type="button" variant="secondary" size="sm" onClick={() => setAction(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !canSubmit}>
              {busy && <Spinner className="h-3 w-3 text-white" />}
              {action ? t(`${action.kind}Submit`) : ''}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </section>
  );
}
