'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import type { Paged } from '@/lib/cash';
import { downloadFile } from '@/lib/download';
import type { FollowUp } from '@/lib/follow-ups';
import { useCan } from '@/lib/permissions';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { DateText } from '@/components/ui/date-text';
import { MoneyText } from '@/components/ui/money-text';
import { StatusBadge } from '@/components/ui/status-badge';
import { FollowUpDrawer } from './follow-up-drawer';
import { OralExtensionDialog } from './oral-extension-dialog';
import { RenewDialog, type RenewGuarantor } from './renew-dialog';
import { HandoverDialog } from './handover-dialog';
import { today } from '@/lib/today';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useErrorText } from '@/components/cash/use-cash-data';

interface Period {
  id: string;
  seq: number;
  kind: string;
  startDate: string;
  endDate: string;
  initialRent: string;
}

interface Props {
  contract: {
    id: string;
    status: string;
    /** Un contrato Vencido que sigue activo y sin fecha de cierre está «sin decisión»; el cerrado por entrega, no. */
    isActive?: boolean;
    closedAt?: string | null;
    endDate?: string;
    actualEndDate?: string | null;
    /** Entrega de las llaves: un rescindido la registra después, una sola vez. */
    deliveredAt?: string | null;
    rentAmount?: string | number;
    rentCurrency?: string;
    persons: { role: string; person: { id: string; firstName: string; lastName: string } }[];
  };
  /** Recarga el contrato después de una prórroga o una renovación. */
  onChanged: () => void;
}

type Dialog = '' | 'extension' | 'renew' | 'handover' | 'followUp';

/**
 * Vencimiento del contrato: fin pactado y fin real, el seguimiento abierto con su semáforo, la prórroga de palabra,
 * la renovación como período y la adenda corta de cada renovación.
 */
