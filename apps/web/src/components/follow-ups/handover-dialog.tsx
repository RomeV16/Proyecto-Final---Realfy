'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { formatDate, formatMoney } from '@/lib/format';
import { ApiRequestError, apiClient } from '@/lib/api-client';
import { today } from '@/lib/today';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PostTerminationCharge, type PostTermination } from '@/components/contracts/post-termination-charge';

/** Lo que la API informa de la entrega además del contrato: lo que no se pudo ajustar solo y lo que queda por hacer. */
interface HandoverReport {
  recalculatedPeriods: string[];
  keptPeriods: string[];
  settledMonth: { liquidacionId: string; period: string; status: string } | null;
  deposit: { id: string; amount: string; currency: string; status: string } | null;
  /** Entrega de un rescindido posterior a la rescisión: días de ocupación e importe sugerido (no se cobran solos). */
  postTermination?: PostTermination | null;
  /** La fecha real informada cuando la entrega se registró en la última fecha posible. */
  reportedDeliveredAt?: string | null;
}

/** El 409 de una entrega que pisaría a otro alquiler: ese contrato y la última fecha de entrega posible. */
interface Overlap {
  contract: { id: string; startDate: string };
  latestHandover: string;
}

function overlapOf(error: unknown): Overlap | null {
  if (!(error instanceof ApiRequestError) || error.errorCode !== 'HANDOVER_OVERLAPS_CONTRACT') return null;
  const { contract, latestHandover } = error.details as Partial<Overlap>;
  return contract?.id && latestHandover ? { contract, latestHandover } : null;
}

interface Props {
  contractId: string;
  /** Inicio del contrato: la entrega no puede ser anterior. */
  startDate?: string;
  /** Fecha propuesta: el fin real ya decidido y pasado (el que se fijó al cargar el contrato siguiente), no hoy. */
  defaultDate?: string;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Entrega de la propiedad: el inquilino se fue y devolvió las llaves. La fecha queda como fin real (el último mes se
 * prorratea hasta ella), el contrato pasa a Vencido y deja de ocupar la propiedad. No es lo mismo que rescindir.
 */
export function HandoverDialog({ contractId, startDate, defaultDate, onClose, onSaved }: Props) {
  const t = useTranslations('followUps.handover');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const [deliveredAt, setDeliveredAt] = useState(defaultDate ?? '');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [dateError, setDateError] = useState('');
  const [report, setReport] = useState<HandoverReport | null>(null);
  // La entrega anterior al último período emitido nombra la liquidación que fija el mínimo: se ofrece abrirla.
  const settlement = error instanceof ApiRequestError ? (error.details.settlement as { id?: string } | undefined) : undefined;
  const tooEarlyLink = error instanceof ApiRequestError && error.errorCode === 'HANDOVER_TOO_EARLY' ? (settlement?.id ?? null) : null;
  const max = today();
  // Otro alquiler ya ocupa la propiedad antes de la fecha real (un dato viejo): se ofrece registrar la entrega en la
  // última fecha posible y guardar la real como informada, sin perderla.
  const overlap = overlapOf(error);

  async function submit(body: Record<string, string>) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient<{ handover?: HandoverReport }>(`/contracts/${contractId}/handover`, {
        method: 'POST',
        body: JSON.stringify({ ...body, ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      toast.success(t('saved'));
      onSaved();
      const info = res?.handover;
      // Si hay algo que el usuario tiene que saber (un mes ya emitido, un depósito por devolver), se queda a la vista.
      if (
        info &&
        (info.settledMonth || info.deposit || info.postTermination || info.reportedDeliveredAt || info.keptPeriods.length > 0 || info.recalculatedPeriods.length > 0)
      ) {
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

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!deliveredAt) return setDateError(t('dateRequired'));
    if (deliveredAt > max) return setDateError(t('dateFuture'));
    setDateError('');
    await submit({ deliveredAt });
  }

  if (report) {
    const months = (list: string[]) => list.map((p) => p.slice(0, 7)).join(', ');
    return (
      <Dialog open onClose={onClose} size="md">
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('resultTitle')}</h2>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{t('resultIntro')}</p>
        </DialogHeader>
        <DialogBody className="space-y-3 text-sm text-[var(--color-text)]">
          {report.recalculatedPeriods.length > 0 && <p>{t('recalculated', { periods: months(report.recalculatedPeriods) })}</p>}
          {report.keptPeriods.length > 0 && <p>{t('keptDrafts', { periods: months(report.keptPeriods) })}</p>}
          {report.settledMonth && <p role="note">{t('settledMonth', { period: report.settledMonth.period.slice(0, 7) })}</p>}
          {report.reportedDeliveredAt && <p role="note">{t('reportedSaved', { date: formatDate(report.reportedDeliveredAt, 'numeric', locale) })}</p>}
          {report.postTermination && <PostTerminationCharge contractId={contractId} occupancy={report.postTermination} />}
          {report.deposit && (
            <p role="note">
              {t('deposit', { amount: formatMoney(report.deposit.amount, report.deposit.currency, { locale }) })}{' '}
              <Link href={`/contracts/${contractId}#deposito`} className="font-medium underline">
                {t('depositLink')}
              </Link>
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t('close')}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} busy={submitting} size="md">
      <form onSubmit={(e) => void save(e)} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{t('intro')}</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{t('versusTerminate')}</p>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error != null && <ErrorNotice error={error} fallback={t('saveError')} />}
          {overlap && (
            <div role="note" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>
                {t('overlap', {
                  start: formatDate(overlap.contract.startDate, 'numeric', locale),
                  latest: formatDate(overlap.latestHandover, 'numeric', locale),
                  real: formatDate(deliveredAt, 'numeric', locale),
                })}{' '}
                <Link href={`/contracts/${overlap.contract.id}`} className="font-medium underline">
                  {t('overlapContract')}
                </Link>
              </p>
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => void submit({ deliveredAt: overlap.latestHandover, reportedDeliveredAt: deliveredAt })}
              >
                {t('overlapSave', { latest: formatDate(overlap.latestHandover, 'numeric', locale) })}
              </Button>
            </div>
          )}
          {tooEarlyLink && (
            <p className="text-sm">
              <Link href={`/liquidaciones/${tooEarlyLink}`} className="font-medium underline">
                {t('viewSettlement')}
              </Link>
            </p>
          )}
          <FormField
            label={t('deliveredAt')}
            hint={defaultDate ? t('deliveredAtFromRealEnd', { date: formatDate(defaultDate, 'numeric', locale) }) : t('deliveredAtHint')}
            // Sin error, la ayuda: un texto vacío la taparía.
            error={dateError || undefined}
            required
          >
            {(c) => (
              <Input
                {...c}
                type="date"
                min={startDate?.slice(0, 10)}
                max={max}
                value={deliveredAt}
                onChange={(e) => setDeliveredAt(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t('note')}>
            {(c) => <Textarea {...c} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? t('saving') : t('save')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
