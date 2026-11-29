'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import { useDeletedLabel } from '@/components/ui/deleted-mark';
import { Link } from '@/i18n/navigation';
import { formatCompNumber, formatLocalDate, formatMoneyFixed } from '@/lib/format';
import { newRequestId } from '@/lib/money';
import { useCan } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/ui/spinner';

interface VoidablePayment {
  id: string;
  amount: string;
  paidAt: string;
  /** Número del recibo como se imprime, si tiene. */
  receipt: string | null;
}

interface Props {
  liquidacionId: string;
  payment: VoidablePayment;
  currency?: string;
  onClose: () => void;
  onVoided: () => void;
}

const MIN_REASON = 3;

/** Parte de un locador que ya se le entregó (409 `LESSOR_SHARE_ALREADY_DELIVERED`). */
interface DeliveredShare {
  personId: string;
  name: string;
  currency: string;
  amount: string;
  via: 'custody' | 'payout';
  /** Saldo de su cuenta corriente después de anular (negativo: lo debe). */
  balanceAfter?: string;
  /** El locador está eliminado: se muestra marcado. */
  deleted?: boolean;
}

/** Cuenta de la inmobiliaria que pone lo que ya salió de la custodia, por moneda. */
interface CoverAccount {
  currency: string;
  id: string | null;
  name: string | null;
}

/** Comprobante vigente del cobro (409 `PAYMENT_HAS_INVOICE`): una factura o nota de débito con algo por acreditar. */
interface PendingInvoice {
  id: string;
  type: string;
  puntoDeVenta: number;
  numero: number;
  currency: string;
  pending: string;
}

function pendingInvoicesOf(err: unknown): PendingInvoice[] | null {
  if (!(err instanceof ApiRequestError) || err.errorCode !== 'PAYMENT_HAS_INVOICE') return null;
  const invoices = (err.details ?? {}).invoices;
  return Array.isArray(invoices) ? (invoices as PendingInvoice[]) : [];
}

function deliveredOf(err: unknown): { shares: DeliveredShare[]; covers: CoverAccount[] } | null {
  if (!(err instanceof ApiRequestError) || err.errorCode !== 'LESSOR_SHARE_ALREADY_DELIVERED') return null;
  const details = (err.details ?? {}) as { delivered?: DeliveredShare[]; coverAccounts?: CoverAccount[] };
  return { shares: details.delivered ?? [], covers: details.coverAccounts ?? [] };
}

/**
 * Anular un cobro: pide el motivo y explica lo que pasa (el cobro queda a la vista pero deja de
 * contar; la caja recibe el contramovimiento, la cuenta del locador se revierte y el recibo queda
 * anulado). No se puede deshacer.
 */
