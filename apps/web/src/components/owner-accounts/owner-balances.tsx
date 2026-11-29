'use client';

import { useEffect, useState, type MouseEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/permissions';
import { usePaginatedList, type Paginated } from '@/hooks/use-paginated-list';
import { OWNER_CURRENCIES, periodOf, type OwnerBalance } from '@/lib/owner-accounts';
import { formatPeriod } from '@/lib/format';
import { Icon } from '@/components/ui/icon';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { MoneyText } from '@/components/ui/money-text';
import { Select } from '@/components/ui/select';
import { inputStyles } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import { BalanceAmount } from './balance-amount';
import { OwnerLedger } from './owner-ledger';

const keyOf = (b: Pick<OwnerBalance, 'personId' | 'currency'>) => `${b.personId}-${b.currency}`;

const SORTS = ['name', 'balance', 'payoutDue'] as const;
type Sort = (typeof SORTS)[number];

const INITIAL_FILTERS = { currency: '', search: '', sortBy: '' };
const SEARCH_FILTERS = ['search'] as const;
const LIMIT = 20;

/** Lo que devuelve `GET /owners/balances`: la página y lo que falta pagar de todo lo que coincide. */
type BalancesPage = Paginated<OwnerBalance> & { payoutTotals?: { currency: string; total: string }[] };

/** En pantallas anchas la cuenta se abre al lado de la lista; en las angostas, el enlace lleva a su página. */
function isWide(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1280px)').matches;
}

/**
 * Locadores con su saldo por moneda: lo que la inmobiliaria les debe (o ellos
 * le deben) y lo que falta pagarles. Al elegir uno, su cuenta corriente se abre
 * al lado (en pantallas angostas, en su propia página).
 */
