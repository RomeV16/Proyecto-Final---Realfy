'use client';

import { useTranslations } from 'next-intl';
import type { AdjustmentScheduleView, ContractAdjustmentView } from '@realfy/shared';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { Spinner } from '@/components/ui/spinner';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/button';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from '@/i18n/navigation';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorNotice } from '@/components/ui/error-notice';
import { EntityCard, EntityRow } from '@/components/ui/entity-card';
import { Avatar } from '@/components/ui/avatar';
import { GuaranteeBadge } from './guarantee-badge';
import { AdjustmentTimeline } from './adjustment-timeline';
import { ContractAdjustmentsTab } from './contract-adjustments-tab';
import { RentDifferences } from './rent-differences';
import { ContractRules } from './contract-rules';
import { ContractChargeRules } from './contract-charge-rules';
import { ContractPenalties } from './contract-penalties';
import { ContractPendingCharges } from '@/components/charges/contract-pending-charges';
import { ContractFees } from '@/components/fees/contract-fees';
import { GenerateDocumentModal } from './generate-document-modal';
import { CommissionConfig } from './commission-config';
import { ClosureSummary } from './closure-summary';
import { ContractExpiration } from '@/components/follow-ups/contract-expiration';
import { ContractCollection } from '@/components/collections/contract-collection';
import { ContractDeposit } from '@/components/deposits/contract-deposit';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import {
  ActivationProblems,
  activationProblemsOf,
  type ActivationProblem,
} from './activation-problems';
import { PreviousContractUndecided, previousUndecidedOf, type ClosePrevious, type PreviousUndecided } from './previous-contract-undecided';
import { formatMoneyFixed, formatDate, formatLocalDate } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { LessorsSection } from '@/components/parties/lessors-section';
import { DeletedMark, useDeletedLabel } from '@/components/ui/deleted-mark';
import { ContractPowersSection } from '@/components/parties/contract-powers-section';
import { TerminateDialog } from './terminate-dialog';
import { SettlementsAfterEnd, type SettlementAfterEnd } from './settlements-after-end';
import type { ContractLessor, PowerOfAttorney } from '@/components/parties/parties';

/* ──────────── Types ──────────── */

interface ContractPerson {
  id: string;
  role: string;
  person: { id: string; firstName: string; lastName: string; cuit?: string; deletedAt?: string | null };
}

interface ContractGuarantee {
  id: string;
  type: string;
  description?: string;
  amount?: string | number;
  currency?: string | null;
  issuer?: string;
  policyNumber?: string;
  startDate?: string;
  endDate?: string;
}

interface ContractDetail {
  id: string;
  contractType: string;
  status: string;
  startDate: string;
  endDate?: string;
  /** Fin real o prórroga de palabra; el fin efectivo es este si existe y si no `endDate`. */
  actualEndDate?: string | null;
  /** Rescisión: fecha efectiva y motivo (los rescindidos de antes pueden no tenerlos). */
  terminationDate?: string | null;
  terminationReason?: string | null;
  /** Entrega de la propiedad (devolución de las llaves), si se registró. */
  deliveredAt?: string | null;
  closedAt?: string | null;
  /** Borradores de meses posteriores al fin de un contrato cerrado: no se emiten, se anulan. */
  settlementsAfterEnd?: SettlementAfterEnd[];
  rentAmount?: string | number;
  /** La API expone la moneda del alquiler como `rentCurrency`. */
  rentCurrency?: string;
  currency?: string;
  depositAmount?: string | number;
  adjustmentType?: string;
  adjustmentPeriod?: string;
  customAdjustmentPct?: number;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  property?: { id: string; title: string; street?: string; city?: string; type?: string; deletedAt?: string | null };
  persons: ContractPerson[];
  propertyId?: string;
  /** Locadores del contrato: reemplazan a las partes con rol Propietario. */
  lessors?: ContractLessor[];
  /** Poderes vigentes que aplican al contrato (propios y generales de cada locador). */
  apoderados?: PowerOfAttorney[];
  guarantees: ContractGuarantee[];
  adjustments: ContractAdjustmentView[];
  schedules: AdjustmentScheduleView[];
}

interface ContractDetailProps {
  contractId: string;
}

/* ──────────── Main Component ──────────── */

