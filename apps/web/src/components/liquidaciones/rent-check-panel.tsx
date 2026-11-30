'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/cn';
import { formatLocalDate, formatMoneyFixed } from '@/lib/format';
import { useErrorText } from '@/lib/use-error-text';

/** Un renglón de alquiler o bonificación, esperado por contrato o presente en el borrador. */
export interface RentEntry {
  lineItemId: string | null;
  type: string;
  /** Mes al que corresponde, `YYYY-MM`. */
  period: string;
  amount: string;
  currency: string;
  description: string;
  provenance: 'generated' | 'edited' | 'manual' | 'other';
}

/** El alquiler del borrador frente a lo que corresponde por contrato (`rentCheck` de la API). */
export interface RentCheck {
  conforming: boolean;
  approvable: boolean;
  /** No se pudo calcular lo que corresponde por contrato: la liquidación no se aprueba. */
  checkFailed?: boolean;
  fingerprint: string;
  contractBillsPeriod: boolean;
  /** La moneda del contrato ya no es la de la liquidación: se vuelve a generar. */
  currencyMismatch?: boolean;
  /** Salió con un ajuste provisorio que después se corrigió con el oficial. */
  provisionalCorrection?: boolean;
  /** Con un provisorio corregido: lo que el definitivo (neto) supera a lo que tiene la liquidación. */
  provisionalDifference?: string | null;
  expected: RentEntry[];
  actual: RentEntry[];
  surplus: RentEntry[];
  missing: RentEntry[];
  currentTotal: string;
  restoredTotal: string;
  confirmation: {
    valid: boolean;
    reason: string | null;
    confirmedAt: string | null;
    confirmedBy: { id: string; name: string | null } | null;
    /** Se pidió cobrar la diferencia con el definitivo en la próxima liquidación. */
    collectsDifference?: boolean;
  } | null;
}

interface RentCheckPanelProps {
  liquidacionId: string;
  check: RentCheck;
  currency?: string;
  /** Puede restablecer: la liquidación es editable y la persona la opera. */
  canRestore: boolean;
  /** Puede confirmar una diferencia (Admin o Gerente). */
  canConfirm: boolean;
  /** Ya está aprobada (antes de existir la comparación): solo se confirma. */
  approved?: boolean;
  onChanged: () => void;
  onFeedback: (feedback: { type: 'success' | 'error'; msg: string }) => void;
}

const key = (e: RentEntry) => [e.type, e.period, e.amount, e.currency].join('|');

/** Fondo y borde del aviso según su tono. */
const tone = (name: 'warning' | 'info') => ({
  borderColor: 'var(--color-border)',
  backgroundColor: `color-mix(in oklab, var(--color-${name}) 9%, var(--color-surface))`,
});

/** `YYYY-MM` como `MM/YYYY`, igual que en las descripciones de los renglones. */
const monthOf = (period: string) => period.split('-').reverse().join('/');

/** Marca cuáles de una lista quedan sin pareja: por id los del borrador, por valor los del contrato. */
function flagged(entries: RentEntry[], unmatched: RentEntry[]): boolean[] {
  const ids = new Set(unmatched.flatMap((e) => (e.lineItemId ? [e.lineItemId] : [])));
  const left = new Map<string, number>();
  for (const e of unmatched) if (!e.lineItemId) left.set(key(e), (left.get(key(e)) ?? 0) + 1);
  return entries.map((e) => {
    if (e.lineItemId) return ids.has(e.lineItemId);
    const n = left.get(key(e)) ?? 0;
    if (n > 0) left.set(key(e), n - 1);
    return n > 0;
  });
}

interface EntryListProps {
  title: string;
  entries: RentEntry[];
  /** Los de la lista que quedaron sin pareja en la otra (lo que sobra o lo que falta). */
  unmatched: RentEntry[];
  flag: string;
  money: (value: string) => string;
}