export function OwnerBalances() {
  const t = useTranslations('ownerAccounts');
  const tCommon = useTranslations('common');
  const canView = useCan('ownerAccounts.view');
  const [selected, setSelected] = useState<string | null>(null);

  const list = usePaginatedList<OwnerBalance, typeof INITIAL_FILTERS>({
    key: 'owner-balances',
    path: '/owners/balances',
    limit: LIMIT,
    initialFilters: INITIAL_FILTERS,
    enabled: canView,
    syncUrl: true,
    debounce: SEARCH_FILTERS,
  });
  const { filters, isDirty: hasFilters } = list;
  const items = list.items;
  const sort = (filters.sortBy || 'name') as Sort;
  const totals = (list.data as BalancesPage | undefined)?.payoutTotals ?? [];

  // Con lugar para las dos columnas, la primera cuenta de la página queda abierta.
  useEffect(() => {
    if (list.data === undefined) return;
    setSelected((current) => {
      if (current && list.data!.items.some((b) => keyOf(b) === current)) return current;
      return isWide() && list.data!.items.length > 0 ? keyOf(list.data!.items[0]) : null;
    });
  }, [list.data]);

  if (!canView) {
    return <p className="text-sm text-[var(--color-muted)]">{t('forbidden')}</p>;
  }

  const active = items.find((b) => keyOf(b) === selected) ?? null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">{t('balances.title')}</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--color-muted)]">{t('balances.subtitle')}</p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="owner-balances-currency" className="text-xs font-medium text-[var(--color-muted)]">
            {t('balances.currency')}
          </label>
          <Select id="owner-balances-currency" value={filters.currency} onChange={(e) => list.setFilter('currency', e.target.value)} className="w-40">
            <option value="">{t('balances.allCurrencies')}</option>
            {OWNER_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
      </header>

      <div className="relative max-w-md">
        <Icon
          name="search"
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]"
          strokeWidth={1.75}
        />
        <input
          id="owner-balances-search"
          type="search"
          aria-label={t('balances.search')}
          value={filters.search}
          onChange={(e) => list.setFilter('search', e.target.value)}
          placeholder={t('balances.searchPlaceholder')}
          className={inputStyles({ className: 'pl-10' })}
        />
      </div>

      {list.error != null && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.isLoading && list.error == null && (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-20 w-full rounded-2xl xl:w-96" />
          <Skeleton className="h-20 w-full rounded-2xl xl:w-96" />
        </div>
      )}
      {list.error == null && !list.isLoading && items.length === 0 && (
        hasFilters ? (
          <EmptyState variant="filtered" iconName="search" title={tCommon('noResults')} subtitle={t('balances.empty.filtered')} />
        ) : (
          <EmptyState iconName="building" title={t('balances.empty.title')} subtitle={t('balances.empty.subtitle')} />
        )
      )}

      {list.error == null && !list.isLoading && items.length > 0 && (
        <div className="grid items-start gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
          <section aria-label={t('balances.listLabel')} className="space-y-3">
            <p className="text-sm text-[var(--color-muted)]">
              {totals.length === 0 ? (
                t('balances.nothingDue')
              ) : (
                <>
                  {t('balances.totalDue')}{' '}
                  {totals.map(({ currency: c, total }, i) => (
                    <span key={c}>
                      {i > 0 && ' · '}
                      <MoneyText value={total} currency={c} decimals={2} className="font-medium tabular-nums text-[var(--color-text)]" />
                    </span>
                  ))}
                </>
              )}
            </p>
            <div className="flex items-center gap-2">
              <label htmlFor="owner-balances-sort" className="shrink-0 text-xs font-medium text-[var(--color-muted)]">
                {t('balances.sort')}
              </label>
              <Select id="owner-balances-sort" value={sort} onChange={(e) => list.setFilter('sortBy', e.target.value === 'name' ? '' : e.target.value)} className="min-w-0 flex-1">
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {t(`balances.sortBy.${s}`)}
                  </option>
                ))}
              </Select>
            </div>
            <ul
              aria-busy={list.isFetching}
              className="divide-y divide-[var(--color-border)] overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)]"
            >
              {items.map((b) => {
                const key = keyOf(b);
                const current = key === selected;
                return (
                  <li
                    key={key}
                    className={cn(
                      'relative px-4 py-3 transition-colors hover:bg-[var(--color-surface-sunken)]',
                      current && 'bg-[var(--color-surface-sunken)]',
                    )}
                  >
                    {current && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-[var(--color-brand-500)]" />}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          href={`/locadores/${b.personId}?currency=${b.currency}`}
                          aria-current={current ? 'true' : undefined}
                          onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                            // Ctrl, Cmd, Mayús o clic central abren el enlace como en cualquier página.
                            if (!isWide() || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                            e.preventDefault();
                            setSelected(key);
                          }}
                          className="block truncate font-medium text-[var(--color-text)] after:absolute after:inset-0 hover:underline"
                        >
                          {b.deletedAt ? `${b.name} ${tCommon('deletedSuffix')}` : b.name}
                        </Link>
                        <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                          {b.currency} · {t('balances.columns.payoutDue')}{' '}
                          <MoneyText value={b.payoutDue} currency={b.currency} decimals={2} className="tabular-nums text-[var(--color-text)]" />
                        </p>
                        {Math.abs(Number(b.custody)) > 0.004 && (
                          <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                            {t('balances.columns.custody')}{' '}
                            <MoneyText value={b.custody} currency={b.currency} decimals={2} className="tabular-nums text-[var(--color-text)]" />
                          </p>
                        )}
                      </div>
                      <BalanceAmount value={b.balance} currency={b.currency} className="shrink-0" />
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--color-muted)]">
                      {b.lastStatement ? (
                        <Link
                          href={`/estados-de-cuenta/${b.lastStatement.id}`}
                          className="relative z-10 inline-flex items-center gap-2 hover:underline"
                        >
                          <span>
                            {t('balances.columns.lastStatement')}: {formatPeriod(`${periodOf(b.lastStatement.period)}-01T00:00:00.000Z`)}
                          </span>
                          <StatusBadge domain="estadoCuenta" status={b.lastStatement.status} />
                        </Link>
                      ) : (
                        t('balances.noStatement')
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>
            <PaginationBar page={list.page} totalPages={list.totalPages} total={list.total} limit={LIMIT} onPageChange={list.setPage} />
          </section>

          {active && (
            <div className="hidden min-w-0 xl:block">
              <OwnerLedger key={keyOf(active)} personId={active.personId} initialCurrency={active.currency} embedded />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
