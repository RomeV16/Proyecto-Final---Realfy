'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogHeader } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Skeleton } from '@/components/ui/skeleton';
import { SourceInvoicesPanel } from '@/components/invoices/lessor/source-invoices-panel';
import { MonthNav, PaymentStatement, PaymentSummary, type DebtSummary } from '@/components/payments/payment-statement';
import { shiftMonth, type CurrencyTotal, type MethodTotal, type PaymentRow } from '@/components/payments/statement';
import { useCan } from '@/lib/permissions';
import { today } from '@/lib/today';

/** Cobros por página: el extracto pide el mes entero, página a página. */
const LIMIT = 200;
/** Tope de páginas de un mes (10.000 cobros): más allá, el extracto avisa que está incompleto. */
const MAX_PAGES = 50;

interface PaymentsResponse {
  items?: PaymentRow[];
  total?: number;
  totalPages?: number;
  /** Totales del mes por moneda y por medio de pago, sin los anulados (los calcula la API). */
  totals?: CurrencyTotal[];
  byMethod?: MethodTotal[];
}

interface MonthData {
  items: PaymentRow[];
  total: number;
  totals: CurrencyTotal[];
  byMethod: MethodTotal[];
}

/** Trae los cobros de un mes, todas las páginas: el extracto filtra y pagina en el servidor. */
async function loadMonth(month: string): Promise<MonthData> {
  const first = await apiClient<PaymentsResponse>(`/payments?month=${month}&includeVoided=true&page=1&limit=${LIMIT}`);
  const items = [...(first?.items ?? [])];
  const pages = Math.min(first?.totalPages ?? 1, MAX_PAGES);
  for (let page = 2; page <= pages; page++) {
    const next = await apiClient<PaymentsResponse>(`/payments?month=${month}&includeVoided=true&page=${page}&limit=${LIMIT}`);
    items.push(...(next?.items ?? []));
  }
  return { items, total: first?.total ?? items.length, totals: first?.totals ?? [], byMethod: first?.byMethod ?? [] };
}

export default function PagosPage() {
  const t = useTranslations('payments');
  const current = today().slice(0, 7);
  const [month, setMonth] = useState(current);
  const [data, setData] = useState<MonthData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [debt, setDebt] = useState<DebtSummary | null>(null);
  const [debtLoading, setDebtLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const canInvoice = useCan('lessorInvoicing.view');
  const [invoicing, setInvoicing] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setData(null);
    void loadMonth(month)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [month, version]);

  useEffect(() => {
    let cancelled = false;
    setDebtLoading(true);
    void apiClient<DebtSummary>('/payments/debt')
      .then((d) => {
        if (!cancelled) setDebt(Array.isArray(d?.byCurrency) ? d : null);
      })
      .catch(() => {
        if (!cancelled) setDebt(null);
      })
      .finally(() => {
        if (!cancelled) setDebtLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const retry = useCallback(() => setVersion((v) => v + 1), []);
  const loading = data === null && error == null;
  const empty = data !== null && data.items.length === 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
      </div>

      <MonthNav
        month={month}
        isCurrent={month === current}
        onOlder={() => setMonth((m) => shiftMonth(m, -1))}
        onNewer={month < current ? () => setMonth((m) => shiftMonth(m, 1)) : undefined}
      />

      {error != null && (
        <div className="space-y-3">
          <ErrorNotice error={error} fallback={t('loadError')} />
          <Button type="button" variant="secondary" size="sm" onClick={retry}>
            {t('retry')}
          </Button>
        </div>
      )}

      {loading && (
        <div className="space-y-4" aria-busy="true" aria-label={t('loading')}>
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      )}

      {data !== null && error == null && (
        <>
          <PaymentSummary items={data.items} totals={data.totals} byMethod={data.byMethod} debt={debt} debtLoading={debtLoading} />

          {empty ? (
            <div className="rounded-xl border border-dashed border-[var(--color-border)]">
              <EmptyState iconName="wallet" title={t('noPaymentsInMonth')} subtitle={t('noPaymentsSubtitle')} />
            </div>
          ) : (
            <section className="space-y-3" aria-label={t('statement.label')}>
              <PaymentStatement
                items={data.items}
                monthTotals={data.totals}
                monthCount={data.totals.reduce((acc, row) => acc + row.count, 0)}
                renderAction={
                  canInvoice
                    ? (p) =>
                        p.voidedAt ? null : (
                          <button
                            type="button"
                            onClick={() => setInvoicing(p.id)}
                            className="rounded-md px-2 py-1 text-xs font-medium text-[var(--color-brand-600)] hover:bg-[var(--color-surface-sunken)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                          >
                            {t('invoicing')}
                          </button>
                        )
                    : undefined
                }
              />
              {data.total > data.items.length && (
                <p className="text-xs text-[var(--color-muted)]">
                  {t('statement.truncated', { shown: data.items.length, total: data.total })}
                </p>
              )}
            </section>
          )}
        </>
      )}

      <Dialog open={invoicing !== null} onClose={() => setInvoicing(null)} size="lg">
        <DialogHeader>
          <h2 className="text-base font-semibold text-[var(--color-text)]">{t('invoicingTitle')}</h2>
        </DialogHeader>
        <DialogBody>{invoicing !== null && <SourceInvoicesPanel sourceType="Payment" sourceId={invoicing} />}</DialogBody>
      </Dialog>
    </div>
  );
}
