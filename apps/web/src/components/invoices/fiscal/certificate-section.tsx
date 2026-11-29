'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { ArcaCertificateDTO } from '@/lib/schemas/invoices';
import type { BillingEnvironmentDTO } from '@/lib/invoices';
import { formatLocalDate } from '@/lib/format';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useConfirm } from '@/components/ui/confirm-dialog';

/* ── Helpers ── */

function daysUntil(isoDate: string): number {
  const diff = new Date(isoDate).getTime() - Date.now();
  return Math.floor(diff / 86_400_000);
}

function CertExpiryBadge({ notAfter }: { notAfter: string }) {
  const t = useTranslations('invoices.fiscal.cert');
  const days = daysUntil(notAfter);
  if (days > 60) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 border border-green-200 text-green-700 text-xs font-medium px-2.5 py-0.5">
        {t('daysLeft', { days })}
      </span>
    );
  }
  if (days >= 30) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-medium px-2.5 py-0.5">
        {t('daysLeft', { days })}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-2.5 py-0.5">
      {days < 0 ? t('expired') : t('daysLeft', { days })}
    </span>
  );
}

/** Formato mínimo del PEM antes de mandarlo; la API valida el resto (clave, vigencia, CUIT). */
export function validatePem(pem: string, type: 'cert' | 'key'): 'certPemInvalid' | 'keyPemInvalid' | null {
  if (type === 'cert' && !pem.includes('-----BEGIN CERTIFICATE-----')) return 'certPemInvalid';
  if (type === 'key' && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem)) return 'keyPemInvalid';
  return null;
}

/* ── Props ── */

interface CertificateSectionProps {
  cert: ArcaCertificateDTO | null;
  /** Ambiente de facturación que informa la API (si es simulado). */
  environment: BillingEnvironmentDTO | null;
  onRefresh: () => void;
}

/* ── Upload / replace form ── */

interface UploadFormProps {
  /** `replace`: ya hay un certificado y el nuevo lo reemplaza. */
  mode: 'upload' | 'replace';
  defaultProduction: boolean;
  onSuccess: (cert: ArcaCertificateDTO) => void;
  onCancel?: () => void;
}

