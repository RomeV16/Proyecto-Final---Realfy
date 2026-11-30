'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AmountInput } from '@/components/ui/amount-input';
import { readAmount, type NumberLocale } from '@/lib/amount-input';
import { TRIBUTE_AMOUNT, TRIBUTE_RATE, type AdvancedStepData, type CbteAsocRow, type OpcionalRow, type TributoRow } from './invoice-wizard-state';

interface Props {
  value: AdvancedStepData;
  onChange: (v: AdvancedStepData) => void;
  onBack: () => void;
  onPreview: () => void;
  /** 1 = productos; 2 y 3 llevan fechas de servicio. */
  concepto: number;
  /** Fecha del comprobante: el vencimiento de pago no puede ser anterior. */
  cbteFch: string;
  /** Nota de débito o de crédito: tiene que apuntar a un comprobante. */
  requiresAssoc: boolean;
  previewing?: boolean;
}

const EMPTY_TRIB: TributoRow = { id: '', desc: '', baseImp: '', alic: '0', importe: '0' };
const EMPTY_OPC: OpcionalRow = { id: '', valor: '' };
const EMPTY_CBTE: CbteAsocRow = { tipo: '', ptoVta: '', nro: '' };

const input =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500';
const small = 'w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30';

/** Validaciones de lo que ARCA exige en este paso. Cada clave es un mensaje de `step4.errors`. */
export function advancedErrors(value: AdvancedStepData, concepto: number, cbteFch: string, requiresAssoc: boolean, locale: NumberLocale): string[] {
  const errors: string[] = [];
  if (concepto !== 1) {
    if (!value.fchServDesde || !value.fchServHasta || !value.fchVtoPago) errors.push('serviceRequired');
    else {
      if (value.fchServDesde > value.fchServHasta) errors.push('serviceOrder');
      if (value.fchVtoPago < cbteFch) errors.push('dueBeforeIssue');
    }
  }
  if (Boolean(value.periodoDesde) !== Boolean(value.periodoHasta)) errors.push('periodIncomplete');
  else if (value.periodoDesde && value.periodoDesde > value.periodoHasta) errors.push('periodOrder');
  if (requiresAssoc) {
    const ok =
      value.cbtesAsoc.length > 0 &&
      value.cbtesAsoc.every((c) => [c.tipo, c.ptoVta, c.nro].every((n) => /^\d+$/.test(n) && Number(n) > 0));
    if (!ok) errors.push('assocRequired');
  }
  const amountOk = (raw: string, spec = TRIBUTE_AMOUNT) => readAmount(raw, locale, spec) !== null;
  if (value.tributos.some((x) => !amountOk(x.importe) || !amountOk(x.alic, TRIBUTE_RATE) || (x.baseImp !== '' && !amountOk(x.baseImp)))) {
    errors.push('tributoAmount');
  }
  if (value.opcionales.some((o) => o.id.trim() === '' || o.valor.trim() === '')) errors.push('opcionalIncomplete');
  return errors;
}

