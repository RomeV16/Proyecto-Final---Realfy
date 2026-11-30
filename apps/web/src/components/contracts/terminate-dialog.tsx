'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ApiRequestError, apiClient } from '@/lib/api-client';
import { formatDate, formatMoney, formatPeriod } from '@/lib/format';
import { today } from '@/lib/today';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PostTerminationCharge, type PostTermination } from './post-termination-charge';
import { RentDifferences } from './rent-differences';

type Outcome = 'prorated' | 'manual' | 'issued' | 'unchanged' | 'blocking' | 'beforeMinimum';

/** Lo que la API dice que pasaría con cada liquidación si se rescinde en esa fecha. */
export interface TerminationPreview {
  terminationDate: string;
  canTerminate: boolean;
  problem: { error: string; message?: string; minimum?: string } | null;
  settlements: { id: string; period: string; status: string; total: string; outcome: Outcome }[];
  deposit: { id: string; amount: string; currency: string; status: string } | null;
}

/** Lo que informa la rescisión además del contrato. */
interface TerminationReport {
  keptPeriods: string[];
  settledMonth: { liquidacionId: string; period: string; status: string } | null;
  deposit: { id: string; amount: string; currency: string; status: string } | null;
  postTermination: PostTermination | null;
  pendingHandover: boolean;
}

