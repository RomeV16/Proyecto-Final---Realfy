'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import type { CatalogItem } from '@/lib/invoices';
import type { PadronResult } from '@/lib/schemas/invoices';
import { receptorConditionIdsForLetra, type ComprobanteLetra } from '@realfy/shared';
import { normalizeDocNumber, type ReceptorStepData } from './invoice-wizard-state';

/** Tipos de documento de ARCA; `key` es la clave del rótulo en `step2.docTipos`. */
const DOC_TIPOS = [
  { id: 80, key: 'CUIT' },
  { id: 96, key: 'DNI' },
  { id: 99, key: 'ConsumidorFinal' },
] as const;

/** Condición del padrón (la de la plataforma) -> código de ARCA del receptor. */
const PADRON_CONDITION_TO_ID: Record<string, number> = {
  ResponsableInscripto: 1,
  Exento: 4,
  ConsumidorFinal: 5,
  Monotributista: 6,
  NoResponsable: 7,
};

/** Cómo tiene que verse el número según el tipo de documento (lo mismo que valida el esquema compartido). */
export function docNumberIsValid(docTipo: number, docNro: string): boolean {
  const digits = normalizeDocNumber(docTipo, docNro);
  if (docTipo === 99) return true;
  if (docTipo === 80 || docTipo === 86) return /^\d{11}$/.test(digits);
  if (docTipo === 96) return /^\d{7,8}$/.test(digits);
  return false;
}

interface Props {
  value: ReceptorStepData;
  onChange: (v: ReceptorStepData) => void;
  onNext: () => void;
  onBack: () => void;
  /** Letra del comprobante elegido: una factura A solo se emite a un CUIT con condición de responsable o monotributo. */
  letra: ComprobanteLetra;
  /** Emisor con el que se consulta el padrón. */
  issuerId: string;
  condicionIvaOptions: CatalogItem[];
}

export function StepReceptor({ value, onChange, onNext, onBack, letra, issuerId, condicionIvaOptions }: Props) {
  const t = useTranslations('invoices.newInvoice.step2');
  // En español se muestra la descripción oficial que manda ARCA; en inglés, la traducción por código.
  const preferArca = useLocale() === 'es';
  const [padronLoading, setPadronLoading] = useState(false);
  const [padronError, setPadronError] = useState('');

  const allowedIds = receptorConditionIdsForLetra(letra);
  const docTipos = letra === 'A' ? DOC_TIPOS.filter((d) => d.id === 80) : DOC_TIPOS;

  async function handlePadronLookup() {
    const cuit = normalizeDocNumber(value.docTipo, value.docNro);
    if (!cuit || value.docTipo !== 80) return;
    setPadronLoading(true);
    setPadronError('');
    try {
      const res = await apiClient<PadronResult | null>(`/invoices/padron/${cuit}?issuerId=${encodeURIComponent(issuerId)}`);
      if (!res) {
        setPadronError(t('padronNotFound'));
        return;
      }
      const conditionId = res.fiscalCondition ? PADRON_CONDITION_TO_ID[res.fiscalCondition] : undefined;
      onChange({
        ...value,
        razonSocial: res.businessName || value.razonSocial,
        domicilio: res.address || value.domicilio,
        condicionIvaReceptorId:
          conditionId !== undefined && allowedIds.includes(conditionId) ? conditionId : value.condicionIvaReceptorId,
      });
    } catch {
      setPadronError(t('padronError'));
    } finally {
      setPadronLoading(false);
    }
  }

  function handleDocTipo(docTipo: number) {
    onChange({ ...value, docTipo, docNro: docTipo === 99 ? '0' : docTipo === value.docTipo ? value.docNro : '' });
  }

  // Las opciones son las que ARCA informa para la letra; sin catálogo, la lista fija de códigos.
  const arcaDesc = new Map(condicionIvaOptions.map((c) => [c.id, c.desc]));
  const ivaOptions = (condicionIvaOptions.length > 0 ? condicionIvaOptions.map((c) => c.id) : allowedIds)
    .filter((id) => allowedIds.includes(id))
    .map((id) => ({ id, label: preferArca && arcaDesc.has(id) ? (arcaDesc.get(id) as string) : t(`condicionIvaOpciones.${id}`) }));

  const isValid =
    docNumberIsValid(value.docTipo, value.docNro) &&
    value.razonSocial.trim() !== '' &&
    allowedIds.includes(value.condicionIvaReceptorId);

  const field =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-slate-400';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{t('title')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('subtitle')}</p>
      </div>

      {letra === 'A' && (
        <p className="text-xs text-slate-500" role="note">{t('letraAHint')}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="docTipo" className="block text-xs font-medium text-slate-500 mb-1">{t('docTipo')} *</label>
          <select id="docTipo" value={value.docTipo} onChange={(e) => handleDocTipo(Number(e.target.value))} className={field}>
            {docTipos.map((d) => (
              <option key={d.id} value={d.id}>{t(`docTipos.${d.key}`)}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="docNro" className="block text-xs font-medium text-slate-500 mb-1">{t('docNro')} *</label>
          <div className="flex gap-2">
            <input
              id="docNro"
              type="text"
              inputMode="numeric"
              value={value.docTipo === 99 ? '0' : value.docNro}
              onChange={(e) => onChange({ ...value, docNro: e.target.value })}
              disabled={value.docTipo === 99}
              required
              aria-invalid={value.docNro !== '' && !docNumberIsValid(value.docTipo, value.docNro)}
              className={`flex-1 ${field}`}
            />
            {value.docTipo === 80 && (
              <button
                type="button"
                onClick={() => void handlePadronLookup()}
                disabled={padronLoading || !docNumberIsValid(80, value.docNro)}
                title={t('padronLookup')}
                className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {padronLoading ? '…' : t('padronBtn')}
              </button>
            )}
          </div>
          {value.docNro !== '' && value.docTipo !== 99 && !docNumberIsValid(value.docTipo, value.docNro) && (
            <p className="text-xs text-red-600 mt-1" role="alert">{t(value.docTipo === 96 ? 'dniInvalid' : 'cuitInvalid')}</p>
          )}
          {padronError && <p className="text-xs text-red-600 mt-1" role="alert">{padronError}</p>}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="razonSocial" className="block text-xs font-medium text-slate-500 mb-1">{t('razonSocial')} *</label>
          <input
            id="razonSocial"
            type="text"
            value={value.razonSocial}
            onChange={(e) => onChange({ ...value, razonSocial: e.target.value })}
            maxLength={200}
            required
            className={field}
          />
        </div>

        <div>
          <label htmlFor="condicionIvaReceptorId" className="block text-xs font-medium text-slate-500 mb-1">{t('condicionIva')} *</label>
          <select
            id="condicionIvaReceptorId"
            value={value.condicionIvaReceptorId || ''}
            onChange={(e) => onChange({ ...value, condicionIvaReceptorId: Number(e.target.value) })}
            required
            className={field}
          >
            <option value="">{t('condicionIvaPlaceholder')}</option>
            {ivaOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="domicilio" className="block text-xs font-medium text-slate-500 mb-1">{t('domicilio')}</label>
          <input
            id="domicilio"
            type="text"
            value={value.domicilio}
            onChange={(e) => onChange({ ...value, domicilio: e.target.value })}
            className={field}
          />
        </div>
      </div>

      <div className="flex justify-between">
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          {t('back')}
        </button>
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
