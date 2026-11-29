'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { today } from '@/lib/today';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

interface Props {
  contractId: string;
  /** Inicio del contrato: la entrega no puede ser anterior. */
  startDate?: string;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Entrega de la propiedad: el inquilino se fue y devolvió las llaves. La fecha queda como fin real (el último mes se
 * prorratea hasta ella), el contrato pasa a Vencido y deja de ocupar la propiedad. No es lo mismo que rescindir.
 */
export function HandoverDialog({ contractId, startDate, onClose, onSaved }: Props) {
  const t = useTranslations('followUps.handover');
  const tCommon = useTranslations('common');
  const [deliveredAt, setDeliveredAt] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [dateError, setDateError] = useState('');
  const max = today();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!deliveredAt) return setDateError(t('dateRequired'));
    if (deliveredAt > max) return setDateError(t('dateFuture'));
    setDateError('');
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/contracts/${contractId}/handover`, {
        method: 'POST',
        body: JSON.stringify({ deliveredAt, ...(note.trim() ? { note: note.trim() } : {}) }),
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
          <FormField label={t('deliveredAt')} hint={t('deliveredAtHint')} error={dateError} required>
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
