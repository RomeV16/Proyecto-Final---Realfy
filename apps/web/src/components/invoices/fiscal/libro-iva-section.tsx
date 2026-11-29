'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { downloadFile } from '@/lib/download';
import { localToday } from '@/lib/invoices';
import type { LibroIvaDTO } from '@/lib/schemas/invoices';
import { formatDateTime } from '@/lib/format';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useConfirm } from '@/components/ui/confirm-dialog';

/** Mes anterior a hoy (`AAAA-MM`): el libro que se pide normalmente. */
export function previousMonth(today = localToday()): string {
  const [y, m] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

interface Props {
  /** Período al que lleva el aviso del libro generado, para destacarlo en el listado. */
  highlightPeriod?: string | null;
  /** Marcar un libro como presentado es solo del Admin, como en la API. */
  canPresent?: boolean;
}

export function LibroIvaSection({ highlightPeriod, canPresent = false }: Props) {
  const t = useTranslations('invoices.fiscal.libroIva');
  const confirm = useConfirm();
  const [items, setItems] = useState<LibroIvaDTO[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [period, setPeriod] = useState(() => highlightPeriod ?? previousMonth());
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [presenting, setPresenting] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setItems(await apiClient<LibroIvaDTO[]>('/invoices/libro-iva'));
    } catch (err) {
      setLoadError(err);
      setItems((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const validPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && period <= localToday().slice(0, 7);
  const ofPeriod = items?.filter((i) => i.period === period) ?? [];
  const exists = ofPeriod.length > 0;
  // La versión más nueva de cada emisor decide si el período ya se presentó.
  const latestByIssuer = new Map<string, LibroIvaDTO>();
  for (const item of ofPeriod) {
    const key = `${item.issuerId ?? ''}:${item.environment}`;
    const current = latestByIssuer.get(key);
    if (!current || item.version > current.version) latestByIssuer.set(key, item);
  }
  const presented = [...latestByIssuer.values()].some((i) => i.presentedAt);

  async function handleGenerate() {
    if (!validPeriod || generating) return;
    if (exists) {
      const accepted = await confirm({
        title: presented ? t('regeneratePresentedTitle') : t('regenerateTitle'),
        body: presented ? t('regeneratePresentedBody', { period }) : t('regenerateBody', { period }),
        confirmLabel: presented ? t('regeneratePresentedConfirm') : t('regenerateConfirm'),
        tone: presented ? 'danger' : 'default',
      });
      if (!accepted) return;
    }
    setGenerating(true);
    setActionError(null);
    setNotice('');
    try {
      await apiClient('/invoices/libro-iva/generate', {
        method: 'POST',
        body: JSON.stringify({ period, ...(presented ? { confirmPresented: true } : {}) }),
      });
      setNotice(t(exists ? 'regenerated' : 'generated', { period }));
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setGenerating(false);
    }
  }

  async function handleDownload(item: LibroIvaDTO) {
    if (downloading) return;
    setDownloading(item.id);
    setActionError(null);
    try {
      // Por la API, con la sesión: el almacenamiento no entrega enlaces directos.
      await downloadFile(`/invoices/libro-iva/${item.id}/download`, item.fileName, { preferServerName: true });
    } catch (err) {
      setActionError(err);
    } finally {
      setDownloading(null);
    }
  }

  async function handlePresent(item: LibroIvaDTO) {
    if (presenting) return;
    const accepted = await confirm({
      title: t('presentTitle'),
      body: t('presentBody', { period: item.period, version: item.version }),
      confirmLabel: t('presentConfirm'),
    });
    if (!accepted) return;
    setPresenting(item.id);
    setActionError(null);
    setNotice('');
    try {
      await apiClient(`/invoices/libro-iva/${item.id}/present`, { method: 'POST' });
      setNotice(t('presentedNotice', { period: item.period }));
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setPresenting(null);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('sectionSubtitle')}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="libroIvaPeriod" className="block text-xs font-medium text-slate-500 mb-1">{t('period')}</label>
          <input
            id="libroIvaPeriod"
            type="month"
            value={period}
            max={localToday().slice(0, 7)}
            onChange={(e) => setPeriod(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={!validPeriod || generating}
          className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {generating ? t('generating') : exists ? t('regenerate') : t('generate')}
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm" role="status">{notice}</div>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}
      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}

      {items === null ? (
        <div className="space-y-2" role="status" aria-busy="true" aria-label={t('loading')}>
          <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
          <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
        </div>
      ) : items.length === 0 ? (
        loadError === null && <div className="text-center py-8 text-slate-400 text-sm">{t('empty')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border border-slate-100">
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.period')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.issuer')}</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.version')}</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.rows')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.generatedAt')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.status')}</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id} className={item.period === highlightPeriod ? 'bg-brand-50/50' : undefined}>
                  <td className="px-3 py-3 font-mono text-slate-800">{item.period}</td>
                  <td className="px-3 py-3 text-slate-700">
                    {item.issuerName ?? t('allIssuers')}
                    {item.issuerCuit && <span className="block text-xs text-slate-400 font-mono">{item.issuerCuit}</span>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-700">v{item.version}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-slate-700">{item.rowCount}</td>
                  <td className="px-3 py-3 text-slate-500 text-xs">{formatDateTime(item.generatedAt)}</td>
                  <td className="px-3 py-3 space-x-1">
                    {item.legacy && (
                      <span className="inline-flex rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-xs font-medium px-2 py-0.5">{t('legacyBook')}</span>
                    )}
                    {item.environment !== 'produccion' && !item.legacy && (
                      <span className="inline-flex rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-medium px-2 py-0.5">{t('testBook')}</span>
                    )}
                    {item.presentedAt && (
                      <span className="inline-flex rounded-full bg-green-50 border border-green-200 text-green-700 text-xs font-medium px-2 py-0.5">{t('presented')}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right space-x-3">
                    <button
                      type="button"
                      onClick={() => void handleDownload(item)}
                      disabled={downloading !== null}
                      className="text-xs font-medium text-brand-600 hover:text-brand-700 disabled:opacity-50"
                    >
                      {downloading === item.id ? t('downloading') : t('download')}
                    </button>
                    {canPresent && !item.presentedAt && item.environment === 'produccion' && !item.legacy && (
                      <button
                        type="button"
                        onClick={() => void handlePresent(item)}
                        disabled={presenting !== null}
                        className="text-xs font-medium text-slate-600 hover:text-slate-800 disabled:opacity-50"
                      >
                        {presenting === item.id ? t('presenting') : t('present')}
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
  );
}