function UploadForm({ mode, defaultProduction, onSuccess, onCancel }: UploadFormProps) {
  const t = useTranslations('invoices.fiscal.cert');
  const tCommon = useTranslations('common');
  const confirm = useConfirm();
  const [certPem, setCertPem] = useState('');
  const [keyPem, setKeyPem] = useState('');
  const [certFile, setCertFile] = useState('');
  const [keyFile, setKeyFile] = useState('');
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [isProduction, setIsProduction] = useState(defaultProduction);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<{ cert?: string; key?: string }>({});

  function readFile(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('File read error'));
      reader.readAsText(file);
    });
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>, setter: (v: string) => void) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setter(await readFile(file));
    } catch (err) {
      setError(err);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const finalCert = inputMode === 'file' ? certFile : certPem;
    const finalKey = inputMode === 'file' ? keyFile : keyPem;

    const errs: { cert?: string; key?: string } = {};
    const certErr = validatePem(finalCert, 'cert');
    const keyErr = validatePem(finalKey, 'key');
    if (certErr) errs.cert = t(certErr);
    if (keyErr) errs.key = t(keyErr);
    if (Object.keys(errs).length > 0) { setFieldErrors(errs); return; }
    setFieldErrors({});

    // Producción es a propósito: los comprobantes son reales y fiscalmente válidos.
    if (mode === 'upload' && isProduction) {
      const accepted = await confirm({
        title: t('productionConfirmTitle'),
        body: t('productionConfirmBody'),
        confirmLabel: t('productionConfirmAction'),
        tone: 'danger',
      });
      if (!accepted) return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const saved = await apiClient<ArcaCertificateDTO>('/invoices/certificate', {
        method: 'POST',
        body: JSON.stringify({
          certPem: finalCert,
          keyPem: finalKey,
          // Reemplazar conserva el ambiente del certificado: solo la primera subida lo elige.
          ...(mode === 'upload' ? { isProduction } : {}),
          ...(mode === 'upload' && isProduction ? { confirmProduction: true } : {}),
        }),
      });
      onSuccess(saved);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  const tab = (active: boolean) =>
    `flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${active ? 'bg-brand-500 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'}`;
  const area =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 resize-y';
  const fileInput =
    'block w-full text-sm text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-medium file:text-slate-600 file:bg-white hover:file:bg-slate-50 file:cursor-pointer';

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6" aria-label={mode === 'replace' ? t('replaceTitle') : t('upload')}>
      {mode === 'upload' ? (
        <div className="flex flex-col items-center justify-center py-8 text-center bg-slate-50 rounded-xl border-2 border-dashed border-slate-200">
          <p className="text-sm font-medium text-slate-700">{t('emptyTitle')}</p>
          <p className="text-xs text-slate-500 mt-1 max-w-xs">{t('emptySubtitle')}</p>
        </div>
      ) : (
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{t('replaceTitle')}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{t('replaceHint')}</p>
        </div>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={() => setInputMode('file')} className={tab(inputMode === 'file')}>{t('modeFile')}</button>
        <button type="button" onClick={() => setInputMode('paste')} className={tab(inputMode === 'paste')}>{t('modePaste')}</button>
      </div>

      {inputMode === 'file' ? (
        <div className="space-y-4">
          <div>
            <label htmlFor="certFile" className="block text-xs font-medium text-slate-500 mb-1">{t('certLabel')} (.crt / .pem / .cer)</label>
            <input id="certFile" type="file" accept=".crt,.pem,.cer" onChange={(e) => void handleFileChange(e, setCertFile)} className={fileInput} />
            {certFile && <p className="text-xs text-emerald-600 mt-1">{t('fileLoaded')}</p>}
            {fieldErrors.cert && <p className="text-xs text-red-600 mt-1" role="alert">{fieldErrors.cert}</p>}
          </div>
          <div>
            <label htmlFor="keyFile" className="block text-xs font-medium text-slate-500 mb-1">{t('keyLabel')} (.key / .pem)</label>
            <input id="keyFile" type="file" accept=".key,.pem" onChange={(e) => void handleFileChange(e, setKeyFile)} className={fileInput} />
            {keyFile && <p className="text-xs text-emerald-600 mt-1">{t('fileLoaded')}</p>}
            {fieldErrors.key && <p className="text-xs text-red-600 mt-1" role="alert">{fieldErrors.key}</p>}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label htmlFor="certPem" className="block text-xs font-medium text-slate-500 mb-1">{t('certLabel')} (PEM)</label>
            <textarea id="certPem" value={certPem} onChange={(e) => setCertPem(e.target.value)} rows={6} placeholder={'-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----'} className={area} />
            {fieldErrors.cert && <p className="text-xs text-red-600 mt-1" role="alert">{fieldErrors.cert}</p>}
          </div>
          <div>
            <label htmlFor="keyPem" className="block text-xs font-medium text-slate-500 mb-1">{t('keyLabel')} (PEM)</label>
            <textarea id="keyPem" value={keyPem} onChange={(e) => setKeyPem(e.target.value)} rows={6} placeholder={'-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----'} className={area} />
            {fieldErrors.key && <p className="text-xs text-red-600 mt-1" role="alert">{fieldErrors.key}</p>}
          </div>
        </div>
      )}

      {mode === 'replace' ? (
        <p className="text-xs text-slate-500">{t('replaceKeepsEnvironment', { environment: defaultProduction ? t('production') : t('sandbox') })}</p>
      ) : (
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-slate-500">{t('environment')}</legend>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="radio" name="cert-environment" checked={!isProduction} onChange={() => setIsProduction(false)} className="mt-1" />
          <span>
            <span className="font-medium">{t('sandbox')}</span>
            <span className="block text-xs text-slate-500">{t('sandboxHint')}</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="radio" name="cert-environment" checked={isProduction} onChange={() => setIsProduction(true)} className="mt-1" />
          <span>
            <span className="font-medium">{t('production')}</span>
            <span className="block text-xs text-slate-500">{t('productionHint')}</span>
          </span>
        </label>
      </fieldset>
      )}

      {error !== null && <ErrorNotice error={error} fallback={t('uploadError')} />}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? t('uploading') : mode === 'replace' ? t('replaceAction') : t('upload')}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            {tCommon('cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

/* ── Main section ── */

export function CertificateSection({ cert, environment, onRefresh }: CertificateSectionProps) {
  const t = useTranslations('invoices.fiscal.cert');
  const confirm = useConfirm();
  // Un certificado cuya clave no se puede leer no sirve para nada: se abre directo el formulario de reemplazo.
  const unreadable = cert !== null && cert.keyReadable === false;
  const [replacing, setReplacing] = useState(unreadable);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const simulated = environment?.simulated ?? false;

  function handleSaved(saved: ArcaCertificateDTO, replaced: boolean) {
    setReplacing(false);
    setNotice(t(replaced ? 'replaced' : 'uploaded', { date: formatLocalDate(saved.notAfter, 'long') }));
    onRefresh();
  }

  /** Cambia el ambiente con una acción explícita y una confirmación que dice qué implica. */
  async function handleChangeEnvironment() {
    if (!cert || saving) return;
    const toProduction = !cert.isProduction;
    const accepted = await confirm({
      title: toProduction ? t('toProductionTitle') : t('toSandboxTitle'),
      body: (
        <div className="space-y-2">
          <p>{toProduction ? t('toProductionBody') : t('toSandboxBody')}</p>
          {simulated && <p className="font-medium">{t('simulatedChangeNote')}</p>}
        </div>
      ),
      confirmLabel: toProduction ? t('toProductionAction') : t('toSandboxAction'),
      tone: toProduction ? 'danger' : 'default',
    });
    if (!accepted) return;
    setSaving(true);
    setError(null);
    setNotice('');
    try {
      await apiClient('/invoices/certificate/environment', {
        method: 'PATCH',
        body: JSON.stringify({ isProduction: toProduction, ...(toProduction ? { confirmProduction: true } : {}) }),
      });
      setNotice(t(toProduction ? 'environmentToProduction' : 'environmentToSandbox'));
      onRefresh();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{t('sectionTitle')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('sectionSubtitle')}</p>
      </div>

      {simulated && (
        <div role="note" className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
          {t('simulatedNote')}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-green-700 text-sm" role="status">{notice}</div>
      )}
      {unreadable && (
        <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm space-y-1">
          <p className="font-medium">{t('keyUnreadableTitle')}</p>
          <p>{t('keyUnreadableBody')}</p>
        </div>
      )}

      {!cert ? (
        <UploadForm mode="upload" defaultProduction={false} onSuccess={(saved) => handleSaved(saved, false)} />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-slate-500">{t('commonName')}</p>
              <p className="text-sm font-medium text-slate-900 font-mono">{cert.commonName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{t('notBefore')}</p>
              <p className="text-sm text-slate-700">{formatLocalDate(cert.notBefore, 'long')}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{t('notAfter')}</p>
              <div className="flex items-center gap-2">
                <p className="text-sm text-slate-700">{formatLocalDate(cert.notAfter, 'long')}</p>
                <CertExpiryBadge notAfter={cert.notAfter} />
              </div>
            </div>
            <div>
              <p className="text-xs text-slate-500">{t('environment')}</p>
              <span className={`inline-flex items-center gap-1 rounded-full text-xs font-medium px-2.5 py-0.5 ${cert.isProduction ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}`}>
                {cert.isProduction ? t('production') : t('sandbox')}
              </span>
            </div>
          </div>

          {error !== null && <ErrorNotice error={error} />}

          <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => void handleChangeEnvironment()}
              disabled={saving}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              {cert.isProduction ? t('changeToSandbox') : t('changeToProduction')}
            </button>
            <button
              type="button"
              onClick={() => { setReplacing((v) => !v); setNotice(''); }}
              aria-expanded={replacing}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors"
            >
              {t('renew')}
            </button>
          </div>

          {replacing && (
            <div className="pt-4 border-t border-slate-100">
              <UploadForm
                mode="replace"
                defaultProduction={cert.isProduction}
                onSuccess={(saved) => handleSaved(saved, true)}
                onCancel={() => setReplacing(false)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
