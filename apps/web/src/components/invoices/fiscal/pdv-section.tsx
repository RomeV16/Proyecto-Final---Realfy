'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { ArcaIssuerDTO, ArcaPdvDTO } from '@/lib/schemas/invoices';
import { formatDateTime } from '@/lib/format';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useConfirm } from '@/components/ui/confirm-dialog';

/* ── Add PdV modal ── */

interface AddPdvModalProps {
  open: boolean;
  issuerId: string;
  onClose: () => void;
  onSuccess: () => void;
}

/* El formulario se monta al abrir y se desmonta al terminar de cerrarse: cada apertura arranca vacía. */
function AddPdvModal({ open, issuerId, onClose, onSuccess }: AddPdvModalProps) {
  const [busy, setBusy] = useState(false);
  // El diálogo enfoca su primer control (el botón de cerrar); se empieza a escribir por el número.
  useEffect(() => {
    if (open) document.getElementById('pdvNumber')?.focus();
  }, [open]);
  return (
    <Dialog open={open} onClose={onClose} busy={busy} size="sm" className="max-sm:max-w-none">
      <AddPdvForm issuerId={issuerId} onClose={onClose} onSuccess={onSuccess} onBusyChange={setBusy} />
    </Dialog>
  );
}

function AddPdvForm({
  issuerId,
  onClose,
  onSuccess,
  onBusyChange,
}: Omit<AddPdvModalProps, 'open'> & { onBusyChange: (busy: boolean) => void }) {
  const t = useTranslations('invoices.fiscal.pdv');
  const tCommon = useTranslations('common');
  const [number, setNumber] = useState('');
  const [nombre, setNombre] = useState('');
  const [tipo, setTipo] = useState('');
  const [submitting, setSubmittingState] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [numberError, setNumberError] = useState('');

  function setSubmitting(value: boolean) {
    setSubmittingState(value);
    onBusyChange(value);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const num = parseInt(number, 10);
    if (!num || num < 1) { setNumberError(t('numberRequired')); return; }
    setNumberError('');
    setSubmitting(true);
    setError(null);
    try {
      await apiClient(`/invoices/issuers/${issuerId}/pdv`, {
        method: 'POST',
        body: JSON.stringify({ number: num, nombre: nombre || undefined, tipo: tipo || undefined }),
      });
      onSuccess();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <DialogHeader>
        <h2 className="text-base font-semibold text-slate-900">{t('addTitle')}</h2>
        <button type="button" onClick={onClose} aria-label={tCommon('close')} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div>
          <label htmlFor="pdvNumber" className="block text-xs font-medium text-slate-500 mb-1">{t('number')} *</label>
          <input
            id="pdvNumber"
            type="number"
            min={1}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        <div>
          <label htmlFor="pdvNombre" className="block text-xs font-medium text-slate-500 mb-1">{t('nombre')}</label>
          <input
            id="pdvNombre"
            type="text"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        <div>
          <label htmlFor="pdvTipo" className="block text-xs font-medium text-slate-500 mb-1">{t('tipo')}</label>
          <input
            id="pdvTipo"
            type="text"
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        {numberError && <p className="text-xs text-red-600" role="alert">{numberError}</p>}
        {error !== null && <ErrorNotice error={error} fallback={t('addError')} />}
      </DialogBody>
      <DialogFooter>
        <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors">
          {tCommon('cancel')}
        </button>
        <button type="submit" disabled={submitting} className="px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
          {submitting ? t('adding') : t('add')}
        </button>
      </DialogFooter>
    </form>
  );
}

/* ── Main section ── */

interface PdvSectionProps {
  issuer: ArcaIssuerDTO | null;
  onRefresh: () => void;
}


export function PdvSection({ issuer, onRefresh }: PdvSectionProps) {
  const t = useTranslations('invoices.fiscal.pdv');
  const [addOpen, setAddOpen] = useState(false);
  const [syncLoading, setSyncLoading] = useState(false);
  const tCommon = useTranslations('common');
  const confirm = useConfirm();
  const [syncStatus, setSyncStatus] = useState<'idle' | 'success'>('idle');
  const [actionError, setActionError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function handleSyncAfip() {
    if (!issuer) return;
    setSyncLoading(true);
    setSyncStatus('idle');
    setActionError(null);
    try {
      await apiClient(`/invoices/issuers/${issuer.id}/sync-pdv`, { method: 'POST' });
      setSyncStatus('success');
      onRefresh();
    } catch (err) {
      setActionError(err);
    } finally {
      setSyncLoading(false);
    }
  }

  /** Baja de un punto de venta: deja de ofrecerse al emitir; los comprobantes ya emitidos conservan su número. */
  async function handleRemove(pdv: ArcaPdvDTO) {
    const accepted = await confirm({
      title: t('removeTitle'),
      body: t('removeBody', { number: String(pdv.number).padStart(4, '0') }),
      confirmLabel: t('removeConfirm'),
      tone: 'danger',
    });
    if (!accepted) return;
    setRemoving(pdv.id);
    setActionError(null);
    setSyncStatus('idle');
    try {
      await apiClient(`/invoices/pdv/${pdv.id}`, { method: 'DELETE' });
      onRefresh();
    } catch (err) {
      setActionError(err);
    } finally {
      setRemoving(null);
    }
  }

  if (!issuer) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h2 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h2>
        <p className="text-sm text-slate-400 mt-4 text-center py-6">{t('selectIssuer')}</p>
      </div>
    );
  }

  const pdvList: ArcaPdvDTO[] = issuer.puntosDeVenta;

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{issuer.businessName} — {issuer.cuit}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void handleSyncAfip()}
            disabled={syncLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <svg className={`w-4 h-4 ${syncLoading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            {syncLoading ? t('syncing') : t('syncAfip')}
          </button>
          <button
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            {t('addManual')}
          </button>
        </div>
      </div>

      {syncStatus === 'success' && (
        <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm" role="status">{t('syncSuccess')}</div>
      )}
      {actionError !== null && <ErrorNotice error={actionError} fallback={t('syncError')} />}

      {pdvList.length === 0 ? (
        <div className="text-center py-8 text-slate-400 text-sm">{t('empty')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border border-slate-100">
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.number')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.nombre')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.tipo')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.bloqueado')}</th>
                <th className="text-left px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.lastSync')}</th>
                <th className="text-right px-3 py-2.5 font-medium text-slate-600 text-xs">{t('col.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pdvList.map((pdv) => (
                <tr key={pdv.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-3 py-3 font-mono text-slate-700">{String(pdv.number).padStart(4, '0')}</td>
                  <td className="px-3 py-3 text-slate-700">{pdv.nombre || '—'}</td>
                  <td className="px-3 py-3 text-slate-600">{pdv.tipo || '—'}</td>
                  <td className="px-3 py-3">
                    {pdv.bloqueado ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-medium">{t('blocked')}</span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 text-xs font-medium">{t('active')}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-slate-500 text-xs">{formatDateTime(pdv.lastSyncAt)}</td>
                  <td className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleRemove(pdv)}
                      disabled={removing !== null}
                      className="text-xs text-red-500 hover:text-red-700 disabled:opacity-50"
                    >
                      {t('remove')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AddPdvModal
        open={addOpen}
        issuerId={issuer.id}
        onClose={() => setAddOpen(false)}
        onSuccess={() => { setAddOpen(false); onRefresh(); }}
      />
    </div>
  );
}
