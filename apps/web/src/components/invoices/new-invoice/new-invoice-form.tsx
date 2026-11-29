'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isDefiniteRejection } from '@/lib/idempotency';
import { apiClient } from '@/lib/api-client';
import { loadCatalog, localToday, monthBounds, type CatalogItem } from '@/lib/invoices';
import type { EmitResult, PreviewResult } from '@/lib/schemas/invoices';
import { requiresAssociatedVoucher, voucherTypeInfo } from '@realfy/shared';
import { formatMoneyFixed } from '@/lib/format';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { SimulatedNotice, TestingNotice, useBillingEnvironment } from '../arca-environment';
import { StepIssuer } from './step-issuer';
import { StepReceptor } from './step-receptor';
import { StepItems } from './step-items';
import { StepAdvanced } from './step-advanced';
import {
  amountsOf,
  buildInvoiceBody,
  tributosTotal,
  type AdvancedStepData,
  type IssuerStepData,
  type ItemsStepData,
  type ReceptorStepData,
} from './invoice-wizard-state';

/* ── UUID fallback without uuid pkg ── */

function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

/* ── Step indicator ── */

function StepIndicator({ current, labels }: { current: number; labels: string[] }) {
  return (
    <div className="flex items-center gap-2 mb-6">
      {labels.map((label, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <div className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold border-2 transition-colors ${
            idx < current
              ? 'bg-brand-500 border-brand-500 text-white'
              : idx === current
              ? 'bg-white border-brand-500 text-brand-600'
              : 'bg-white border-slate-200 text-slate-400'
          }`}>
            {idx < current ? (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
            ) : idx + 1}
          </div>
          <span className={`text-xs font-medium hidden sm:block ${idx === current ? 'text-slate-900' : 'text-slate-400'}`}>
            {label}
          </span>
          {idx < labels.length - 1 && (
            <div className={`w-8 h-px ${idx < current ? 'bg-brand-500' : 'bg-slate-200'}`} />
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Preview dialog ── */

interface PreviewView {
  puntoDeVenta: number;
  nextNumero: number;
  receptor: string;
  total: string;
  warnings: string[];
}

interface PreviewDialogProps {
  preview: PreviewView | null;
  onClose: () => void;
  onEmit: () => void;
  emitting: boolean;
  error: unknown;
}

function PreviewDialog({ preview, onClose, onEmit, emitting, error }: PreviewDialogProps) {
  const t = useTranslations('invoices.newInvoice.preview');

  return (
    <Dialog open={preview !== null} onClose={onClose} busy={emitting} size="sm" className="max-sm:max-w-none">
      {preview && (
        <>
          <DialogHeader>
            <h2 className="text-base font-semibold text-slate-900">{t('title')}</h2>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">{t('nextNumber')}</span>
              <span className="font-mono font-semibold text-slate-900">
                {String(preview.puntoDeVenta).padStart(4, '0')}-{String(preview.nextNumero).padStart(8, '0')}
              </span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">{t('receptor')}</span>
              <span className="text-slate-900">{preview.receptor}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">{t('total')}</span>
              <span className="font-semibold text-slate-900">{formatMoneyFixed(preview.total)}</span>
            </div>
            {preview.warnings.length > 0 && (
              <p className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-xs" role="note">
                {t('delegationPending')}
              </p>
            )}
            <div className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-xs">
              {t('noCaeYet')}
            </div>
            {error !== null && <ErrorNotice error={error} fallback={t('emitError')} />}
          </DialogBody>
          <DialogFooter>
            <button type="button" onClick={onClose} disabled={emitting} className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50">
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={onEmit}
              disabled={emitting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {emitting && (
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              )}
              {emitting ? t('emitting') : t('emit')}
            </button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}

/* ── Main component ── */

export function NewInvoiceForm() {
  const t = useTranslations('invoices.newInvoice');
  const router = useRouter();
  const searchParams = useSearchParams();
  const paymentId = searchParams.get('paymentId') ?? undefined;
  const environment = useBillingEnvironment();

  const [step, setStep] = useState(0);
  const [condicionIvaOptions, setCondicionIvaOptions] = useState<CatalogItem[]>([]);
  const [alicuotaOptions, setAlicuotaOptions] = useState<CatalogItem[]>([]);

  const [issuerData, setIssuerData] = useState<IssuerStepData>(() => ({
    issuerId: '',
    ptoVta: 0,
    cbteTipo: 0,
    concepto: 2,
    cbteFch: localToday(),
    issuerFiscalCondition: '',
  }));
  const [receptorData, setReceptorData] = useState<ReceptorStepData>({
    docTipo: 80,
    docNro: '',
    razonSocial: '',
    condicionIvaReceptorId: 0,
    domicilio: '',
  });
  const [itemsData, setItemsData] = useState<ItemsStepData>({
    items: [{ descripcion: '', cantidad: '1', precioUnitario: '0', alicuotaIvaId: 5 }],
    monId: 'PES',
    monCotiz: '1',
  });
  const [advancedData, setAdvancedData] = useState<AdvancedStepData>(() => {
    const { first, last } = monthBounds(localToday());
    return {
      periodoDesde: '',
      periodoHasta: '',
      fchServDesde: first,
      fchServHasta: last,
      fchVtoPago: last,
      tributos: [],
      opcionales: [],
      cbtesAsoc: [],
    };
  });

  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [emitting, setEmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // La misma clave en cada reintento: si la respuesta se pierde, la API devuelve el comprobante ya emitido. Una clave
  // nueva después de un rechazo definitivo o cuando el usuario cambia los datos de un pedido ya enviado.
  const [clientRequestId, setClientRequestId] = useState(() => generateId());
  const keyUsed = useRef(false);
  // La última vez no se supo cómo terminó: si el usuario cambia los datos, el comprobante anterior pudo haberse emitido.
  const unknownOutcome = useRef(false);
  const [staleNotice, setStaleNotice] = useState(false);
  const tShared = useTranslations('invoices');
  // Un segundo clic en el mismo instante (antes de que React deshabilite el botón) no emite otra vez.
  const emitLock = useRef(false);

  const info = voucherTypeInfo(issuerData.cbteTipo);
  const letra = info?.letra ?? 'C';
  const requiresAssoc = requiresAssociatedVoucher(issuerData.cbteTipo);

  // Catálogos de ARCA: si no se pueden leer, cada paso usa su lista fija.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [cond, alic] = await Promise.all([loadCatalog('condicionIvaReceptor'), loadCatalog('tiposIva')]);
      if (cancelled) return;
      setCondicionIvaOptions(cond);
      setAlicuotaOptions(alic);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Si viene de un cobro, se lo nombra en la descripción del primer renglón.
  useEffect(() => {
    if (paymentId) {
      setItemsData((prev) => ({
        ...prev,
        items: [{ ...prev.items[0], descripcion: t('paymentRef', { id: paymentId.slice(0, 8) }) }, ...prev.items.slice(1)],
      }));
    }
  }, [paymentId, t]);

  // Cambiar los datos después de intentar emitir es otro comprobante: otra clave.
  useEffect(() => {
    if (keyUsed.current) {
      keyUsed.current = false;
      setClientRequestId(generateId());
      if (unknownOutcome.current) {
        unknownOutcome.current = false;
        setStaleNotice(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issuerData, receptorData, itemsData, advancedData]);

  const state = { issuer: issuerData, receptor: receptorData, items: itemsData, advanced: advancedData, clientRequestId, paymentId };

  async function handlePreview() {
    setPreviewing(true);
    setError(null);
    try {
      const built = buildInvoiceBody(state);
      // La vista previa recibe el mismo cuerpo que la emisión.
      const res = await apiClient<PreviewResult>('/invoices/preview', {
        method: 'POST',
        body: JSON.stringify(built.body),
      });
      setPreview({
        puntoDeVenta: res.payload.puntoDeVenta,
        nextNumero: res.nextNumero,
        receptor: receptorData.razonSocial.trim(),
        total: amountsOf(state).impTotal,
        warnings: res.warnings,
      });
    } catch (err) {
      // La vista previa muestra el número que ARCA va a asignar: si falla, no se inventa uno.
      setError(err);
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  }

  async function handleEmit() {
    if (emitLock.current) return;
    emitLock.current = true;
    keyUsed.current = true;
    setEmitting(true);
    setError(null);
    try {
      const built = buildInvoiceBody(state);
      const res = await apiClient<EmitResult>(built.path, {
        method: 'POST',
        body: JSON.stringify(built.body),
      });
      setPreview(null);
      router.push(`/invoices/${res.id}`);
    } catch (err) {
      setError(err);
      emitLock.current = false;
      if (isDefiniteRejection(err)) {
        keyUsed.current = false;
        unknownOutcome.current = false;
        setClientRequestId(generateId());
      } else {
        unknownOutcome.current = true;
      }
    } finally {
      setEmitting(false);
    }
  }

  const stepLabels = [t('stepLabels.issuer'), t('stepLabels.receptor'), t('stepLabels.items'), t('stepLabels.advanced')];

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="text-sm text-slate-500 mt-1">{t('subtitle')}</p>
      </div>

      <SimulatedNotice environment={environment} />
      <TestingNotice environment={environment.environment} />
      {staleNotice && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {tShared('previousMayHaveBeenIssued')}
        </div>
      )}

      <div>
        <StepIndicator current={step} labels={stepLabels} />
      </div>

      {/* Error de la vista previa (el de la emisión se muestra dentro del diálogo) */}
      {error !== null && preview === null && <ErrorNotice error={error} fallback={t('emitError')} />}

      <div className="bg-white rounded-xl border border-slate-200 p-6">
        {step === 0 && (
          <StepIssuer value={issuerData} onChange={setIssuerData} onNext={() => setStep(1)} />
        )}
        {step === 1 && (
          <StepReceptor
            value={receptorData}
            onChange={setReceptorData}
            onNext={() => setStep(2)}
            onBack={() => setStep(0)}
            letra={letra}
            issuerId={issuerData.issuerId}
            condicionIvaOptions={condicionIvaOptions}
          />
        )}
        {step === 2 && (
          <StepItems
            value={itemsData}
            onChange={setItemsData}
            onNext={() => setStep(3)}
            onBack={() => setStep(1)}
            alicuotaOptions={alicuotaOptions}
            letra={letra}
            impTrib={tributosTotal(advancedData.tributos)}
          />
        )}
        {step === 3 && (
          <StepAdvanced
            value={advancedData}
            onChange={setAdvancedData}
            onBack={() => setStep(2)}
            onPreview={() => void handlePreview()}
            concepto={issuerData.concepto}
            cbteFch={issuerData.cbteFch}
            requiresAssoc={requiresAssoc}
            previewing={previewing}
          />
        )}
      </div>

      {previewing &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 animate-[overlay-in_0.18s_ease-out]" role="status" aria-busy="true">
            <div className="animate-spin w-8 h-8 border-2 border-white border-t-transparent rounded-full" />
          </div>,
          document.body,
        )}

      <PreviewDialog
        preview={preview}
        onClose={() => { setPreview(null); setError(null); }}
        onEmit={() => void handleEmit()}
        emitting={emitting}
        error={preview ? error : null}
      />
    </div>
  );
}
