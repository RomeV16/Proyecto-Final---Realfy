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

/**
 * El 409 del alta o la activación cuando el contrato anterior de la propiedad no tiene decidido su final y la ocupa sin
 * fin: un vencido sin decisión (`PREVIOUS_CONTRACT_UNDECIDED`, se registra su entrega) o un activo sin fin real
 * (`PREVIOUS_CONTRACT_OPEN`, se fija su fin real), con la fecha sugerida.
 */
export interface PreviousUndecided {
  kind: 'undecided' | 'open';
  previous: { id: string; startDate: string; endDate: string; tenants: string[] };
  suggested: string;
}

/** Lo que se manda, en el mismo pedido, para decidir el final del contrato anterior. */
export interface ClosePrevious {
  contractId: string;
  deliveredOn?: string;
  endsOn?: string;
}

/** El contrato anterior sin final decidido de un rechazo del alta o de la activación, o `null` si el error es otro. */
export function previousUndecidedOf(err: unknown): PreviousUndecided | null {
  if (!(err instanceof ApiRequestError)) return null;
  const kind = err.errorCode === 'PREVIOUS_CONTRACT_UNDECIDED' ? 'undecided' : err.errorCode === 'PREVIOUS_CONTRACT_OPEN' ? 'open' : null;
  if (!kind) return null;
  const { previous, suggestedDeliveredOn, suggestedEndsOn } = err.details as {
    previous?: PreviousUndecided['previous'];
    suggestedDeliveredOn?: string;
    suggestedEndsOn?: string;
  };
  const suggested = kind === 'open' ? suggestedEndsOn : suggestedDeliveredOn;
  return previous?.id && suggested ? { kind, previous: { ...previous, tenants: previous.tenants ?? [] }, suggested } : null;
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
 * El contrato anterior de la propiedad sin final decidido, que la ocupa sin fin: un vencido sin la entrega registrada o
 * un activo sin fin real (se lo sigue liquidando). Su final se decide en el mismo paso en que se carga el contrato nuevo,
 * con la fecha sugerida (editable) y la confirmación de quien puede registrar una entrega; el resto ve qué falta y a
 * quién pedírselo.
 */
export function PreviousContractUndecided({ info, startDate, busy = false, actionLabel, onConfirm }: Props) {
  const t = useTranslations('contracts.previousUndecided');
  const locale = useLocale();
  const canClose = useCan('contracts.administer');
  const open = info.kind === 'open';
  const [date, setDate] = useState(info.suggested);
  const [confirmed, setConfirmed] = useState(false);
  const [dateError, setDateError] = useState('');
  const dayBeforeStart = new Date(Date.parse(`${startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  // La entrega no puede ser futura; el fin de un activo, sí (por ejemplo su fin pactado).
  const max = open || dayBeforeStart < today() ? dayBeforeStart : today();
  const tenants = info.previous.tenants.join(', ') || t('noTenant');

  function confirm() {
    if (!date) return setDateError(t('dateRequired'));
    if (date >= startDate) return setDateError(t('dateBeforeStart'));
    if (!open && date > today()) return setDateError(t('dateFuture'));
    setDateError('');
    onConfirm(open ? { contractId: info.previous.id, endsOn: date } : { contractId: info.previous.id, deliveredOn: date });
  }

  return (
    <div role="alert" className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p>
        {t(open ? 'bodyOpen' : 'body', { tenants, endDate: formatDate(open ? info.suggested : info.previous.endDate, 'numeric', locale) })}
      </p>
      {canClose ? (
        <>
          <FormField label={t(open ? 'endsOn' : 'deliveredOn')} hint={t(open ? 'endsOnHint' : 'deliveredOnHint')} error={dateError} required>
            {(c) => <Input {...c} type="date" max={max} value={date} onChange={(e) => setDate(e.target.value)} />}
          </FormField>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            <span>{t(open ? 'confirmOpen' : 'confirm')}</span>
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
