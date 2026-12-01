'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { RestoreKind, RestoreResult } from './restore-button';

interface RestoreSummaryProps {
  kind: RestoreKind;
  result: RestoreResult | null;
  onDismiss?: () => void;
}

/** Las líneas del resumen: qué volvió con la restauración y qué hay que hacer a mano. */
export function restoreSummaryLines(
  kind: RestoreKind,
  result: RestoreResult,
  t: (key: string, values?: Record<string, string | number>) => string,
): string[] {
  const lines: string[] = [];
  const restored = result.leadsRestored?.length ?? 0;
  // Los que siguen eliminados, por motivo: se habían eliminado por separado o su embudo se eliminó después.
  const pipelineDeleted = result.leadsNotRestored?.filter((l) => l.reason === 'pipeline-deleted').length ?? 0;
  const notRestored = (result.leadsNotRestored?.length ?? 0) - pipelineDeleted;
  if (kind === 'person' || kind === 'provider') {
    if (restored > 0) lines.push(t('leadsRestored', { count: restored }));
    if (notRestored > 0) lines.push(t('leadsNotRestored', { count: notRestored }));
    if (pipelineDeleted > 0) lines.push(t('leadsPipelineDeleted', { count: pipelineDeleted }));
  }
  if (kind === 'person' && result.providerProfileRestored) {
    lines.push(t('profileRestored'));
    if (result.providerProfilePaused) lines.push(t('profilePaused'));
  }
  if (kind === 'provider' && result.roleRestored) lines.push(t('roleRestored'));
  if (kind === 'provider' && result.profilePaused) lines.push(t('profilePaused'));
  if ((kind === 'person' || kind === 'provider') && result.dniTwin) {
    // Sin nombre: la política de lectura le oculta los documentos al rol y la API no dice quién es.
    lines.push(result.dniTwin.name ? t('dniTwin', { name: result.dniTwin.name }) : t('dniTwinHidden'));
  }
  if ((kind === 'person' || kind === 'provider') && result.portalAccess === 'needs-invite') lines.push(t('portalNeedsInvite'));
  if (kind === 'property') {
    const paused = result.listingsPaused?.length ?? 0;
    lines.push(paused > 0 ? t('listingsPaused', { count: paused }) : t('notRepublished'));
    if (result.parentDeleted) lines.push(t('parentDeleted'));
  }
  if (kind === 'lead' && result.stageChanged) lines.push(t('stageChanged'));
  return lines;
}

/**
 * Resumen que deja la restauración en la ficha: qué volvió, qué sigue eliminado y qué no vuelve solo (el acceso al
 * portal, la publicación, la pausa de un proveedor).
 */
export function RestoreSummary({ kind, result, onDismiss }: RestoreSummaryProps) {
  const t = useTranslations('restore.summary');
  if (!result) return null;
  const lines = restoreSummaryLines(kind, result, t);
  return (
    <div
      role="status"
      className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)]"
    >
      <div className="space-y-1">
        <p className="font-medium">{t(`title.${kind}`)}</p>
        {lines.map((line) => (
          <p key={line} className="text-[var(--color-muted)]">
            {line}
          </p>
        ))}
      </div>
      {onDismiss && (
        <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
          {t('dismiss')}
        </Button>
      )}
    </div>
  );
}
