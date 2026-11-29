'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { addDays, loadCatalog, localToday, type CatalogItem } from '@/lib/invoices';
import type { ArcaIssuerDTO } from '@/lib/schemas/invoices';
import { voucherTypesForIssuer } from '@realfy/shared';
import { ErrorNotice } from '@/components/ui/error-notice';
import type { IssuerStepData } from './invoice-wizard-state';

/** Código de ARCA -> clave del nombre del comprobante, relativa a `invoices.typesLong`. */
const TIPO_KEYS: Record<number, string> = {
  1: 'FacturaA', 2: 'NotaDebitoA', 3: 'NotaCreditoA',
  6: 'FacturaB', 7: 'NotaDebitoB', 8: 'NotaCreditoB',
  11: 'FacturaC', 12: 'NotaDebitoC', 13: 'NotaCreditoC',
};

/** Código de concepto de ARCA -> clave del rótulo, relativa a `step1.conceptos`. */
const CONCEPTOS = [
  { id: 1, key: 'products' },
  { id: 2, key: 'services' },
  { id: 3, key: 'productsAndServices' },
] as const;

interface Props {
  value: IssuerStepData;
  onChange: (v: IssuerStepData) => void;
  onNext: () => void;
}

/** Cuántos días de diferencia con hoy acepta ARCA en la fecha del comprobante. */
export function cbteDateWindow(concepto: number): number {
  return concepto === 1 ? 5 : 10;
}