export function StepAdvanced({ value, onChange, onBack, onPreview, concepto, cbteFch, requiresAssoc, previewing }: Props) {
  const t = useTranslations('invoices.newInvoice.step4');
  const locale = useLocale() as NumberLocale;

  const serviceRequired = concepto !== 1;
  const errors = advancedErrors(value, concepto, cbteFch, requiresAssoc, locale);
  const isValid = errors.length === 0;

  const patchTributo = (idx: number, patch: Partial<TributoRow>) =>
    onChange({ ...value, tributos: value.tributos.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
  const patchOpcional = (idx: number, patch: Partial<OpcionalRow>) =>
    onChange({ ...value, opcionales: value.opcionales.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
  const patchCbte = (idx: number, patch: Partial<CbteAsocRow>) =>
    onChange({ ...value, cbtesAsoc: value.cbtesAsoc.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{t('title')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('subtitle')}</p>
      </div>

      {/* Comprobante asociado: obligatorio en las notas de débito y de crédito */}
      {requiresAssoc && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-700">{t('cbtesAsoc')} *</h3>
            <button
              type="button"
              onClick={() => onChange({ ...value, cbtesAsoc: [...value.cbtesAsoc, { ...EMPTY_CBTE }] })}
              className="text-xs text-brand-600 hover:text-brand-700 transition-colors"
            >
              + {t('addCbte')}
            </button>
          </div>
          <p className="text-xs text-slate-500">{t('cbtesAsocHint')}</p>
          {value.cbtesAsoc.map((cbte, idx) => (
            <div key={idx} className="grid grid-cols-4 gap-2 items-end">
              <div>
                <label htmlFor={`asoc-tipo-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('cbteTipo')}</label>
                <input id={`asoc-tipo-${idx}`} type="text" inputMode="numeric" value={cbte.tipo} onChange={(e) => patchCbte(idx, { tipo: e.target.value })} className={small} />
              </div>
              <div>
                <label htmlFor={`asoc-pto-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('cbtePtoVta')}</label>
                <input id={`asoc-pto-${idx}`} type="text" inputMode="numeric" value={cbte.ptoVta} onChange={(e) => patchCbte(idx, { ptoVta: e.target.value })} className={small} />
              </div>
              <div>
                <label htmlFor={`asoc-nro-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('cbteNro')}</label>
                <input id={`asoc-nro-${idx}`} type="text" inputMode="numeric" value={cbte.nro} onChange={(e) => patchCbte(idx, { nro: e.target.value })} className={small} />
              </div>
              <button
                type="button"
                aria-label={t('remove')}
                onClick={() => onChange({ ...value, cbtesAsoc: value.cbtesAsoc.filter((_, i) => i !== idx) })}
                className="text-xs text-red-500 hover:text-red-700 pb-1.5"
              >
                ×
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Período asociado */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-700">{t('periodo')}</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="periodoDesde" className="block text-xs font-medium text-slate-500 mb-1">{t('desde')}</label>
            <input id="periodoDesde" type="date" value={value.periodoDesde} onChange={(e) => onChange({ ...value, periodoDesde: e.target.value })} className={input} />
          </div>
          <div>
            <label htmlFor="periodoHasta" className="block text-xs font-medium text-slate-500 mb-1">{t('hasta')}</label>
            <input id="periodoHasta" type="date" value={value.periodoHasta} onChange={(e) => onChange({ ...value, periodoHasta: e.target.value })} className={input} />
          </div>
        </div>
      </section>

      {/* Fechas de servicio */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">{t('fchServ')}</h3>
          {serviceRequired && <span className="text-xs text-red-600">{t('required')}</span>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="fchServDesde" className="block text-xs font-medium text-slate-500 mb-1">{t('fchServDesde')} {serviceRequired ? '*' : ''}</label>
            <input id="fchServDesde" type="date" value={value.fchServDesde} onChange={(e) => onChange({ ...value, fchServDesde: e.target.value })} required={serviceRequired} className={input} />
          </div>
          <div>
            <label htmlFor="fchServHasta" className="block text-xs font-medium text-slate-500 mb-1">{t('fchServHasta')} {serviceRequired ? '*' : ''}</label>
            <input id="fchServHasta" type="date" value={value.fchServHasta} onChange={(e) => onChange({ ...value, fchServHasta: e.target.value })} required={serviceRequired} className={input} />
          </div>
          <div>
            <label htmlFor="fchVtoPago" className="block text-xs font-medium text-slate-500 mb-1">{t('fchVtoPago')} {serviceRequired ? '*' : ''}</label>
            <input id="fchVtoPago" type="date" value={value.fchVtoPago} min={cbteFch} onChange={(e) => onChange({ ...value, fchVtoPago: e.target.value })} required={serviceRequired} className={input} />
          </div>
        </div>
      </section>

      {/* Tributos */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">{t('tributos')}</h3>
          <button
            type="button"
            onClick={() => onChange({ ...value, tributos: [...value.tributos, { ...EMPTY_TRIB }] })}
            className="text-xs text-brand-600 hover:text-brand-700 transition-colors"
          >
            + {t('addTributo')}
          </button>
        </div>
        {value.tributos.length === 0 ? (
          <p className="text-xs text-slate-400">{t('noTributos')}</p>
        ) : (
          <div className="space-y-2">
            {value.tributos.map((trib, idx) => (
              <div key={idx} className="grid grid-cols-6 gap-2 items-end">
                <div>
                  <label htmlFor={`trib-id-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('tribId')}</label>
                  <input id={`trib-id-${idx}`} type="text" inputMode="numeric" value={trib.id} onChange={(e) => patchTributo(idx, { id: e.target.value })} className={small} />
                </div>
                <div>
                  <label htmlFor={`trib-desc-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('tribDesc')}</label>
                  <input id={`trib-desc-${idx}`} type="text" value={trib.desc} onChange={(e) => patchTributo(idx, { desc: e.target.value })} className={small} />
                </div>
                <div>
                  <label htmlFor={`trib-base-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('tribBase')}</label>
                  <AmountInput id={`trib-base-${idx}`} spec={TRIBUTE_AMOUNT} value={trib.baseImp} onChange={(baseImp) => patchTributo(idx, { baseImp })} className={`${small} tabular-nums`} />
                </div>
                <div>
                  <label htmlFor={`trib-alic-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('tribAlic')}</label>
                  <AmountInput id={`trib-alic-${idx}`} spec={TRIBUTE_RATE} value={trib.alic} onChange={(alic) => patchTributo(idx, { alic })} className={`${small} tabular-nums`} />
                </div>
                <div>
                  <label htmlFor={`trib-imp-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('tribImporte')}</label>
                  <AmountInput id={`trib-imp-${idx}`} spec={TRIBUTE_AMOUNT} value={trib.importe} onChange={(importe) => patchTributo(idx, { importe })} className={`${small} tabular-nums`} />
                </div>
                <button
                  type="button"
                  aria-label={t('remove')}
                  onClick={() => onChange({ ...value, tributos: value.tributos.filter((_, i) => i !== idx) })}
                  className="text-xs text-red-500 hover:text-red-700 pb-1.5"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Opcionales */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">{t('opcionales')}</h3>
          <button
            type="button"
            onClick={() => onChange({ ...value, opcionales: [...value.opcionales, { ...EMPTY_OPC }] })}
            className="text-xs text-brand-600 hover:text-brand-700 transition-colors"
          >
            + {t('addOpcional')}
          </button>
        </div>
        {value.opcionales.length === 0 ? (
          <p className="text-xs text-slate-400">{t('noOpcionales')}</p>
        ) : (
          <div className="space-y-2">
            {value.opcionales.map((opc, idx) => (
              <div key={idx} className="flex gap-2 items-end">
                <div className="w-24">
                  <label htmlFor={`opc-id-${idx}`} className="block text-xs text-slate-400 mb-0.5">ID</label>
                  <input id={`opc-id-${idx}`} type="text" value={opc.id} onChange={(e) => patchOpcional(idx, { id: e.target.value })} className={small} />
                </div>
                <div className="flex-1">
                  <label htmlFor={`opc-valor-${idx}`} className="block text-xs text-slate-400 mb-0.5">{t('opcValor')}</label>
                  <input id={`opc-valor-${idx}`} type="text" value={opc.valor} onChange={(e) => patchOpcional(idx, { valor: e.target.value })} className={small} />
                </div>
                <button
                  type="button"
                  aria-label={t('remove')}
                  onClick={() => onChange({ ...value, opcionales: value.opcionales.filter((_, i) => i !== idx) })}
                  className="text-xs text-red-500 hover:text-red-700 pb-1.5"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {errors.length > 0 && (
        <ul className="text-xs text-red-600 space-y-0.5" role="alert">
          {errors.map((key) => (
            <li key={key}>{t(`errors.${key}`)}</li>
          ))}
        </ul>
      )}

      <div className="flex justify-between">
        <button type="button" onClick={onBack} className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors">
          {t('back')}
        </button>
        <button
          type="button"
          onClick={onPreview}
          disabled={!isValid || previewing}
          className="px-6 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('preview')}
        </button>
      </div>
    </div>
  );
}