interface Props {
  contractId: string;
  /** Inicio del contrato: la rescisión no puede ser anterior. */
  startDate?: string;
  /** Moneda del alquiler, para lo pendiente de las diferencias de alquiler. */
  currency?: string;
  /** Fin real ya decidido (por ejemplo, al cargar el contrato siguiente): si ya pasó, la fecha propuesta es esa, no hoy. */
  actualEndDate?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

const REASON_MIN = 3;

/**
 * Rescindir: terminar el contrato antes de plazo por decisión de las partes. Pide la fecha efectiva (hoy por defecto,
 * nunca futura) y el motivo, y antes de confirmar muestra qué pasa con cada liquidación: el mes de la rescisión se
 * prorratea, uno ya emitido no se toca y los borradores de meses posteriores hay que anularlos primero.
 */
export function TerminateDialog({ contractId, startDate, currency, actualEndDate, onClose, onSaved }: Props) {
  const t = useTranslations('contracts.termination');
  const tStatus = useTranslations('liquidaciones.statuses');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const max = today();
  const realEnd = actualEndDate?.slice(0, 10);
  const [date, setDate] = useState(realEnd && realEnd < max ? realEnd : max);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [preview, setPreview] = useState<TerminationPreview | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Las llaves: si ya volvieron se guarda la entrega y la propiedad queda libre; si no, sigue ocupada.
  const [keysReturned, setKeysReturned] = useState<'' | 'yes' | 'no'>('');
  const [keysError, setKeysError] = useState('');
  const [deliveredAt, setDeliveredAt] = useState('');
  const [report, setReport] = useState<TerminationReport | null>(null);

  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= max;
  const deliveredValue = deliveredAt || date;
  const deliveredValid = keysReturned !== 'yes' || (/^\d{4}-\d{2}-\d{2}$/.test(deliveredValue) && deliveredValue <= max);

  useEffect(() => {
    if (!dateValid) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setPreviewError(null);
    void apiClient<TerminationPreview>(`/contracts/${contractId}/terminate/preview?terminationDate=${date}`)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contractId, date, dateValid]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const reasonOk = reason.trim().length >= REASON_MIN;
    setReasonError(reasonOk ? '' : t('reasonRequired'));
    setKeysError(keysReturned ? '' : t('keysRequired'));
    if (!reasonOk || !keysReturned || !deliveredValid) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient<{ termination?: TerminationReport }>(`/contracts/${contractId}/terminate`, {
        method: 'POST',
        body: JSON.stringify({
          terminationDate: date,
          reason: reason.trim(),
          ...(keysReturned === 'yes' ? { deliveredAt: deliveredValue } : {}),
        }),
      });
      toast.success(t('saved'));
      onSaved();
      const info = res?.termination;
      // Lo que el usuario tiene que saber se queda a la vista: la ocupación posterior, un mes que no se prorrateó,
      // el mes ya emitido, el depósito y la entrega pendiente.
      if (info && (info.postTermination || info.keptPeriods?.length || info.settledMonth || info.deposit || info.pendingHandover)) {
        setReport(info);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  if (report) {
    const months = (list: string[]) => list.map((p) => formatPeriod(`${p.slice(0, 7)}-01`, undefined, locale)).join(', ');
    return (
      <Dialog open onClose={onClose} size="md">
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('resultTitle')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-3 text-sm text-[var(--color-text)]">
          {report.pendingHandover && <p role="note">{t('pendingHandoverNote')}</p>}
          {report.keptPeriods.length > 0 && <p role="note">{t('keptPeriods', { periods: months(report.keptPeriods) })}</p>}
          {report.settledMonth && <p role="note">{t('settledMonth', { period: formatPeriod(report.settledMonth.period, undefined, locale) })}</p>}
          {report.deposit && <p role="note">{t('deposit', { amount: formatMoney(report.deposit.amount, report.deposit.currency, { locale }) })}</p>}
          {report.postTermination && <PostTerminationCharge contractId={contractId} occupancy={report.postTermination} />}
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t('close')}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }

  const minimum = error instanceof ApiRequestError ? (error.details.minimum as string | undefined) : preview?.problem?.minimum;
  const blocked = preview ? !preview.canTerminate : false;

  return (
    <Dialog open onClose={onClose} busy={submitting} size="md">
      <form onSubmit={(e) => void save(e)} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{t('intro')}</p>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={t('saveError')} />}
          <FormField label={t('date')} hint={t('dateHint')} error={dateValid ? '' : t('dateInvalid')} required>
            {(c) => (
              <Input {...c} type="date" min={startDate?.slice(0, 10)} max={max} value={date} onChange={(e) => setDate(e.target.value)} />
            )}
          </FormField>
          <FormField label={t('reason')} hint={t('reasonHint')} error={reasonError} required>
            {(c) => <Textarea {...c} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <fieldset>
            <legend className="text-sm font-medium text-[var(--color-text)]">{t('keysQuestion')}</legend>
            <div className="mt-2 flex flex-wrap gap-4 text-sm">
              <label className="inline-flex items-center gap-2">
                <input type="radio" name="keys" value="yes" checked={keysReturned === 'yes'} onChange={() => setKeysReturned('yes')} />
                {t('keysYes')}
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="radio" name="keys" value="no" checked={keysReturned === 'no'} onChange={() => setKeysReturned('no')} />
                {t('keysNo')}
              </label>
            </div>
            {keysError && <p className="mt-1 text-sm text-[var(--color-danger)]">{keysError}</p>}
            {keysReturned === 'no' && <p className="mt-1 text-xs text-[var(--color-muted)]">{t('keysNoHint')}</p>}
          </fieldset>
          {keysReturned === 'yes' && (
            <FormField label={t('deliveredAt')} hint={t('deliveredAtHint')} error={deliveredValid ? '' : t('dateInvalid')} required>
              {(c) => (
                <Input
                  {...c}
                  type="date"
                  min={startDate?.slice(0, 10)}
                  max={max}
                  value={deliveredValue}
                  onChange={(e) => setDeliveredAt(e.target.value)}
                />
              )}
            </FormField>
          )}

          <section aria-labelledby="termination-preview-title" className="rounded-lg border border-[var(--color-border)] p-3">
            <h3 id="termination-preview-title" className="text-sm font-semibold text-[var(--color-text)]">
              {t('previewTitle')}
            </h3>
            {loading && <p className="mt-2 text-sm text-[var(--color-muted)]">{t('previewLoading')}</p>}
            {previewError != null && !loading && <ErrorNotice error={previewError} fallback={t('previewError')} className="mt-2" />}
            {preview && !loading && (
              <>
                {preview.problem && (
                  <p role="alert" className="mt-2 text-sm font-medium text-[var(--color-danger)]">
                    {preview.problem.error === 'TERMINATION_TOO_EARLY'
                      ? t('problemTooEarly', { minimum: formatDate(minimum, 'numeric', locale) })
                      : t('problemLaterDrafts')}
                  </p>
                )}
                {preview.settlements.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--color-muted)]">{t('previewNone')}</p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-sm text-[var(--color-text)]">
                    {preview.settlements.map((s) => (
                      <li key={s.id} data-outcome={s.outcome}>
                        {t(`outcome.${s.outcome}`, {
                          period: formatPeriod(s.period, undefined, locale),
                          status: tStatus(s.status),
                        })}{' '}
                        {(s.outcome === 'blocking' || s.outcome === 'beforeMinimum' || s.outcome === 'issued') && (
                          <Link href={`/liquidaciones/${s.id}`} className="font-medium underline">
                            {t('viewSettlement')}
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {preview.deposit && (
                  <p role="note" className="mt-2 text-sm text-[var(--color-text)]">
                    {t('deposit', { amount: formatMoney(preview.deposit.amount, preview.deposit.currency, { locale }) })}
                  </p>
                )}
              </>
            )}
          </section>
          {/* Una diferencia de alquiler pendiente no queda en silencio al rescindir. */}
          <RentDifferences contractId={contractId} currency={currency} pendingOnly readOnly />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={submitting || !dateValid || blocked || loading}>
            {submitting ? t('saving') : t('confirm')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