export function VoidPaymentDialog({ liquidacionId, payment, currency = 'ARS', onClose, onVoided }: Props) {
  const t = useTranslations('liquidaciones.payments.voidDialog');
  const tCommon = useTranslations('common');
  const tTypes = useTranslations('invoices.typesLong');
  const canEmit = useCan('invoices.emit');
  const deletedLabel = useDeletedLabel();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  // La parte del locador ya entregada: hay que confirmar que queda debiéndola (DEF-273).
  const [delivered, setDelivered] = useState<DeliveredShare[] | null>(null);
  const [covers, setCovers] = useState<CoverAccount[]>([]);
  const sending = useRef(false);
  // Con un comprobante vigente, primero su nota de crédito por lo pendiente («Anular comprobante»); una clave por
  // comprobante, la misma en cada reintento: «Anular» dos veces devuelve la misma nota.
  const [invoices, setInvoices] = useState<PendingInvoice[] | null>(null);
  const [crediting, setCrediting] = useState<string | null>(null);
  const [credited, setCredited] = useState<string[]>([]);
  const [creditError, setCreditError] = useState<unknown>(null);
  const creditKeys = useRef(new Map<string, string>());

  async function creditInvoice(invoice: PendingInvoice) {
    if (crediting) return;
    const key = creditKeys.current.get(invoice.id) ?? newRequestId();
    creditKeys.current.set(invoice.id, key);
    setCreditError(null);
    setCrediting(invoice.id);
    try {
      await apiClient(`/invoices/${invoice.id}/void`, { method: 'POST', body: JSON.stringify({ clientRequestId: key }) });
      setCredited((list) => [...list, invoice.id]);
    } catch (err) {
      setCreditError(err);
    } finally {
      setCrediting(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    if (reason.trim().length < MIN_REASON) {
      setReasonError(t('reasonRequired'));
      return;
    }
    setReasonError(undefined);
    setError(null);
    sending.current = true;
    setSubmitting(true);
    try {
      await apiClient(`/liquidaciones/${liquidacionId}/payments/${payment.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim(), ...(delivered ? { acknowledgeLessorDebt: true } : {}) }),
      });
      onVoided();
    } catch (err) {
      const shares = deliveredOf(err);
      const pendingInvoices = pendingInvoicesOf(err);
      if (shares) {
        setDelivered(shares.shares);
        setCovers(shares.covers);
      } else if (pendingInvoices) {
        setInvoices(pendingInvoices);
        setCredited([]);
      } else setError(err);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onClose={onClose} busy={submitting} size="sm">
      <form onSubmit={handleSubmit} noValidate>
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('title')}</h2>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <p className="text-sm text-[var(--color-text)]">
            {t('summary', {
              amount: formatMoneyFixed(payment.amount, currency),
              date: formatLocalDate(payment.paidAt, 'long'),
            })}
            {payment.receipt && <> {t('receipt', { number: payment.receipt })}</>}
          </p>
          <p className="text-sm text-[var(--color-muted)]">{t('effects')}</p>
          {error != null && <ErrorNotice error={error} fallback={t('error')} />}
          {invoices && (
            <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">{t('invoicesTitle')}</p>
              <ul className="space-y-2">
                {invoices.map((inv) => {
                  const label = `${tTypes.has(inv.type) ? tTypes(inv.type) : inv.type} ${formatCompNumber(inv.puntoDeVenta, inv.numero)}`;
                  const done = credited.includes(inv.id);
                  return (
                    <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <Link href={`/invoices/${inv.id}`} className="underline">{label}</Link>
                        {': '}
                        {done ? t('invoiceCredited') : t('invoicePending', { amount: formatMoneyFixed(inv.pending, inv.currency) })}
                      </span>
                      {!done && canEmit && (
                        <Button type="button" size="sm" variant="secondary" onClick={() => void creditInvoice(inv)} disabled={crediting !== null}>
                          {crediting === inv.id && <Spinner className="h-4 w-4" />}
                          {t('creditInvoice')}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {creditError != null && <ErrorNotice error={creditError} fallback={t('creditError')} />}
              <p>{invoices.every((inv) => credited.includes(inv.id)) ? t('invoicesDone') : canEmit ? t('invoicesHint') : t('invoicesNoPermission')}</p>
            </div>
          )}
          {delivered && (
            <div role="alert" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">{t('deliveredTitle')}</p>
              <ul className="list-disc pl-5">
                {delivered.map((d) => (
                  <li key={`${d.personId}-${d.currency}-${d.via}`}>
                    {t(d.via === 'custody' ? 'deliveredCustody' : 'deliveredPayout', {
                      name: deletedLabel(d.name, d.deleted ? 'eliminado' : null),
                      amount: formatMoneyFixed(d.amount, d.currency),
                    })}
                    {d.balanceAfter != null && (
                      <> {t('deliveredBalanceAfter', { balance: formatMoneyFixed(d.balanceAfter, d.currency) })}</>
                    )}
                  </li>
                ))}
              </ul>
              {covers.map((c) => (
                <p key={c.currency}>
                  {c.name ? t('deliveredCover', { account: c.name, currency: c.currency }) : t('deliveredNoCover', { currency: c.currency })}
                </p>
              ))}
              <p>{t('deliveredHint')}</p>
            </div>
          )}
          <FormField label={t('reason')} error={reasonError} required>
            {(c) => <Textarea {...c} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={submitting}>
            {submitting && <Spinner className="h-4 w-4 text-white" />}
            {delivered ? t('confirmWithDebt') : t('confirm')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