export function ContractExpiration({ contract, onChanged }: Props) {
  const t = useTranslations('followUps');
  const canAdminister = useCan('expirations.administer');
  const confirm = useConfirm();
  const errorText = useErrorText();
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [dialog, setDialog] = useState<Dialog>('');
  // Un contrato vencido que en la práctica sigue corriendo se regulariza con estas dos acciones.
  const canAct = contract.status === 'Activo' || contract.status === 'Vencido';
  // La entrega vale desde un contrato activo o desde un vencido sin decisión (activo y sin fecha de cierre).
  const undecided = contract.status === 'Vencido' && contract.isActive === true && !contract.closedAt;
  // Vencido al llegar su fin real (su final ya estaba decidido): falta registrar la entrega de las llaves, que lo cierra.
  const expiredPendingKeys = contract.status === 'Vencido' && contract.isActive === false && !contract.closedAt && !contract.deliveredAt;
  const canHandover = contract.status === 'Activo' || undecided || expiredPendingKeys;
  // Con el fin real decidido y ya pasado, la entrega propone ese día (no hoy).
  const realEnd = contract.actualEndDate?.slice(0, 10);
  const handoverDefault = realEnd && realEnd < today() && (expiredPendingKeys || contract.status === 'Activo') ? realEnd : undefined;
  // Un vencido ya cerrado (con su fecha de cierre) puede ser el de una entrega: el servidor dice si se puede deshacer.
  const closedByHandover = contract.status === 'Vencido' && contract.isActive === false && !!contract.closedAt;
  // Un rescindido registra después la entrega de las llaves (una vez) y la puede deshacer.
  const rescinded = contract.status === 'Rescindido';
  const rescindedPendingKeys = rescinded && !contract.deliveredAt;
  const signedEnd = contract.endDate ?? '';
  const effectiveEnd = contract.actualEndDate ?? signedEnd;

  const load = useCallback(async () => {
    try {
      const [open, list] = await Promise.all([
        apiClient<Paged<FollowUp>>(`/follow-ups?contractId=${contract.id}&status=Abierto&limit=1`),
        apiClient<Period[]>(`/contracts/${contract.id}/periods`),
      ]);
      setFollowUp(open?.items?.[0] ?? null);
      setPeriods(Array.isArray(list) ? list : []);
    } catch {
      setFollowUp(null);
      setPeriods([]);
    }
  }, [contract.id]);

  useEffect(() => {
    void load();
  }, [load, contract.endDate, contract.actualEndDate]);

  const guarantors: RenewGuarantor[] = contract.persons
    .filter((p) => p.role === 'Garante')
    .map((p) => ({ personId: p.person.id, name: `${p.person.firstName} ${p.person.lastName}`.trim() }));
  const renewals = periods.filter((p) => p.kind === 'Renovacion');

  /** Deshace la última prórroga de palabra (la cargada por error): el fin real vuelve al anterior. */
  async function undoExtension() {
    const ok = await confirm({
      title: t('card.undoTitle'),
      body: t('card.undoBody'),
      confirmLabel: t('card.undoConfirm'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiClient(`/contracts/${contract.id}/oral-extension/undo`, { method: 'POST' });
      toast.success(t('card.undoDone'));
      changed();
    } catch (err) {
      // El motivo real (liquidaciones posteriores, contrato que no está activo...), no un aviso genérico.
      toast.error(errorText(err, t('card.undoFailed')));
    }
  }

  /** Deshace una entrega cargada por error: el contrato vuelve a como estaba. */
  async function undoHandover() {
    const ok = await confirm({
      title: t('card.undoHandoverTitle'),
      body: t('card.undoHandoverBody'),
      confirmLabel: t('card.undoHandoverConfirm'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiClient(`/contracts/${contract.id}/handover/undo`, { method: 'POST' });
      toast.success(t('card.undoHandoverDone'));
      changed();
    } catch (err) {
      toast.error(errorText(err, t('card.undoHandoverFailed')));
    }
  }

  function changed() {
    void load();
    onChanged();
  }

  return (
    <section
      aria-labelledby="contract-expiration-title"
      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="contract-expiration-title" className="text-base font-semibold text-[var(--color-text)]">
          {t('card.title')}
        </h2>
        {followUp?.light && <StatusBadge domain="vencimiento" status={followUp.light} />}
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-[var(--color-muted)]">{t('card.signedEnd')}</dt>
          <dd className="font-medium text-[var(--color-text)]">
            <DateText value={signedEnd} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-muted)]">{t('card.effectiveEnd')}</dt>
          <dd className="font-medium text-[var(--color-text)]">
            <DateText value={effectiveEnd} />
            {contract.actualEndDate && contract.status === 'Activo' && <span className="ml-1.5 text-xs text-[var(--color-muted)]">({t('oralExtension.badge')})</span>}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-muted)]">{t('card.followUp')}</dt>
          <dd className="font-medium text-[var(--color-text)]">
            {followUp ? (
              <>
                {t(`kinds.${followUp.kind}`)} · {followUp.progress.done}/{followUp.progress.total}{' '}
                <button type="button" className="text-[var(--color-brand)] hover:underline" onClick={() => setDialog('followUp')}>
                  {t('open')}
                </button>
              </>
            ) : (
              <span className="font-normal text-[var(--color-muted)]">{t('card.noFollowUp')}</span>
            )}
          </dd>
        </div>
      </dl>

      {renewals.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-[var(--color-text)]">{t('card.renewals')}</h3>
          <ul className="mt-2 divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] text-sm">
            {renewals.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                <span className="text-[var(--color-text)]">
                  <DateText value={p.startDate} /> – <DateText value={p.endDate} />
                </span>
                <MoneyText value={p.initialRent} currency={contract.rentCurrency ?? 'ARS'} decimals={2} className="tabular-nums" />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="ml-auto"
                  onClick={() =>
                    void downloadFile(`/contracts/${contract.id}/periods/${p.seq}/addendum`, `adenda-renovacion-${p.seq}.pdf`).catch(() =>
                      toast.error(t('card.addendumFailed')),
                    )
                  }
                >
                  {t('card.addendum')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canAct && canAdminister && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setDialog('extension')}>
            {t('card.oralExtension')}
          </Button>
          <Button type="button" onClick={() => setDialog('renew')}>
            {t('card.renew')}
          </Button>
          {canHandover && (
            <Button type="button" variant="secondary" onClick={() => setDialog('handover')}>
              {t('card.handover')}
            </Button>
          )}
          {(contract.status === 'Activo' || expiredPendingKeys) && contract.actualEndDate && (
            <Button type="button" variant="ghost" onClick={() => void undoExtension()}>
              {t('card.undoExtension')}
            </Button>
          )}
          {closedByHandover && (
            <Button type="button" variant="ghost" onClick={() => void undoHandover()}>
              {t('card.undoHandover')}
            </Button>
          )}
        </div>
      )}
      {canAct && canAdminister && canHandover && (
        <p className="mt-2 text-xs text-[var(--color-muted)]">{t('card.handoverVsTerminate')}</p>
      )}
      {rescinded && canAdminister && (
        <div className="mt-4">
          <div className="flex flex-wrap gap-2">
            {rescindedPendingKeys ? (
              <Button type="button" variant="secondary" onClick={() => setDialog('handover')}>
                {t('card.handover')}
              </Button>
            ) : (
              <Button type="button" variant="ghost" onClick={() => void undoHandover()}>
                {t('card.undoHandover')}
              </Button>
            )}
          </div>
          {rescindedPendingKeys && <p className="mt-2 text-xs text-[var(--color-muted)]">{t('card.handoverAfterTermination')}</p>}
        </div>
      )}

      {dialog === 'extension' && (
        <OralExtensionDialog
          contractId={contract.id}
          effectiveEnd={effectiveEnd}
          onClose={() => setDialog('')}
          onSaved={changed}
        />
      )}
      {dialog === 'renew' && (
        <RenewDialog
          contractId={contract.id}
          effectiveEnd={effectiveEnd}
          currentRent={String(contract.rentAmount ?? '')}
          currency={contract.rentCurrency ?? 'ARS'}
          guarantors={guarantors}
          onClose={() => setDialog('')}
          onSaved={changed}
        />
      )}
      {dialog === 'handover' && (
        <HandoverDialog contractId={contract.id} defaultDate={handoverDefault} onClose={() => setDialog('')} onSaved={changed} />
      )}
      {dialog === 'followUp' && followUp && (
        <FollowUpDrawer followUp={followUp} onClose={() => setDialog('')} onChanged={setFollowUp} />
      )}
    </section>
  );
}
