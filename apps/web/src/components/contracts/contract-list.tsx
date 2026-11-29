'use client';

import { useTranslations } from 'next-intl';
import { ContractStatus, AdjustmentType } from '@realfy/shared';
import { Link } from '@/i18n/navigation';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Icon } from '@/components/ui/icon';
import { Select } from '@/components/ui/select';
import { inputStyles } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/pagination';
import { MultiSelectFilter, joinMulti, parseMulti } from '@/components/ui/multi-select-filter';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/permissions';
import { usePaginatedList } from '@/hooks/use-paginated-list';
import { ContractListHeader, ContractRow, ContractRowsSkeleton, type ContractItem } from './contract-row';

/* ──────────── Filters ──────────── */

/** `status` y `adjustmentType` guardan las opciones elegidas separadas por comas; el orden vacío es el de la API. */
const INITIAL_FILTERS = {
  status: '',
  adjustmentType: '',
  search: '',
  endDateFrom: '',
  endDateTo: '',
  sortBy: '',
  sortOrder: '',
};

const SEARCH_FILTERS = ['search'] as const;

const LIMIT = 12;

/** Órdenes elegibles: lo más reciente primero, salvo el vencimiento, que va del más próximo al más lejano. */
const SORTS = {
  createdAt: { sortBy: '', sortOrder: '' },
  startDate: { sortBy: 'startDate', sortOrder: 'desc' },
  endDate: { sortBy: 'endDate', sortOrder: 'asc' },
} as const;
type SortKey = keyof typeof SORTS;

/* ──────────── Main Component ──────────── */

export function ContractList() {
  const t = useTranslations('contracts');
  const tFilters = useTranslations('contracts.filters');
  const tCommon = useTranslations('common');

  const list = usePaginatedList<ContractItem, typeof INITIAL_FILTERS>({
    key: 'contracts',
    path: '/contracts',
    limit: LIMIT,
    initialFilters: INITIAL_FILTERS,
    syncUrl: true,
    debounce: SEARCH_FILTERS,
  });
  const { filters, isDirty: hasFilters, items } = list;

  const canCreate = useCan('contracts.manage');
  const sortKey: SortKey = (filters.sortBy || 'createdAt') as SortKey;

  function changeSort(key: SortKey) {
    list.setFilter('sortBy', SORTS[key].sortBy);
    list.setFilter('sortOrder', SORTS[key].sortOrder);
  }

  const firstLoad = list.isLoading;
  const loading = list.isFetching;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
        </div>
        {canCreate && (
          <Link
            href={'/contracts/new'}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-600 active:bg-brand-700 sm:w-auto"
          >
            <Icon name="plus" className="h-4 w-4" strokeWidth={2.25} />
            {t('newContract')}
          </Link>
        )}
      </div>

      {/* Filters */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Icon
              name="search"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]"
              strokeWidth={1.75}
            />
            <input
              id="filter-search"
              type="search"
              value={filters.search}
              onChange={(e) => list.setFilter('search', e.target.value)}
              placeholder={t('list.searchPlaceholder')}
              aria-label={t('list.searchLabel')}
              className={inputStyles({ className: 'pl-10' })}
            />
          </div>
          <Select
            id="sort-contracts"
            aria-label={t('list.sort')}
            title={t('list.sort')}
            value={sortKey}
            onChange={(e) => changeSort(e.target.value as SortKey)}
            className="sm:w-52"
          >
            {(Object.keys(SORTS) as SortKey[]).map((key) => (
              <option key={key} value={key}>
                {t('list.sort')}: {t(`list.sortBy.${key}`)}
              </option>
            ))}
          </Select>
          {hasFilters && (
            <button
              type="button"
              onClick={list.reset}
              title={tFilters('clear')}
              className="shrink-0 rounded-lg px-3 py-2 text-sm text-[var(--color-muted)] underline-offset-2 transition-colors hover:text-[var(--color-text)] hover:underline"
            >
              {t('list.clear')}
            </button>
          )}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-x-8">
          <MultiSelectFilter
            label={tFilters('status')}
            options={Object.values(ContractStatus).map((s) => ({ value: s, label: t(`statuses.${s}`) }))}
            value={parseMulti(filters.status)}
            onChange={(next) => list.setFilter('status', joinMulti(next))}
          />
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-[var(--color-muted)]">
              {tFilters('endDateFrom')}
              <input
                type="date"
                value={filters.endDateFrom}
                onChange={(e) => list.setFilter('endDateFrom', e.target.value)}
                className={inputStyles({ className: 'h-9 w-40' })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--color-muted)]">
              {tFilters('endDateTo')}
              <input
                type="date"
                min={filters.endDateFrom || undefined}
                value={filters.endDateTo}
                onChange={(e) => list.setFilter('endDateTo', e.target.value)}
                className={inputStyles({ className: 'h-9 w-40' })}
              />
            </label>
          </div>
          <MultiSelectFilter
            label={tFilters('adjustmentType')}
            options={Object.values(AdjustmentType).map((at) => ({ value: at, label: t(`adjustmentTypes.${at}`) }))}
            value={parseMulti(filters.adjustmentType)}
            onChange={(next) => list.setFilter('adjustmentType', joinMulti(next))}
          />
        </div>
      </div>

      {list.error != null && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}

      {list.error == null && firstLoad && (
        <div
          role="status"
          aria-label={tCommon('loading')}
          className="overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-sm"
        >
          <ContractListHeader />
          <ContractRowsSkeleton />
        </div>
      )}

      {list.error == null &&
        !firstLoad &&
        items.length === 0 &&
        (hasFilters ? (
          <EmptyState
            variant="filtered"
            iconName="search"
            title={tCommon('noResults')}
            subtitle={t('empty.filtered')}
            action={
              <button
                type="button"
                onClick={list.reset}
                className="rounded-[var(--radius-lg)] border border-[var(--color-border)] px-4 py-2 text-sm text-[var(--color-text)] transition-colors hover:bg-[var(--color-bg)]"
              >
                {tFilters('clear')}
              </button>
            }
          />
        ) : (
          <EmptyState
            iconName="contracts"
            title={t('empty.title')}
            subtitle={t('empty.description')}
            steps={[t('empty.step1'), t('empty.step2'), t('empty.step3')]}
            action={
              canCreate && (
                <Link
                  href={'/contracts/new'}
                  className="inline-flex items-center gap-2 rounded-[var(--radius-lg)] bg-[var(--color-brand-500)] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[var(--color-brand-600)]"
                >
                  {t('newContract')}
                </Link>
              )
            }
          />
        ))}

      {list.error == null && !firstLoad && items.length > 0 && (
        <section
          aria-label={t('title')}
          className="overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-sm"
        >
          <ContractListHeader />
          <ul
            className={cn(
              'divide-y divide-[var(--color-border)]',
              loading && 'pointer-events-none opacity-60 transition-opacity duration-200',
            )}
          >
            {items.map((contract) => (
              <ContractRow key={contract.id} contract={contract} />
            ))}
          </ul>
          <p className="border-t border-[var(--color-border)] px-5 py-2.5 text-xs text-[var(--color-muted)]">
            {t('list.count', { count: list.total })}
          </p>
        </section>
      )}

      {!firstLoad && (
        <PaginationBar
          page={list.page}
          totalPages={list.totalPages}
          total={list.total}
          limit={LIMIT}
          onPageChange={list.setPage}
        />
      )}
    </div>
  );
}
