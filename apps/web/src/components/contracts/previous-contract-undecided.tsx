'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ApiRequestError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { today } from '@/lib/today';
import { useCan } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';

/** El 409 `PREVIOUS_CONTRACT_UNDECIDED`: el vencido sin decisión de la propiedad y la entrega sugerida. */
export interface PreviousUndecided {
  previous: { id: string; startDate: string; endDate: string; tenants: string[] };
  suggestedDeliveredOn: string;
}

/** Lo que se manda, en el mismo pedido, para cerrar el contrato anterior. */
export interface ClosePrevious {
  contractId: string;
  deliveredOn: string;
}

/** El vencido sin decisión de un rechazo del alta o de la activación, o `null` si el error es otro. */
export function previousUndecidedOf(err: unknown): PreviousUndecided | null {
  if (!(err instanceof ApiRequestError) || err.errorCode !== 'PREVIOUS_CONTRACT_UNDECIDED') return null;
  const { previous, suggestedDeliveredOn } = err.details as Partial<PreviousUndecided>;
  return previous?.id && suggestedDeliveredOn ? { previous: { ...previous, tenants: previous.tenants ?? [] }, suggestedDeliveredOn } : null;
}

interface Props {
  info: PreviousUndecided;
  /** Inicio del contrato nuevo: la entrega del anterior tiene que ser anterior. */
  startDate: string;
  busy?: boolean;
  /** Texto del botón (crear o activar). */
  actionLabel: string;
  onConfirm: (close: ClosePrevious) => void;
}

/**
 * El contrato anterior de la propiedad vencido sin la entrega registrada: ocupa la propiedad hasta que se registre. Se
 * registra en el mismo paso en que se carga el contrato nuevo, con la fecha sugerida (editable) y la confirmación de
 * quien puede registrar una entrega; el resto ve qué falta y a quién pedírselo.
 */
export function PreviousContractUndecided({ info, startDate, busy = false, actionLabel, onConfirm }: Props) {
  const t = useTranslations('contracts.previousUndecided');
  const locale = useLocale();
  const canClose = useCan('contracts.administer');
  const [deliveredOn, setDeliveredOn] = useState(info.suggestedDeliveredOn);
  const [confirmed, setConfirmed] = useState(false);
  const [dateError, setDateError] = useState('');
  const dayBeforeStart = new Date(Date.parse(`${startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const max = dayBeforeStart < today() ? dayBeforeStart : today();
  const tenants = info.previous.tenants.join(', ') || t('noTenant');

  function confirm() {
    if (!deliveredOn) return setDateError(t('dateRequired'));
    if (deliveredOn >= startDate) return setDateError(t('dateBeforeStart'));
    if (deliveredOn > today()) return setDateError(t('dateFuture'));
    setDateError('');
    onConfirm({ contractId: info.previous.id, deliveredOn });
  }

  return (
    <div role="alert" className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p>
        {t('body', { tenants, endDate: formatDate(info.previous.endDate, 'numeric', locale) })}
      </p>
      {canClose ? (
        <>
          <FormField label={t('deliveredOn')} hint={t('deliveredOnHint')} error={dateError} required>
            {(c) => <Input {...c} type="date" max={max} value={deliveredOn} onChange={(e) => setDeliveredOn(e.target.value)} />}
          </FormField>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>{t('confirm')}</span>
          </label>
          <Button type="button" disabled={!confirmed || busy} onClick={confirm}>
            {actionLabel}
          </Button>
        </>
      ) : (
        <p>{t('askManagement')}</p>
      )}
    </div>
  );
}
