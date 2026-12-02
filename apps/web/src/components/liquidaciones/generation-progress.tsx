'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { useApiErrorTranslator } from '@/lib/use-error-text';
import { Spinner } from '@/components/ui/spinner';
import type { GenerationJob, GenerationSummary } from './liquidacion-bulk';

/** Cada cuánto se consulta el avance y cuántas consultas seguidas pueden fallar antes de avisar que se perdió el contacto. */
const POLL_INTERVAL_MS = 1500;
const MAX_POLL_FAILURES = 5;

interface Props {
  jobId: string;
  /** La generación terminó: el resumen es el mismo que antes devolvía el pedido. */
  onFinished: (summary: GenerationSummary) => void;
  onDismiss: () => void;
  pollMs?: number;
}

/**
 * Avance de la generación del mes, que corre en segundo plano: consulta la tarea hasta que termina y entonces
 * entrega el resumen (la pantalla lo muestra y recarga el listado). Si falla, lo dice sin perder lo ya generado.
 */
export function GenerationProgress({ jobId, onFinished, onDismiss, pollMs = POLL_INTERVAL_MS }: Props) {
  const t = useTranslations('liquidaciones.generate.progress');
  const tOut = useTranslations('liquidaciones.outcome');
  const translate = useApiErrorTranslator();
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [lostContact, setLostContact] = useState(false);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const poll = async () => {
      try {
        const next = await apiClient<GenerationJob>(`/liquidaciones/generate/${jobId}`);
        if (cancelled) return;
        failures = 0;
        setJob(next);
        if (next.status === 'Terminada' && next.result) {
          finished.current(next.result);
          return;
        }
        if (next.status === 'Fallida') return;
      } catch {
        if (cancelled) return;
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) {
          setLostContact(true);
          return;
        }
      }
      timer = setTimeout(() => void poll(), pollMs);
    };
    void poll();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, pollMs]);

  if (job?.status === 'Terminada') return null;

  if (lostContact || job?.status === 'Fallida') {
    const reason = job?.status === 'Fallida' ? translate(job.error ?? undefined) : null;
    return (
      <div role="alert" className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--color-danger)] px-4 py-3 text-sm text-[var(--color-danger)]">
        <p>{lostContact ? t('lostContact') : t('failed')}</p>
        {reason && <p>{reason}</p>}
        <button type="button" onClick={onDismiss} className="text-xs font-medium underline-offset-2 hover:underline">
          {tOut('dismiss')}
        </button>
      </div>
    );
  }

  const known = job?.total != null;
  const percent = known ? (job?.progress ?? 0) : 0;
  return (
    <div role="status" className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-sm">
      <p className="flex items-center gap-2">
        <Spinner className="h-4 w-4" />
        {known ? t('running', { processed: job?.processed ?? 0, total: job?.total ?? 0 }) : t('preparing')}
      </p>
      <div
        role="progressbar"
        aria-label={t('label')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-[var(--color-border)]"
      >
        <div className="h-full bg-[var(--color-primary)] transition-[width]" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
