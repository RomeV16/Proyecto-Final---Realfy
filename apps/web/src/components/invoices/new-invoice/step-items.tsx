'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AmountInput } from '@/components/ui/amount-input';
import { amountIssue, readAmount, type NumberLocale } from '@/lib/amount-input';
import type { CatalogItem } from '@/lib/invoices';
import { formatMoneyFixed } from '@/lib/format';
import {
  computeInvoiceAmounts,
  IVA_EXEMPT_ID,
  IVA_NOT_TAXED_ID,
  IVA_RATES,
  parseDecimal,
  type ComprobanteLetra,
} from '@realfy/shared';
import { canonicalItems, EXCHANGE_RATE, QUANTITY, UNIT_PRICE, type ItemsStepData, type LineItem } from './invoice-wizard-state';

/** Alícuotas que ARCA informa; sin catálogo se usan las de la ley. Los códigos 1 y 2 no son alícuotas: van a "no gravado" y "exento". */
const STATIC_RATE_IDS = Object.keys(IVA_RATES).map(Number);

const EMPTY_ITEM: LineItem = { descripcion: '', cantidad: '1', precioUnitario: '0', alicuotaIvaId: 5 };

interface Props {
  value: ItemsStepData;
  onChange: (v: ItemsStepData) => void;
  onNext: () => void;
  onBack: () => void;
  alicuotaOptions: CatalogItem[];
  /** Una factura C no discrimina IVA: no hay alícuota que elegir. */
  letra: ComprobanteLetra;
  /** Importe de los tributos del paso siguiente, para mostrar el total real. */
  impTrib?: string;
}

