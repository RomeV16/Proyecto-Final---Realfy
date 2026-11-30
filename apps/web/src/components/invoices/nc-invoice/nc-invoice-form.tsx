'use client';

import { newRequestId } from '@/lib/money';
import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { useEffect, useRef, useState, useCallback } from 'react';
import { isDefiniteRejection } from '@/lib/idempotency';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { parseDecimal } from '@realfy/shared';
import { AmountInput } from '@/components/ui/amount-input';
import { editableAmount, MONEY_POSITIVE, readAmount, type NumberLocale } from '@/lib/amount-input';
import { ErrorNotice } from '@/components/ui/error-notice';
import type { EmitResult } from '@/lib/schemas/invoices';
import { formatMoneyFixed, formatLocalDate } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { inputStyles } from '@/components/ui/input';
import { SimulatedNotice, TestingNotice, useBillingEnvironment } from '../arca-environment';
import { formatDocNumber, isCreditNote, voucherNumber } from '../voucher';
import { buildCreditNotePayload, creditableAmount, type OriginalVoucher } from './credit-note-payload';

interface NcInvoiceFormProps {
  originalInvoiceId: string;
}

export function NcInvoiceForm({ originalInvoiceId }: NcInvoiceFormProps) {
  const t = useTranslations('invoices.nc');
  const locale = useLocale() as NumberLocale;
  const tTypes = useTranslations('invoices.typesLong');
  const environment = useBillingEnvironment();
  const router = useRouter();

  const [original, setOriginal] = useState<OriginalVoucher | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [amount, setAmount] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [fchServDesde, setFchServDesde] = useState('');
  const [fchServHasta, setFchServHasta] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // La misma clave en cada reintento: si la respuesta se pierde, la API devuelve la nota ya emitida.
  const [clientRequestId, setClientRequestId] = useState(() => newRequestId());
  const keyUsed = useRef(false);
  const unknownOutcome = useRef(false);
  const [staleNotice, setStaleNotice] = useState(false);
  const tShared = useTranslations('invoices');

  // Cambiar el importe o los datos después de intentar emitir es otra nota: otra clave.
  useEffect(() => {
    if (keyUsed.current) {
      keyUsed.current = false;
      setClientRequestId(newRequestId());
      if (unknownOutcome.current) {
        unknownOutcome.current = false;
        setStaleNotice(true);
      }
    }
  }, [amount, descripcion, fchServDesde, fchServHasta]);
  // Un segundo clic antes de que React deshabilite el botón no emite otra nota.
  const submitLock = useRef(false);

  const fetchOriginal = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiClient<OriginalVoucher>(`/invoices/${originalInvoiceId}`);
      setOriginal(res);
      setAmount(editableAmount(creditableAmount(res), locale));
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [originalInvoiceId, locale]);

  useEffect(() => {
    void fetchOriginal();
  }, [fetchOriginal]);

  const maxAmount = original ? creditableAmount(original) : '0.00';
  const max = parseDecimal(maxAmount);
  const alreadyCredited = original ? (parseDecimal(String(original.impTotal))?.minus(maxAmount) ?? null) : null;
  // Lo escrito se lee según el idioma; el payload lleva el decimal con punto.
  const currency = original?.monId === 'DOL' ? 'USD' : 'ARS';
  const moneySpec = { ...MONEY_POSITIVE, currency };
  const canonicalAmount = readAmount(amount, locale, moneySpec);
  const parsedAmount = canonicalAmount === null ? null : parseDecimal(canonicalAmount);
  const amountOk = parsedAmount !== null && max !== null && parsedAmount.greaterThan(0) && parsedAmount.lessThanOrEqualTo(max);
  const isValid = descripcion.trim() !== '' && amountOk;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!original || !isValid || submitLock.current) return;
    submitLock.current = true;
    keyUsed.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient<EmitResult>('/invoices/emit-nc', {
        method: 'POST',
        body: JSON.stringify(
          buildCreditNotePayload(original, {
            amount: canonicalAmount ?? amount,
            description: descripcion.trim(),
            serviceFrom: fchServDesde,
            serviceTo: fchServHasta,
            clientRequestId,
          }),
        ),
      });
      router.push(`/invoices/${res.id}`);
    } catch (err) {
      setError(err);
      submitLock.current = false;
      if (isDefiniteRejection(err)) {
        keyUsed.current = false;
        unknownOutcome.current = false;
        setClientRequestId(newRequestId());
      } else {
        unknownOutcome.current = true;
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-xl space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  // Un fallo de red o un 500 no es "no existe": se avisa y se deja reintentar.
  if (loadError !== null && !(loadError instanceof ApiRequestError && loadError.status === 404)) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <ErrorNotice error={loadError} onRetry={() => void fetchOriginal()} />
        <Link href="/invoices" className="text-sm font-medium text-brand-600 hover:text-brand-700">
          {t('backToList')}
        </Link>
      </div>
    );
  }

  // Una nota de crédito no se acredita con otra: solo se llega acá escribiendo la dirección a mano.
  if (loadError !== null || !original || isCreditNote(original.type)) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
        <h2 className="text-lg font-semibold text-[var(--color-text)]">{t('notFound')}</h2>
        <Link href="/invoices" className="text-sm font-medium text-brand-600 hover:text-brand-700">
          {t('backToList')}
        </Link>
      </div>
    );
  }

  const label = 'mb-1 block text-xs font-medium text-[var(--color-muted)]';

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <Link
          href={`/invoices/${original.id}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:text-brand-700"
        >
          <Icon name="arrowLeft" className="h-4 w-4" />
          {t('backToVoucher')}
        </Link>
        <h1 className="h1 mt-2">{t('title')}</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
      </div>

      <SimulatedNotice environment={environment} />
      <TestingNotice environment={environment.environment} />
      {staleNotice && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {tShared('previousMayHaveBeenIssued')}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]"
      >
        {/* El comprobante que se acredita */}
        <div className="space-y-1 border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)] p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--color-muted)]">
            {t('originalLabel')}
          </p>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <p className="font-mono text-sm font-medium tabular-nums text-[var(--color-text)]">
              {tTypes.has(original.type) ? tTypes(original.type) : original.type} {voucherNumber(original)}
            </p>
            <p className="font-mono text-sm font-semibold tabular-nums text-[var(--color-text)]">
              {formatMoneyFixed(original.impTotal)}
            </p>
          </div>
          <p className="text-sm text-[var(--color-muted)]">
            {[
              original.receptorName,
              formatDocNumber(original.docNro),
              formatLocalDate(original.emittedAt ?? original.createdAt, 'numeric'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label htmlFor="ncDescripcion" className={label}>
              {t('descripcion')} *
            </label>
            <input
              id="ncDescripcion"
              type="text"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder={t('descripcionPlaceholder')}
              maxLength={500}
              required
              className={inputStyles({})}
            />
          </div>

          <div>
            <label htmlFor="ncAmount" className={label}>
              {t('amount')} *
            </label>
            <AmountInput
              id="ncAmount"
              spec={moneySpec}
              value={amount}
              onChange={setAmount}
              required
              aria-invalid={amount !== '' && !amountOk}
              aria-describedby="ncAmountHint"
              className={inputStyles({ invalid: amount !== '' && !amountOk, className: 'font-mono tabular-nums' })}
            />
            <p id="ncAmountHint" className="mt-1 text-xs text-[var(--color-muted)]">
              {max?.greaterThan(0) ? t('amountHint', { max: formatMoneyFixed(maxAmount) }) : t('fullyCredited')}
              {alreadyCredited?.greaterThan(0) && max?.greaterThan(0) && <> {t('creditedHint', { credited: formatMoneyFixed(alreadyCredited.toFixed(2)) })}</>}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ncFchDesde" className={label}>
                {t('fchServDesde')}
              </label>
              <input
                id="ncFchDesde"
                type="date"
                value={fchServDesde}
                onChange={(e) => setFchServDesde(e.target.value)}
                className={inputStyles({})}
              />
            </div>
            <div>
              <label htmlFor="ncFchHasta" className={label}>
                {t('fchServHasta')}
              </label>
              <input
                id="ncFchHasta"
                type="date"
                value={fchServHasta}
                onChange={(e) => setFchServHasta(e.target.value)}
                className={inputStyles({})}
              />
            </div>
          </div>

          {error !== null && <ErrorNotice error={error} fallback={t('emitError')} />}

          <p className="text-xs text-[var(--color-muted)]">{t('irreversible')}</p>

          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" size="sm" onClick={() => router.push(`/invoices/${original.id}`)}>
              {t('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={submitting || !isValid}>
              {submitting ? t('submitting') : t('submit')}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
