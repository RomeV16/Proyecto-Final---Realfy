'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Select } from '@/components/ui/select';

export interface DeletableStage {
  id: string;
  name: string;
  /** Cuántos interesados vivos tiene hoy la etapa. */
  leadCount: number;
  /**
   * Cuántos interesados eliminados siguen en la etapa. No se ven en el embudo, pero la etapa
   * no se puede eliminar sin moverlos también.
   */
  deletedLeadCount?: number;
}

interface DeleteStageDialogProps {
  /** La etapa que se quiere eliminar; `null` mantiene el diálogo cerrado. */
  stage: DeletableStage | null;
  /** Las demás etapas del mismo embudo: los posibles destinos. */
  otherStages: { id: string; name: string }[];
  busy: boolean;
  onCancel: () => void;
  /** `moveLeadsTo` solo viene cuando la etapa tiene interesados. */
  onConfirm: (moveLeadsTo?: string) => void;
}

/**
 * Confirma la eliminación de una etapa. Si tiene interesados avisa cuántos son y
 * obliga a elegir a qué otra etapa pasan antes de poder confirmar: eliminar una
 * etapa nunca elimina interesados.
 */
export function DeleteStageDialog({ stage, otherStages, busy, onCancel, onConfirm }: DeleteStageDialogProps) {
  const t = useTranslations('pipeline.deleteDialog');
  const tPipeline = useTranslations('pipeline');
  const tCommon = useTranslations('common');
  const [target, setTarget] = useState('');

  useEffect(() => setTarget(''), [stage?.id]);

  const live = stage?.leadCount ?? 0;
  const deleted = stage?.deletedLeadCount ?? 0;
  const hasLeads = live + deleted > 0;
  const noDestination = hasLeads && otherStages.length === 0;
  const canConfirm = !busy && !noDestination && (!hasLeads || target !== '');

  return (
    <Dialog open={stage !== null} onClose={onCancel} size="sm" busy={busy}>
      <DialogHeader>
        <h2 className="text-base font-semibold text-[var(--color-text)]">{tPipeline('removeStage')}</h2>
      </DialogHeader>
      <DialogBody className="space-y-4">
        {stage && (
          <p className="text-sm text-[var(--color-text)]">
            {live > 0
              ? t('withLeads', { name: stage.name, count: live })
              : deleted > 0
                ? t('onlyDeletedLeads', { name: stage.name, count: deleted })
                : t('noLeads', { name: stage.name })}
            {live > 0 && deleted > 0 && <> {t('alsoDeletedLeads', { count: deleted })}</>}
          </p>
        )}
        {hasLeads &&
          (noDestination ? (
            <p role="status" className="text-sm text-[var(--color-muted)]">
              {t('noOtherStage')}
            </p>
          ) : (
            <FormField label={t('targetLabel')} required>
              {(control) => (
                <Select {...control} value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                  <option value="">{t('targetPlaceholder')}</option>
                  {otherStages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          ))}
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {tCommon('cancel')}
        </Button>
        <Button variant="danger" onClick={() => onConfirm(hasLeads ? target : undefined)} disabled={!canConfirm}>
          {busy ? t('removing') : hasLeads ? t('confirmMove') : tCommon('delete')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