export function StepItems({ value, onChange, onNext, onBack, alicuotaOptions, letra, impTrib = '0' }: Props) {
  const t = useTranslations('invoices.newInvoice.step3');
  const locale = useLocale() as NumberLocale;
  const preferArca = locale === 'es';
  const tAll = useTranslations();

  const rateOptions = (alicuotaOptions.length > 0 ? alicuotaOptions.map((a) => a.id) : STATIC_RATE_IDS)
    .filter((id) => IVA_RATES[id] !== undefined)
    .map((id) => {
      const arca = alicuotaOptions.find((a) => a.id === id)?.desc;
      return { id, label: preferArca && arca ? arca : `${IVA_RATES[id]}%` };
    });
  const alicuotas = [
    ...rateOptions,
    { id: IVA_NOT_TAXED_ID, label: t('alicuotaNoGravado') },
    { id: IVA_EXEMPT_ID, label: t('alicuotaExento') },
  ];

  // Lo escrito se lee una vez, según el idioma; los importes se calculan con el decimal con punto.
  const read = canonicalItems(value, locale);
  const lineInputs = read.items.map((i) => ({ quantity: i.cantidad, unitPrice: i.precioUnitario, alicuotaId: i.alicuotaIvaId }));
  const totals = computeInvoiceAmounts(lineInputs, letra, { impTrib });

  function lineTotals(item: LineItem) {
    const typed = read.items[value.items.indexOf(item)] ?? item;
    const one = computeInvoiceAmounts(
      [{ quantity: typed.cantidad, unitPrice: typed.precioUnitario, alicuotaId: typed.alicuotaIvaId }],
      letra,
    );
    const subtotal = (parseDecimal(one.impNeto) ?? parseDecimal('0'))!
      .plus(one.impTotConc)
      .plus(one.impOpEx);
    return { subtotal: subtotal.toFixed(2), iva: one.impIVA, total: one.impTotal };
  }

  const patchItem = (idx: number, patch: Partial<LineItem>) =>
    onChange({ ...value, items: value.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) });

  const decimalOk = (raw: string) => readAmount(raw, locale, UNIT_PRICE) !== null;
  const quantityOk = (raw: string) => readAmount(raw, locale, QUANTITY) !== null;
  const cotizOk = value.monId === 'PES' || readAmount(value.monCotiz, locale, EXCHANGE_RATE) !== null;
  const isValid =
    value.items.length > 0 &&
    value.items.every((it) => it.descripcion.trim() !== '' && quantityOk(it.cantidad) && decimalOk(it.precioUnitario)) &&
    (parseDecimal(totals.impTotal)?.greaterThan(0) ?? false) &&
    cotizOk;

  const field =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{t('title')}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{t('subtitle')}</p>
      </div>

      {letra === 'C' && <p className="text-xs text-slate-500" role="note">{t('letraCHint')}</p>}

      <div className="space-y-3">
        {value.items.map((item, idx) => {
          const line = lineTotals(item);
          return (
            <div key={idx} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{t('item')} {idx + 1}</span>
                {value.items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onChange({ ...value, items: value.items.filter((_, i) => i !== idx) })}
                    className="text-xs text-red-500 hover:text-red-700 transition-colors"
                  >
                    {t('removeItem')}
                  </button>
                )}
              </div>

              <div>
                <label htmlFor={`desc-${idx}`} className="block text-xs font-medium text-slate-500 mb-1">{t('descripcion')} *</label>
                <input
                  id={`desc-${idx}`}
                  type="text"
                  value={item.descripcion}
                  onChange={(e) => patchItem(idx, { descripcion: e.target.value })}
                  maxLength={200}
                  required
                  className={field}
                />
              </div>

              <div className={`grid gap-3 ${letra === 'C' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                <div>
                  <label htmlFor={`qty-${idx}`} className="block text-xs font-medium text-slate-500 mb-1">{t('cantidad')} *</label>
                  <AmountInput
                    id={`qty-${idx}`}
                    spec={QUANTITY}
                    value={item.cantidad}
                    onChange={(cantidad) => patchItem(idx, { cantidad })}
                    className={`${field} tabular-nums`}
                  />
                </div>
                <div>
                  <label htmlFor={`price-${idx}`} className="block text-xs font-medium text-slate-500 mb-1">{t('precioUnitario')}</label>
                  <AmountInput
                    id={`price-${idx}`}
                    spec={UNIT_PRICE}
                    value={item.precioUnitario}
                    onChange={(precioUnitario) => patchItem(idx, { precioUnitario })}
                    className={`${field} tabular-nums`}
                  />
                </div>
                {letra !== 'C' && (
                  <div>
                    <label htmlFor={`iva-${idx}`} className="block text-xs font-medium text-slate-500 mb-1">{t('alicuotaIva')}</label>
                    <select
                      id={`iva-${idx}`}
                      value={item.alicuotaIvaId}
                      onChange={(e) => patchItem(idx, { alicuotaIvaId: Number(e.target.value) })}
                      className={field}
                    >
                      {alicuotas.map((a) => (
                        <option key={a.id} value={a.id}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-4 text-xs text-slate-500 pt-1 border-t border-slate-100">
                <span>{t('subtotal')}: <strong className="text-slate-700 tabular-nums">{formatMoneyFixed(line.subtotal)}</strong></span>
                {letra !== 'C' && (
                  <span>{t('iva')}: <strong className="text-slate-700 tabular-nums">{formatMoneyFixed(line.iva)}</strong></span>
                )}
                <span>{t('total')}: <strong className="text-slate-900 tabular-nums">{formatMoneyFixed(line.total)}</strong></span>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => onChange({ ...value, items: [...value.items, { ...EMPTY_ITEM }] })}
          className="w-full py-2.5 rounded-xl border-2 border-dashed border-slate-200 text-sm text-slate-500 hover:border-brand-300 hover:text-brand-600 transition-colors"
        >
          + {t('addItem')}
        </button>
      </div>

      {/* Moneda y cotización */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white rounded-xl border border-slate-200 p-4">
        <div>
          <label htmlFor="monId" className="block text-xs font-medium text-slate-500 mb-1">{t('monId')}</label>
          <select
            id="monId"
            value={value.monId}
            onChange={(e) => onChange({ ...value, monId: e.target.value as 'PES' | 'DOL', monCotiz: e.target.value === 'PES' ? '1' : value.monCotiz === '1' ? '' : value.monCotiz })}
            className={field}
          >
            <option value="PES">ARS (PES)</option>
            <option value="DOL">USD (DOL)</option>
          </select>
        </div>
        {value.monId !== 'PES' && (
          <div>
            <label htmlFor="monCotiz" className="block text-xs font-medium text-slate-500 mb-1">{t('monCotiz')} *</label>
            <AmountInput
              id="monCotiz"
              spec={EXCHANGE_RATE}
              value={value.monCotiz}
              onChange={(monCotiz) => onChange({ ...value, monCotiz })}
              className={`${field} tabular-nums`}
            />
          </div>
        )}
      </div>

      {/* Totales */}
      <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2">
        <div className="flex justify-between text-sm">
          <span className="text-slate-600">{t('impNeto')}</span>
          <span className="font-mono tabular-nums text-slate-900">{formatMoneyFixed(totals.impNeto)}</span>
        </div>
        {letra !== 'C' && (
          <div className="flex justify-between text-sm">
            <span className="text-slate-600">{t('impIva')}</span>
            <span className="font-mono tabular-nums text-slate-900">{formatMoneyFixed(totals.impIVA)}</span>
          </div>
        )}
        {totals.impTotConc !== '0.00' && (
          <div className="flex justify-between text-sm">
            <span className="text-slate-600">{t('impTotConc')}</span>
            <span className="font-mono tabular-nums text-slate-900">{formatMoneyFixed(totals.impTotConc)}</span>
          </div>
        )}
        {totals.impOpEx !== '0.00' && (
          <div className="flex justify-between text-sm">
            <span className="text-slate-600">{t('impOpEx')}</span>
            <span className="font-mono tabular-nums text-slate-900">{formatMoneyFixed(totals.impOpEx)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-semibold border-t border-slate-200 pt-2 mt-2">
          <span className="text-slate-900">{t('impTotal')}</span>
          <span className="font-mono tabular-nums text-slate-900">{formatMoneyFixed(totals.impTotal)}</span>
        </div>
      </div>

      <div className="flex justify-between">
        <button type="button" onClick={onBack} className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors">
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
