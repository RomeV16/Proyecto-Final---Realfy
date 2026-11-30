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

type Outcome = 'prorated' | 'manual' | 'issued' | 'unchanged' | 'blocking' | 'beforeMinimum';

/** Lo que la API dice que pasaría con cada liquidación si se rescinde en esa fecha. */
export interface TerminationPreview {
  terminationDate: string;
  canTerminate: boolean;
  problem: { error: string; message?: string; minimum?: string } | null;
  settlements: { id: string; period: string; status: string; total: string; outcome: Outcome }[];
  deposit: { id: string; amount: string; currency: string; status: string } | null;
}

interface Props {
  contractId: string;
  /** Inicio del contrato: la rescisión no puede ser anterior. */
  startDate?: string;
  onClose: () => void;
  onSaved: () => void;
}

const REASON_MIN = 3;

/**
 * Rescindir: terminar el contrato antes de plazo por decisión de las partes. Pide la fecha efectiva (hoy por defecto,
 * nunca futura) y el motivo, y antes de confirmar muestra qué pasa con cada liquidación: el mes de la rescisión se
 * prorratea, uno ya emitido no se toca y los borradores de meses posteriores hay que anularlos primero.
 */
export function TerminateDialog({ contractId, startDate, onClose, onSaved }: Props) {
  const t = useTranslations('contracts.termination');
  const tStatus = useTranslations('liquidaciones.statuses');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const max = today();
  const [date, setDate] = useState(max);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [preview, setPreview] = useState<TerminationPreview | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= max;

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
    if (reason.trim().length < REASON_MIN) return setReasonError(t('reasonRequired'));
    setReasonError('');
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/contracts/${contractId}/terminate`, {
        method: 'POST',
        body: JSON.stringify({ terminationDate: date, reason: reason.trim() }),
      });
      toast.success(t('saved'));
      onSaved();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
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