export function StepIssuer({ value, onChange, onNext }: Props) {
  const t = useTranslations('invoices.newInvoice.step1');
  const tFc = useTranslations('persons.fiscalConditions');
  const tTypes = useTranslations('invoices.typesLong');
  const tDelegation = useTranslations('invoices.fiscal.issuers.delegation');
  // En español se muestra la descripción oficial que manda ARCA; en inglés, la traducción por código.
  const preferArca = useLocale() === 'es';

  const [issuers, setIssuers] = useState<ArcaIssuerDTO[]>([]);
  const [tiposCbte, setTiposCbte] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [list, tipos] = await Promise.all([
          apiClient<ArcaIssuerDTO[]>('/invoices/issuers'),
          loadCatalog('tiposCbte'),
        ]);
        if (cancelled) return;
        const usable = list.filter((i) => i.isActive && i.delegationStatus === 'Active');
        setIssuers(usable);
        setTiposCbte(tipos);
        if (!value.issuerId && usable.length === 1) {
          onChange({ ...value, issuerId: usable[0].id, issuerFiscalCondition: usable[0].fiscalCondition });
        }
      } catch (err) {
        if (!cancelled) setLoadError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Se carga una sola vez al montar el paso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedIssuer = issuers.find((i) => i.id === value.issuerId);
  const pdvList = (selectedIssuer?.puntosDeVenta ?? []).filter((p) => !p.bloqueado);
  const allowedTipos = selectedIssuer ? voucherTypesForIssuer(selectedIssuer.fiscalCondition) : [];

  const arcaDesc = new Map(tiposCbte.map((c) => [c.id, c.desc]));
  const tipoLabel = (id: number) =>
    preferArca && arcaDesc.has(id) ? (arcaDesc.get(id) as string) : tTypes(TIPO_KEYS[id]);

  const today = localToday();
  const window = cbteDateWindow(value.concepto);
  const minDate = addDays(today, -window);
  const maxDate = addDays(today, window);
  const dateOk = value.cbteFch >= minDate && value.cbteFch <= maxDate;
  const isValid = Boolean(value.issuerId && value.ptoVta > 0 && value.cbteTipo > 0 && dateOk);

  function handleIssuerChange(id: string) {
    const issuer = issuers.find((i) => i.id === id);
    const onlyPdv = issuer?.puntosDeVenta.filter((p) => !p.bloqueado) ?? [];
    onChange({
      ...value,
      issuerId: id,
      ptoVta: onlyPdv.length === 1 ? onlyPdv[0].number : 0,
      cbteTipo: 0,
      issuerFiscalCondition: issuer?.fiscalCondition ?? '',
    });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-48" role="status" aria-busy="true">
        <div className="animate-spin w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (loadError) {
    return <ErrorNotice error={loadError} />;
  }

  const field =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-slate-400';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{t('title')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('subtitle')}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Issuer */}
        <div className="sm:col-span-2">
          <label htmlFor="issuerId" className="block text-xs font-medium text-slate-500 mb-1">{t('issuer')} *</label>
          {issuers.length === 0 ? (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm">
              {t('noIssuers')}
            </div>
          ) : (
            <select id="issuerId" value={value.issuerId} onChange={(e) => handleIssuerChange(e.target.value)} required className={field}>
              <option value="">{t('issuerPlaceholder')}</option>
              {issuers.map((iss) => (
                <option key={iss.id} value={iss.id}>
                  {iss.businessName}{iss.isSelf ? ` (${t('self')})` : ''} — {iss.cuit}
                </option>
              ))}
            </select>
          )}
          {selectedIssuer && (
            <p className="text-xs text-slate-400 mt-1">
              {tFc(selectedIssuer.fiscalCondition)} · {t('delegation', { status: tDelegation(selectedIssuer.delegationStatus) })}
            </p>
          )}
        </div>

        {/* PdV: el número es lo que usa la API */}
        <div>
          <label htmlFor="ptoVta" className="block text-xs font-medium text-slate-500 mb-1">{t('pdv')} *</label>
          <select
            id="ptoVta"
            value={value.ptoVta || ''}
            onChange={(e) => onChange({ ...value, ptoVta: Number(e.target.value) })}
            required
            disabled={!value.issuerId}
            className={field}
          >
            <option value="">{t('pdvPlaceholder')}</option>
            {pdvList.map((pdv) => (
              <option key={pdv.id} value={pdv.number}>
                {String(pdv.number).padStart(4, '0')}{pdv.nombre ? ` — ${pdv.nombre}` : ''}
              </option>
            ))}
          </select>
          {selectedIssuer && pdvList.length === 0 && (
            <p className="text-xs text-amber-700 mt-1" role="note">{t('noPdv')}</p>
          )}
        </div>

        {/* Tipo comprobante */}
        <div>
          <label htmlFor="cbteTipo" className="block text-xs font-medium text-slate-500 mb-1">{t('cbteTipo')} *</label>
          <select
            id="cbteTipo"
            value={value.cbteTipo || ''}
            onChange={(e) => onChange({ ...value, cbteTipo: Number(e.target.value) })}
            required
            disabled={!value.issuerId}
            className={field}
          >
            <option value="">{t('cbteTipoPlaceholder')}</option>
            {allowedTipos.map((id) => (
              <option key={id} value={id}>{tipoLabel(id)}</option>
            ))}
          </select>
        </div>

        {/* Concepto */}
        <div>
          <label htmlFor="concepto" className="block text-xs font-medium text-slate-500 mb-1">{t('concepto')}</label>
          <select
            id="concepto"
            value={value.concepto}
            onChange={(e) => onChange({ ...value, concepto: Number(e.target.value) as 1 | 2 | 3 })}
            className={field}
          >
            {CONCEPTOS.map((c) => (
              <option key={c.id} value={c.id}>{t(`conceptos.${c.key}`)}</option>
            ))}
          </select>
        </div>

        {/* Fecha comprobante: ARCA acepta hasta 5 días (productos) o 10 (servicios) de diferencia con hoy */}
        <div>
          <label htmlFor="cbteFch" className="block text-xs font-medium text-slate-500 mb-1">{t('cbteFch')}</label>
          <input
            id="cbteFch"
            type="date"
            value={value.cbteFch}
            min={minDate}
            max={maxDate}
            onChange={(e) => onChange({ ...value, cbteFch: e.target.value })}
            aria-invalid={!dateOk}
            className={field}
          />
          <p className={`text-xs mt-1 ${dateOk ? 'text-slate-400' : 'text-red-600'}`} role={dateOk ? undefined : 'alert'}>
            {t('cbteFchHint', { days: window })}
          </p>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onNext}
          disabled={!isValid}
          className="px-6 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('next')}
        </button>
      </div>
    </div>
  );
}