/** Una columna de la diferencia: lo que corresponde por contrato o lo que tiene el borrador. */
function EntryList({ title, entries, unmatched, flag, money }: Readonly<EntryListProps>) {
  const t = useTranslations('liquidaciones.rentCheck');
  const tTypes = useTranslations('liquidaciones.lineItemTypes');
  const marks = flagged(entries, unmatched);
  return (
    <div className="min-w-0">
      <h3 className="text-[11px] uppercase tracking-wider text-[var(--color-muted)]">{title}</h3>
      {entries.length === 0 ? (
        <p className="mt-1 text-[var(--color-muted)]">{t('none')}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {entries.map((e, i) => (
            <li key={`${e.lineItemId ?? key(e)}-${i}`} className={cn('flex flex-wrap items-center gap-x-2', marks[i] && 'font-medium')}>
              <span>
                {tTypes(e.type)} {monthOf(e.period)}
              </span>
              {e.lineItemId && e.provenance !== 'generated' && (
                <span className="text-xs text-[var(--color-muted)]">{t(`provenance.${e.provenance}`)}</span>
              )}
              <span className="ml-auto font-mono tabular-nums">{money(e.amount)}</span>
              {marks[i] && <Badge variant="warning">{flag}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Aviso del detalle de un borrador cuyo alquiler o bonificaciones no coinciden con el contrato: la
 * diferencia renglón por renglón, los dos totales y las dos salidas, «Restablecer lo calculado» y
 * «Confirmar estos importes» (con motivo). Con una confirmación vigente muestra quién, cuándo y por qué.
 */
export function RentCheckPanel({
  liquidacionId,
  check,
  currency,
  canRestore,
  canConfirm,
  approved = false,
  onChanged,
  onFeedback,
}: Readonly<RentCheckPanelProps>) {
  const t = useTranslations('liquidaciones.rentCheck');
  const errorText = useErrorText();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  // «Cobrar la diferencia con el definitivo»: desmarcada salvo que alguien la elija.
  const [collect, setCollect] = useState(false);
  const [busy, setBusy] = useState('');

  if (check.conforming) return null;
  const money = (value: string) => formatMoneyFixed(value, currency);
  const confirmed = check.confirmation?.valid ? check.confirmation : null;

  async function run(action: 'restore' | 'confirm', body?: object) {
    setBusy(action);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/rent-lines/${action}`, {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      onFeedback({ type: 'success', msg: t(`${action}Success`) });
      setOpen(false);
      onChanged();
    } catch (err) {
      onFeedback({ type: 'error', msg: errorText(err, t(`${action}Error`)) });
    } finally {
      setBusy('');
    }
  }

  async function handleRestore() {
    const body = t(check.provisionalCorrection ? 'restoreConfirmProvisional' : 'restoreConfirm', { total: money(check.restoredTotal) });
    const ok = await confirm({ body, confirmLabel: t('restore') });
    if (ok) await run('restore');
  }

  if (check.checkFailed || check.currencyMismatch) {
    const prefix = check.checkFailed ? 'failed' : 'currency';
    return (
      <section aria-labelledby="rent-check-title" className="border-b px-5 py-4 text-sm sm:px-8" style={tone('warning')}>
        <div role="alert">
          <h2 id="rent-check-title" className="font-semibold text-[var(--color-text)]">
            {t(`${prefix}Title`)}
          </h2>
          <p className="mt-1 text-[var(--color-text)]">{t(`${prefix}Notice`)}</p>
        </div>
      </section>
    );
  }

  let notice = t(approved ? 'approvedNotice' : 'intro');
  if (confirmed) {
    notice = t('confirmedNotice', {
      name: confirmed.confirmedBy?.name ?? t('someone'),
      date: formatLocalDate(confirmed.confirmedAt, 'long'),
      reason: confirmed.reason ?? '',
    });
  }

  return (
    <section aria-labelledby="rent-check-title" className="space-y-3 border-b px-5 py-4 text-sm sm:px-8" style={tone(confirmed ? 'info' : 'warning')}>
      <div role={confirmed ? 'status' : 'alert'}>
        <h2 id="rent-check-title" className="font-semibold text-[var(--color-text)]">
          {confirmed ? t('confirmedTitle') : t('title')}
        </h2>
        <p className="mt-1 text-[var(--color-text)]">{notice}</p>
        {check.provisionalCorrection && !confirmed && <p className="mt-1 text-[var(--color-text)]">{t('provisionalNotice')}</p>}
        {confirmed?.collectsDifference && <p className="mt-1 text-[var(--color-text)]">{t('confirmedCollects')}</p>}
        {!check.contractBillsPeriod && <p className="mt-1 text-[var(--color-text)]">{t('noBilling')}</p>}
        {canRestore && !canConfirm && !confirmed && <p className="mt-1 text-[var(--color-muted)]">{t('confirmOnlyManagers')}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <EntryList title={t('expected')} entries={check.expected} unmatched={check.missing} flag={t('missing')} money={money} />
        <EntryList title={t('actual')} entries={check.actual} unmatched={check.surplus} flag={t('surplus')} money={money} />
      </div>

      <dl className="grid gap-1 sm:max-w-sm">
        <div className="flex justify-between gap-4">
          <dt>{t('currentTotal')}</dt>
          <dd className="font-mono tabular-nums">{money(check.currentTotal)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>{t('restoredTotal')}</dt>
          <dd className="font-mono tabular-nums">{money(check.restoredTotal)}</dd>
        </div>
      </dl>

      {(canRestore || (canConfirm && !confirmed)) && (
        <div className="flex flex-wrap gap-2">
          {canRestore && (
            <Button size="sm" onClick={() => void handleRestore()} disabled={!!busy}>
              {busy === 'restore' && <Spinner className="h-3 w-3 text-white" />}
              {t('restore')}
            </Button>
          )}
          {canConfirm && !confirmed && (
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)} disabled={!!busy}>
              {t('confirm')}
            </Button>
          )}
        </div>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} size="sm" busy={busy === 'confirm'}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run('confirm', {
              reason: reason.trim(),
              fingerprint: check.fingerprint,
              ...(check.provisionalCorrection ? { collectDifference: collect } : {}),
            });
          }}
        >
          <DialogHeader>
            <h3 className="text-base font-semibold text-[var(--color-text)]">{t('confirm')}</h3>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <p className="text-sm text-[var(--color-text)]">
              {t(check.provisionalCorrection ? 'confirmBodyProvisional' : 'confirmBody', { total: money(check.currentTotal) })}
            </p>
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
            {check.provisionalCorrection && check.provisionalDifference && Number(check.provisionalDifference) !== 0 && (
              <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
                <input type="checkbox" checked={collect} onChange={(e) => setCollect(e.target.checked)} className="mt-0.5" />
                <span>
                  {t(Number(check.provisionalDifference) > 0 ? 'collectDifference' : 'collectDifferenceCredit', {
                    amount: money(check.provisionalDifference.replace(/^-/, '')),
                  })}
                </span>
              </label>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy === 'confirm' || reason.trim().length < 3}>
              {busy === 'confirm' && <Spinner className="h-3 w-3 text-white" />}
              {t('confirmSubmit')}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </section>
  );
}

/** Origen de cada renglón de alquiler del borrador que no calculó el sistema, para marcarlo en la lista. */
export function provenanceById(check: RentCheck | null | undefined): Map<string, RentEntry['provenance']> {
  return new Map(
    (check?.actual ?? []).flatMap((e) => (e.lineItemId && e.provenance !== 'generated' ? [[e.lineItemId, e.provenance] as const] : [])),
  );
}
