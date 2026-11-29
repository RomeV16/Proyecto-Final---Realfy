'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { VOUCHER_TYPES } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import type { ArcaIssuerDTO } from '@/lib/schemas/invoices';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useConfirm } from '@/components/ui/confirm-dialog';

/** Una emisión sin resolver (`GET /invoices/emission-attempts`). */
export interface EmissionAttemptDTO {
  id: string;
  issuerId: string;
  puntoDeVenta: number;
  cbteTipo: number;
  environment: 'simulado' | 'homologacion' | 'produccion';
  numero: number | null;
  status: 'EnCurso' | 'SinGuardar';
  cae: string | null;
  impTotal: string;
  lastError: string | null;
}

interface SyncResult {
  recovered: number;
  external: number;
  remaining: number;
  arcaLast: number;
}

interface RetryResult {
  outcome: 'authorized' | 'released' | 'pending' | 'failed';
  reason?: string;
}

const ACTION_KEYS = {
  close: { key: 'close', done: 'closed' },
  'save-without-reference': { key: 'saveWithoutReference', done: 'savedWithoutReference' },
  release: { key: 'release', done: 'released' },
} as const;

export function EmissionRecoverySection({ issuers }: { issuers: ArcaIssuerDTO[] }) {
  const t = useTranslations('invoices.fiscal.recovery');
  const confirm = useConfirm();
  const [items, setItems] = useState<EmissionAttemptDTO[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [retrying, setRetrying] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [acting, setActing] = useState<string | null>(null);
  const [issuerId, setIssuerId] = useState('');
  const [ptoVta, setPtoVta] = useState('1');
  const [cbteTipo, setCbteTipo] = useState('11');
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setItems(await apiClient<EmissionAttemptDTO[]>('/invoices/emission-attempts'));
    } catch (err) {
      setLoadError(err);
      setItems((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRetry(item: EmissionAttemptDTO) {
    if (retrying) return;
    setRetrying(item.id);
    setActionError(null);
    setNotice('');
    try {
      const res = await apiClient<RetryResult>(`/invoices/emission-attempts/${item.id}/retry`, { method: 'POST' });
      setNotice(t(`outcome.${res.outcome}`, { reason: res.reason ?? '' }));
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setRetrying(null);
    }
  }

  const validReason = reason.trim().length >= 5;

  /** Cerrar un simulado, liberar uno verificado en ARCA o guardar uno autorizado sin la referencia perdida: con motivo y confirmación. */
  async function handleAdminAction(item: EmissionAttemptDTO, action: 'close' | 'save-without-reference' | 'release') {
    if (acting || !validReason) return;
    const accepted = await confirm({
      title: t(`${ACTION_KEYS[action].key}Title`),
      body: t(`${ACTION_KEYS[action].key}Body`),
      confirmLabel: t(`${ACTION_KEYS[action].key}Confirm`),
      tone: 'danger',
    });
    if (!accepted) return;
    setActing(item.id);
    setActionError(null);
    setNotice('');
    try {
      await apiClient(`/invoices/emission-attempts/${item.id}/${action}`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
      setNotice(t(ACTION_KEYS[action].done));
      setReason('');
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setActing(null);
    }
  }

  const pdvNumber = Number(ptoVta);
  const validSync = issuerId !== '' && Number.isInteger(pdvNumber) && pdvNumber >= 1 && pdvNumber <= 99999;

  async function handleSync() {
    if (!validSync || syncing) return;
    const accepted = await confirm({
      title: t('sync.confirmTitle'),
      body: t('sync.confirmBody', { pdv: pdvNumber, type: cbteTipo }),
      confirmLabel: t('sync.confirmLabel'),
      tone: 'danger',
    });
    if (!accepted) return;
    setSyncing(true);
    setActionError(null);
    setNotice('');
    try {
      const res = await apiClient<SyncResult>('/invoices/numbering/sync', {
        method: 'POST',
        body: JSON.stringify({ issuerId, ptoVta: pdvNumber, cbteTipo: Number(cbteTipo), confirm: true }),
      });
      setNotice(t('sync.result', res as unknown as Record<string, number>));
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h2>
          <p className="text-sm text-slate-500 mt-0.5">{t('sectionSubtitle')}</p>
        </div>

        {notice && (
          <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm" role="status">{notice}</div>
        )}
        {actionError !== null && <ErrorNotice error={actionError} />}
        {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}

        {items !== null && items.length > 0 && (
          <div>
            <label htmlFor="attemptReason" className="block text-xs font-medium text-slate-500 mb-1">{t('reason')}</label>
            <input
              id="attemptReason"
              type="text"
              value={reason}
              maxLength={300}
              placeholder={t('reasonPlaceholder')}
              onChange={(e) => setReason(e.target.value)}
              className="w-full max-w-md rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            />
          </div>
        )}

        {items === null ? (
          <div className="h-10 rounded-lg bg-slate-100 animate-pulse" role="status" aria-busy="true" aria-label={t('loading')} />
        ) : items.length === 0 ? (
          loadError === null && <div className="text-center py-6 text-slate-400 text-sm">{t('empty')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border border-slate-100">
                  <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.number')}</th>
                  <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.environment')}</th>
                  <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.status')}</th>
                  <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.total')}</th>
                  <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.detail')}</th>
                  <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-3 font-mono text-slate-800">
                      {item.numero === null
                        ? t('numberPending')
                        : `${String(item.puntoDeVenta).padStart(4, '0')}-${String(item.numero).padStart(8, '0')}`}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{item.environment}</td>
                    <td className="px-3 py-3 text-slate-700">{t(`status.${item.status}`)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700">{item.impTotal}</td>
                    <td className="px-3 py-3 text-xs text-slate-500">{item.lastError ?? ''}</td>
                    <td className="px-3 py-3 text-right space-x-3">
                      <button
                        type="button"
                        onClick={() => void handleRetry(item)}
                        disabled={retrying !== null}
                        className="text-xs font-medium text-brand-600 hover:text-brand-700 disabled:opacity-50"
                      >
                        {retrying === item.id ? t('retrying') : t('retry')}
                      </button>
                      {item.status !== 'SinGuardar' && (
                      <button
                        type="button"
                        onClick={() => void handleAdminAction(item, 'release')}
                        disabled={acting !== null || !validReason}
                        className="text-xs font-medium text-slate-600 hover:text-slate-800 disabled:opacity-50"
                      >
                        {t('release')}
                      </button>
                      )}
                      {item.environment === 'simulado' && (
                        <button
                          type="button"
                          onClick={() => void handleAdminAction(item, 'close')}
                          disabled={acting !== null || !validReason}
                          className="text-xs font-medium text-slate-600 hover:text-slate-800 disabled:opacity-50"
                        >
                          {t('close')}
                        </button>
                      )}
                      {item.status === 'SinGuardar' && (
                        <button
                          type="button"
                          onClick={() => void handleAdminAction(item, 'save-without-reference')}
                          disabled={acting !== null || !validReason}
                          className="text-xs font-medium text-slate-600 hover:text-slate-800 disabled:opacity-50"
                        >
                          {t('saveWithoutReference')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('sync.title')}</h2>
          <p className="text-sm text-slate-500 mt-0.5">{t('sync.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="syncIssuer" className="block text-xs font-medium text-slate-500 mb-1">{t('sync.issuer')}</label>
            <select
              id="syncIssuer"
              value={issuerId}
              onChange={(e) => setIssuerId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">{t('sync.issuerPlaceholder')}</option>
              {issuers.map((iss) => (
                <option key={iss.id} value={iss.id}>
                  {iss.businessName} ({iss.cuit})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="syncPdv" className="block text-xs font-medium text-slate-500 mb-1">{t('sync.pdv')}</label>
            <input
              id="syncPdv"
              type="number"
              min={1}
              max={99999}
              value={ptoVta}
              onChange={(e) => setPtoVta(e.target.value)}
              className="w-28 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="syncType" className="block text-xs font-medium text-slate-500 mb-1">{t('sync.type')}</label>
            <select
              id="syncType"
              value={cbteTipo}
              onChange={(e) => setCbteTipo(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              {VOUCHER_TYPES.map((v) => (
                <option key={v.cbteTipo} value={v.cbteTipo}>
                  {t(`sync.kind.${v.kind}`)} {v.letra}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={!validSync || syncing}
            className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {syncing ? t('sync.running') : t('sync.action')}
          </button>
        </div>
      </div>
    </div>
  );
}
