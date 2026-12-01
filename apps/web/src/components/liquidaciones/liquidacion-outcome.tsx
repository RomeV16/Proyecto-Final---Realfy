'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { LegacyReviewNotice } from '@/components/contracts/legacy-review-notice';
import type { BulkAction, BulkResult, GenerationSummary } from './liquidacion-bulk';
import { useApiErrorTranslator } from '@/lib/use-error-text';

type Tone = 'success' | 'danger' | 'warning';

function Panel({ tone, children, onDismiss }: { tone: Tone; children: ReactNode; onDismiss: () => void }) {
  const t = useTranslations('liquidaciones.outcome');
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className="space-y-2 rounded-[var(--radius-lg)] border px-4 py-3 text-sm"
      style={{
        borderColor: `color-mix(in oklab, var(--color-${tone}) 28%, var(--color-border))`,
        backgroundColor: `color-mix(in oklab, var(--color-${tone}) 9%, var(--color-surface))`,
        color: `color-mix(in oklab, var(--color-${tone}) 72%, var(--color-text))`,
      }}
    >
      {children}
      <button type="button" onClick={onDismiss} className="text-xs font-medium underline-offset-2 hover:underline">
        {t('dismiss')}
      </button>
    </div>
  );
}

/**
 * Resultado de "Generar mes": lo creado y lo omitido en una línea y, aparte, cada contrato que
 * no se pudo liquidar con su motivo (queda sin liquidación y hay que revisarlo).
 */
export function GenerationOutcome({ summary, onDismiss }: { summary: GenerationSummary; onDismiss: () => void }) {
  const t = useTranslations('liquidaciones');
  const tOut = useTranslations('liquidaciones.outcome');
  const failures = summary.failures ?? [];
  const pendingAdjustments = summary.adjustments?.pending?.length ?? 0;
  const parts = [t('generatedCount', { count: summary.created ?? 0 })];
  if (summary.skipped) parts.push(t('skippedCount', { count: summary.skipped }));
  if (summary.outOfRange) parts.push(t('outOfRangeCount', { count: summary.outOfRange }));
  if (summary.notBilled) parts.push(tOut('notBilledCount', { count: summary.notBilled }));
  if (summary.adjustmentPending) parts.push(t('adjustmentPendingCount', { count: summary.adjustmentPending }));
  if (summary.withWarnings) parts.push(t('withWarningsCount', { count: summary.withWarnings }));
  if (pendingAdjustments) parts.push(tOut('adjustmentsPendingCount', { count: pendingAdjustments }));

  return (
    <Panel tone={failures.length > 0 ? 'danger' : 'success'} onDismiss={onDismiss}>
      <p>{parts.join(' · ')}</p>
      <LegacyReviewNotice legacy={summary.legacyToReview} />
      {failures.length > 0 && (
        <>
          <p className="font-medium">{tOut('failedTitle', { count: failures.length })}</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {failures.map((f) => (
              <li key={f.contractId}>
                <Link href={`/contracts/${f.contractId}`} className="font-medium underline-offset-2 hover:underline">
                  {f.property || tOut('contract')}
                </Link>
                {': '}
                {f.reason || tOut('unknownReason')}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** Resultado de una acción en lote: cuántas salieron y, de las que no, cuál y por qué. */
export function BulkOutcome({
  action,
  result,
  labelOf,
  onDismiss,
}: {
  action: BulkAction;
  result: BulkResult;
  labelOf: (id: string) => string | undefined;
  onDismiss: () => void;
}) {
  const t = useTranslations('liquidaciones.outcome');
  const translateCode = useApiErrorTranslator();
  // El motivo en el idioma de la pantalla si el código tiene traducción; si no, el de la API.
  const reasonOf = (f: { error: string; message: string }) => (translateCode(f.error, f as unknown as Record<string, unknown>) ?? f.message);
  const failures = result.failures ?? [];
  return (
    <Panel tone={failures.length === 0 ? 'success' : result.processed > 0 ? 'warning' : 'danger'} onDismiss={onDismiss}>
      <p>
        {t(`${action}Done`, { count: result.processed })}
        {failures.length > 0 && ` · ${t('failedCount', { count: failures.length })}`}
      </p>
      {failures.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5">
          {failures.map((f) => (
            <li key={f.id}>
              <Link href={`/liquidaciones/${f.id}`} className="font-medium underline-offset-2 hover:underline">
                {labelOf(f.id) || t('settlement')}
              </Link>
              {': '}
              {reasonOf(f)}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