export function ContractDetailView({ contractId }: ContractDetailProps) {
  const t = useTranslations('contracts.detail');
  const confirm = useConfirm();
  const tContracts = useTranslations('contracts');
  const tPropTypes = useTranslations('properties.types');
  const tCommon = useTranslations('common');
  const tAdjustments = useTranslations('contracts.adjustments');

  const [contract, setContract] = useState<ContractDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [notFound, setNotFound] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [actionSuccess, setActionSuccess] = useState('');
  const [generateDocOpen, setGenerateDocOpen] = useState(false);
  const [confirming, setConfirming] = useState<'' | 'activate'>('');
  const [terminating, setTerminating] = useState(false);
  const [activationProblems, setActivationProblems] = useState<ActivationProblem[] | null>(null);
  // El contrato anterior de la propiedad, vencido sin la entrega registrada: se cierra en el mismo paso.
  const [previousUndecided, setPreviousUndecided] = useState<PreviousUndecided | null>(null);
  const [activeTab, setActiveTab] = useState<'resumen' | 'ajustes'>('resumen');
  // `?tab=ajustes` (el enlace de los avisos de meses a revisar) abre la pestaña de ajustes.
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('tab') === 'ajustes') setActiveTab('ajustes');
    } catch {
      // Sin la URL (prerender), queda el resumen.
    }
  }, []);
  const deletedLabel = useDeletedLabel();
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);

  const isAdmin = useCan('contracts.administer');
  const canManage = useCan('contracts.manage');

  /**
   * Vuelve a leer el contrato sin desmontar la ficha: las tarjetas, los diálogos
   * abiertos y el lugar de la pantalla se conservan. Solo la primera carga muestra
   * el indicador; si falla una lectura posterior se avisa y se conserva lo que había.
   */
  const fetchContract = useCallback(async () => {
    try {
      const res = await apiClient<ContractDetail>(`/contracts/${contractId}`);
      setContract(res);
      setLoadError(null);
      setNotFound(false);
    } catch (err) {
      if (err instanceof ApiRequestError && err.statusCode === 404) {
        setContract(null);
        setNotFound(true);
      } else {
        setLoadError(err);
      }
    } finally {
      setLoading(false);
    }
  }, [contractId]);

  useEffect(() => {
    setLoading(true);
    void fetchContract();
  }, [fetchContract]);

  const retryLoad = useCallback(() => {
    setLoadError(null);
    void fetchContract();
  }, [fetchContract]);

  async function handleCalculateAdjustment() {
    if (!contract) return;
    const nextSchedule = contract.schedules?.find((s) => s.status === 'Pending');
    if (!nextSchedule) return;
    setActionLoading('calculate');
    setActionError(null);
    setActionSuccess('');
    try {
      await apiClient(`/contracts/${contract.id}/adjustments/calculate`, {
        method: 'POST',
        body: JSON.stringify({ scheduleId: nextSchedule.id }),
      });
      setActionSuccess(t('calculateSuccess'));
      await fetchContract();
    } catch (err) {
      setActionError(err instanceof ApiRequestError ? err : t('calculateError'));
    } finally {
      setActionLoading('');
    }
  }

  async function handleApplyAdjustment(adjId: string) {
    if (!contract) return;
    const adjustment = contract.adjustments.find((a) => a.id === adjId);
    const ok = await confirm({
      title: t('applyConfirmTitle'),
      body: t('applyConfirmBody', {
        previous: formatMoneyFixed(adjustment?.previousAmount, adjustment?.currency),
        next: formatMoneyFixed(adjustment?.newAmount, adjustment?.currency),
      }),
      confirmLabel: t('applyAdjustment'),
    });
    if (!ok) return;
    setActionLoading('apply');
    setActionError(null);
    setActionSuccess('');
    try {
      await apiClient(`/contracts/${contract.id}/adjustments/${adjId}/apply`, {
        method: 'POST',
      });
      setActionSuccess(t('applySuccess'));
      await fetchContract();
    } catch (err) {
      setActionError(err instanceof ApiRequestError ? err : t('applyError'));
    } finally {
      setActionLoading('');
    }
  }

  async function handleActivate(closePrevious?: ClosePrevious) {
    if (!contract) return;
    setActionLoading('activate');
    setActionError(null);
    setActionSuccess('');
    setActivationProblems(null);
    setPreviousUndecided(null);
    try {
      await apiClient(`/contracts/${contract.id}/activate`, {
        method: 'POST',
        ...(closePrevious ? { body: JSON.stringify({ closePrevious }) } : {}),
      });
      setActionSuccess(t('activateSuccess'));
      await fetchContract();
    } catch (err) {
      const problems = activationProblemsOf(err);
      const previous = previousUndecidedOf(err);
      if (previous) {
        setPreviousUndecided(previous);
      } else if (problems) {
        setActivationProblems(problems);
      } else {
        setActionError(err instanceof ApiRequestError ? err : t('activateError'));
      }
    } finally {
      setActionLoading('');
      setConfirming('');
    }
  }

  /** Descarta un borrador: pasa a Archivado (la transición que la API ya permite) y deja de bloquear bajas. */
  async function handleDiscard() {
    if (!contract) return;
    const ok = await confirm({
      title: t('discardTitle'),
      body: t('discardConfirm'),
      confirmLabel: t('discard'),
      tone: 'danger',
    });
    if (!ok) return;
    setActionLoading('discard');
    setActionError(null);
    setActionSuccess('');
    setActivationProblems(null);
    try {
      await apiClient(`/contracts/${contract.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Archivado' }) });
      setActionSuccess(t('discardSuccess'));
      await fetchContract();
    } catch (err) {
      setActionError(err instanceof ApiRequestError ? err : t('discardError'));
    } finally {
      setActionLoading('');
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!contract) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
        {notFound ? (
          <h2 className="text-lg font-semibold text-slate-900">{t('notFound')}</h2>
        ) : (
          <ErrorNotice error={loadError} fallback={t('loadError')} onRetry={retryLoad} className="w-full text-left" />
        )}
        <Link href={'/contracts'} className="text-sm text-brand-600 hover:text-brand-700">
          ← {tCommon('back')}
        </Link>
      </div>
    );
  }

  const contractCurrency = contract.rentCurrency || contract.currency;

  const lessors = contract.lessors ?? [];
  // Datos viejos: propietarios cargados como parte del contrato, que se migran a locadores.
  const legacyOwners =
    lessors.length === 0
      ? (contract.persons || []).filter((p) => p.role === 'Propietario').map((p) => p.person)
      : [];
  const inquilinos = (contract.persons || []).filter(
    (p) => p.role === 'Inquilino',
  );
  const garantes = (contract.persons || []).filter((p) => p.role === 'Garante');
  const nextPendingSchedule = (contract.schedules || []).find(
    (s) => s.status === 'Pending',
  );
  const calculatedAdj = (contract.adjustments || []).find((a) => !a.appliedAt);

  const tabs = [
    { id: 'resumen' as const, label: tAdjustments('tabResumen') },
    { id: 'ajustes' as const, label: tAdjustments('tabAjustes') },
  ];

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Back link */}
      <Link
        href={'/contracts'}
        className="text-sm text-brand-600 hover:text-brand-700"
      >
        ← {tCommon('back')}
      </Link>

      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge domain="contrato" status={contract.status} size="md" />
              <span className="text-sm px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 font-medium">
                {tContracts(`types.${contract.contractType}`)}
              </span>
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {contract.property?.title || t('title')}
            </h1>
            <p className="text-sm text-slate-500">
              {formatDate(contract.startDate, 'long')}
              {contract.endDate && ` — ${formatDate(contract.endDate, 'long')}`}
            </p>
          </div>

          <div className="text-right">
            <p className="text-xs text-slate-500 mb-1">{t('rentAmount')}</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {formatMoneyFixed(contract.rentAmount, contractCurrency)}
            </p>
          </div>
        </div>

        {/* Actions — one stable bar, design-system buttons */}
        {(canManage || (contract.status === 'Activo' && isAdmin)) && (
          <div className="mt-5 pt-5 border-t border-[var(--color-border)] flex flex-wrap items-center gap-2.5">
            {contract.status === 'Borrador' && canManage && (
              <Button
                variant="primary"
                onClick={() => setConfirming('activate')}
                disabled={actionLoading === 'activate'}
              >
                {actionLoading === 'activate' && <Spinner className="w-4 h-4 text-white" />}
                {t('activate')}
              </Button>
            )}
            {contract.status === 'Borrador' && canManage && (
              <Button
                variant="danger"
                onClick={() => void handleDiscard()}
                disabled={actionLoading === 'discard'}
                className="sm:ml-auto"
              >
                {actionLoading === 'discard' && <Spinner className="w-4 h-4 text-white" />}
                {t('discard')}
              </Button>
            )}
            {contract.status === 'Activo' && canManage && nextPendingSchedule && (
              <Button
                variant="primary"
                onClick={() => void handleCalculateAdjustment()}
                disabled={actionLoading === 'calculate'}
              >
                {actionLoading === 'calculate' && <Spinner className="w-4 h-4 text-white" />}
                {t('calculateAdjustment')}
              </Button>
            )}
            {contract.status === 'Activo' && isAdmin && calculatedAdj && (
              <Button
                variant="accent"
                onClick={() => void handleApplyAdjustment(calculatedAdj.id)}
                disabled={actionLoading === 'apply'}
              >
                {actionLoading === 'apply' && <Spinner className="w-4 h-4 text-white" />}
                {t('applyAdjustment')}
              </Button>
            )}
            {canManage && (contract.status === 'Borrador' || contract.status === 'Activo') && (
              <Link
                href={`/contracts/${contract.id}/edit`}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-5 text-sm font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-sunken)]"
              >
                {t('edit')}
              </Link>
            )}
            {canManage && (
              <Button variant="secondary" onClick={() => setGenerateDocOpen(true)}>
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
                  />
                </svg>
                {t('generateDocument')}
              </Button>
            )}
            {contract.status === 'Activo' && isAdmin && (
              <Button variant="danger" onClick={() => setTerminating(true)} className="sm:ml-auto">
                {t('terminate')}
              </Button>
            )}
          </div>
        )}

        {contract.status === 'Borrador' && canManage && !activationProblems && (
          <p className="mt-3 text-sm text-slate-500">{t('draftHint')}</p>
        )}

        {contract.status === 'Rescindido' && (
          <dl className="mt-4 grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3" aria-label={t('terminationSummary')}>
            <div>
              <dt className="text-xs text-slate-500">{t('terminatedOn')}</dt>
              <dd className="font-medium text-slate-900">
                {contract.terminationDate ? formatDate(contract.terminationDate, 'long') : formatLocalDate(contract.closedAt, 'long')}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">{t('terminationReason')}</dt>
              <dd className="text-slate-900">{contract.terminationReason || t('terminationNoReason')}</dd>
            </div>
            {contract.deliveredAt ? (
              <div>
                <dt className="text-xs text-slate-500">{t('deliveredOn')}</dt>
                <dd className="font-medium text-slate-900">{formatDate(contract.deliveredAt, 'long')}</dd>
              </div>
            ) : (
              contract.terminationDate && (
                <div className="sm:col-span-3">
                  <dt className="text-xs text-slate-500">{t('handoverStatus')}</dt>
                  <dd className="font-medium text-amber-700">{t('pendingHandover')}</dd>
                </div>
              )
            )}
          </dl>
        )}

        {(contract.settlementsAfterEnd?.length ?? 0) > 0 && (
          <SettlementsAfterEnd
            settlements={contract.settlementsAfterEnd ?? []}
            end={contract.actualEndDate ?? contract.closedAt ?? null}
            onChanged={fetchContract}
          />
        )}

        {/* Feedback messages */}
        {previousUndecided && (
          <div className="mt-3">
            <PreviousContractUndecided
              info={previousUndecided}
              startDate={contract.startDate.slice(0, 10)}
              busy={actionLoading === 'activate'}
              actionLabel={t('previousUndecidedActivate')}
              onConfirm={(close) => void handleActivate(close)}
            />
          </div>
        )}
        {activationProblems && (
          <div className="mt-3">
            <ActivationProblems
              problems={activationProblems}
              sectionLinks
              contractId={contract.id}
              propertyId={contract.propertyId ?? contract.property?.id}
            />
          </div>
        )}
        {actionError != null && <ErrorNotice error={actionError} className="mt-3" />}
        {loadError != null && (
          <ErrorNotice error={loadError} fallback={t('loadError')} onRetry={retryLoad} className="mt-3" />
        )}
        {actionSuccess && (
          <div className="mt-3 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            <p className="text-sm text-emerald-700">{actionSuccess}</p>
          </div>
        )}
      </div>

      {/* Tab strip */}
      <div className="flex gap-1 bg-slate-100 rounded-lg p-1 w-fit">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Tab: Resumen ── */}
      {activeTab === 'resumen' && (
        <>
          {/* Property section */}
          {contract.property && (
            <div className="bg-white rounded-xl border border-slate-200 p-6">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">
                {t('propertyTitle')}
              </h2>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {contract.property.title}
                    <DeletedMark deletedAt={contract.property.deletedAt} href={`/properties/${contract.property.id}`} />
                  </p>
                  {contract.property.street && (
                    <p className="text-xs text-slate-500 mt-0.5">
                      {[contract.property.street, contract.property.city]
                        .filter(Boolean)
                        .join(', ')}
                    </p>
                  )}
                  {contract.property.type && (
                    <span className="inline-block mt-1 text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                      {tPropTypes(contract.property.type)}
                    </span>
                  )}
                </div>
                <Link
                  href={`/properties/${contract.property.id}`}
                  className="text-sm text-brand-600 hover:text-brand-700"
                >
                  {t('viewProperty')} →
                </Link>
              </div>
            </div>
          )}

          {/* Persons section */}
          <div id="contract-persons" className="bg-white rounded-xl border border-slate-200 p-6 scroll-mt-4">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {t('persons')}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { people: inquilinos, label: t('inquilino'), accent: 'success' as const },
                { people: garantes, label: tContracts('detail.garantes'), accent: 'warning' as const },
              ].flatMap((group) =>
                group.people.map((p) => {
                  const fullName = deletedLabel(`${p.person.firstName} ${p.person.lastName}`, p.person.deletedAt);
                  return (
                    <EntityRow
                      key={p.id}
                      href={`/persons/${p.person.id}`}
                      label={fullName}
                      accent={group.accent}
                      leading={<Avatar name={fullName} seed={p.person.id} size="sm" />}
                      title={fullName}
                      subtitle={group.label}
                    />
                  );
                }),
              )}
            </div>
          </div>

          {/* Locadores y apoderados */}
          <div id="contract-lessors" className="scroll-mt-4">
          <LessorsSection
            contract={{
              id: contract.id,
              propertyId: contract.propertyId ?? contract.property?.id,
              startDate: contract.startDate,
              endDate: contract.endDate,
            }}
            lessors={lessors}
            legacyOwners={legacyOwners}
            canEdit={canManage}
            onSaved={fetchContract}
          />
          </div>
          <ContractPowersSection powers={contract.apoderados ?? []} />

          {/* Pricing section */}
          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {t('pricing')}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-slate-500 mb-0.5">{t('rent')}</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">
                  {formatMoneyFixed(contract.rentAmount, contractCurrency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-0.5">{t('currency')}</p>
                <p className="text-sm font-semibold text-slate-900">
                  {contractCurrency || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-0.5">{t('deposit')}</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">
                  {formatMoneyFixed(contract.depositAmount, contractCurrency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-0.5">
                  {t('adjustmentType')}
                </p>
                <p className="text-sm font-semibold text-slate-900">
                  {contract.adjustmentType
                    ? tContracts(`adjustmentTypes.${contract.adjustmentType}`)
                    : '—'}
                </p>
              </div>
              {contract.adjustmentPeriod && (
                <div>
                  <p className="text-xs text-slate-500 mb-0.5">
                    {t('adjustmentPeriod')}
                  </p>
                  <p className="text-sm font-semibold text-slate-900">
                    {tContracts(`adjustmentPeriods.${contract.adjustmentPeriod}`)}
                  </p>
                </div>
              )}
              {contract.customAdjustmentPct != null && (
                <div>
                  <p className="text-xs text-slate-500 mb-0.5">
                    {t('customPercentage')}
                  </p>
                  <p className="text-sm font-semibold text-slate-900">
                    {contract.customAdjustmentPct}%
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Vencimiento: fin pactado y real, seguimiento, prórroga de palabra y renovación */}
          <ContractExpiration contract={contract} onChanged={fetchContract} />

          {/* Depósito en garantía y liquidación de egreso */}
          <ContractDeposit
            contractId={contract.id}
            status={contract.status}
            rentCurrency={contractCurrency ?? 'ARS'}
            lessors={lessors}
          />

          {/* Reglas vigentes y acuerdos */}
          <ContractRules contractId={contract.id} currency={contractCurrency} />

          {/* Punitorios devengados y su condonación */}
          <ContractPenalties contractId={contract.id} currency={contractCurrency} />

          {/* Impuestos y servicios: quién paga cada uno */}
          {(contract.propertyId ?? contract.property?.id) && (
            <ContractChargeRules
              contractId={contract.id}
              propertyId={(contract.propertyId ?? contract.property?.id) as string}
              contractStatus={contract.status}
              currency={contractCurrency}
            />
          )}

          {/* Cargos pendientes del centro de carga */}
          <ContractPendingCharges contractId={contract.id} />

          {/* Cobranza: el caso abierto por mora, si hay uno */}
          <ContractCollection contractId={contract.id} />

          {/* Honorarios del contrato: alta, renovaciones y su cobro */}
          <ContractFees contractId={contract.id} />

          {/* Guarantees section */}
          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {t('guarantees')}
            </h2>
            {(contract.guarantees || []).length === 0 ? (
              <p className="text-sm text-slate-400 italic">{t('noGuarantees')}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(contract.guarantees || []).map((g) => (
                  <EntityCard key={g.id}>
                    <EntityCard.Cover
                      seed={g.id}
                      icon="contracts"
                      band
                      topLeft={<GuaranteeBadge type={g.type} endDate={g.endDate} />}
                    />
                    <EntityCard.Body>
                      {g.description && <EntityCard.Subtitle>{g.description}</EntityCard.Subtitle>}
                      <EntityCard.Meta
                        items={[
                          ...(g.issuer ? [{ icon: 'building' as const, label: g.issuer }] : []),
                          ...(g.policyNumber
                            ? [{ icon: 'contracts' as const, label: g.policyNumber }]
                            : []),
                        ]}
                      />
                    </EntityCard.Body>
                    {g.amount != null && (
                      <EntityCard.Footer>
                        <EntityCard.Amount value={formatMoneyFixed(g.amount, g.currency || contractCurrency)} />
                      </EntityCard.Footer>
                    )}
                  </EntityCard>
                ))}
              </div>
            )}
          </div>

          {/* Adjustment timeline */}
          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              {t('adjustmentHistory')}
            </h2>
            <AdjustmentTimeline
              adjustments={contract.adjustments || []}
              schedules={contract.schedules || []}
              currency={contractCurrency}
            />
          </div>

          {/* Commission configuration */}
          {isAdmin && <CommissionConfig contractId={contract.id} />}

          {/* Resumen de gestión al cierre — lectura de Admin y Gerencia */}
          {/* Al cerrar el contrato: lo pendiente de la corrección de un provisorio, con sus acciones. */}
          {['Rescindido', 'Vencido', 'Archivado'].includes(contract.status) && (
            <RentDifferences contractId={contract.id} currency={contractCurrency} pendingOnly />
          )}
          {isAdmin && <ClosureSummary contractId={contract.id} />}

          {/* Metadata */}
          <div className="text-xs text-slate-400 flex gap-4">
            <span>
              {t('createdAt')}: {formatLocalDate(contract.createdAt, 'long')}
            </span>
            <span>
              {t('updatedAt')}: {formatLocalDate(contract.updatedAt, 'long')}
            </span>
          </div>
        </>
      )}

      {/* ── Tab: Ajustes ── */}
      {activeTab === 'ajustes' && (
        <ContractAdjustmentsTab
          contractId={contract.id}
          contractStatus={contract.status}
          adjustments={contract.adjustments || []}
          currency={contractCurrency}
          canAdminister={isAdmin}
          applying={actionLoading === 'apply'}
          onApply={(adjId) => void handleApplyAdjustment(adjId)}
        />
      )}

      {/* Rescindir: fecha, motivo y qué pasa con cada liquidación antes de confirmar */}
      {terminating && (
        <TerminateDialog
          contractId={contract.id}
          startDate={contract.startDate}
          currency={contractCurrency}
          actualEndDate={contract.actualEndDate}
          onClose={() => setTerminating(false)}
          onSaved={() => {
            setActionSuccess(t('terminateSuccess'));
            void fetchContract();
          }}
        />
      )}

      {/* Confirmación de activar, dentro de la página */}
      <Dialog
        open={confirming !== ''}
        onClose={() => setConfirming('')}
        size="sm"
        busy={actionLoading === 'activate'}
      >
        <DialogHeader>
          <h2 className="text-base font-semibold text-slate-900">
            {t('activateConfirmTitle')}
          </h2>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm text-slate-600">
            {t(contract.contractType === 'Alquiler' ? 'activateConfirmBodyRental' : 'activateConfirmBody')}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button
            ref={cancelConfirmRef}
            variant="secondary"
            onClick={() => setConfirming('')}
            disabled={actionLoading !== ''}
          >
            {tCommon('cancel')}
          </Button>
          <Button variant="primary" onClick={() => void handleActivate()} disabled={actionLoading === 'activate'}>
            {actionLoading === 'activate' && <Spinner className="w-4 h-4 text-white" />}
            {t('activateConfirm')}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Generate Document Modal */}
      <GenerateDocumentModal
        open={generateDocOpen}
        contractId={contract.id}
        onClose={() => setGenerateDocOpen(false)}
      />
    </div>
  );
}
