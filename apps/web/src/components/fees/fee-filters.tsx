'use client';

import { useTranslations } from 'next-intl';
import { FEE_KINDS, FEE_PAYER_ROLES } from '@/lib/fees';
import type { DataTablePagination } from '@/components/ui/data-table';
import { inputStyles } from '@/components/ui/input';
import { MultiSelectFilter, joinMulti, parseMulti } from '@/components/ui/multi-select-filter';

/** Un `type` (no una interfaz) para que sirva como filtros de `usePaginatedList`. */
export type FeeFilterValues = {
  kind: string;
  status: string;
  payerRole: string;
  period: string;
};

export const EMPTY_FEE_FILTERS: FeeFilterValues = { kind: '', status: '', payerRole: '', period: '' };

type FilterName = keyof FeeFilterValues & string;

interface Props {
  idPrefix: string;
  values: FeeFilterValues;
  onFilter: (name: FilterName, value: string) => void;
  /** Estados que se ofrecen y la clave i18n de su etiqueta (los del honorario o los de la cuota). */
  statuses: readonly string[];
  statusLabel: (status: string) => string;
}

/** Filtros de los listados de honorarios y de cuotas: operación, estado, quién paga y mes. */
export function FeeFilters({ idPrefix, values, onFilter, statuses, statusLabel }: Props) {
  const t = useTranslations('fees');
  const id = (name: string) => `${idPrefix}-${name}`;
  const label = (name: string) => (
    <label htmlFor={id(name)} className="text-xs font-medium text-[var(--color-muted)]">
      {t(`filters.${name}`)}
    </label>
  );

  return (
    <div className="flex flex-wrap items-end gap-4">
      <MultiSelectFilter
        label={t('filters.kind')}
        options={FEE_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
        value={parseMulti(values.kind)}
        onChange={(next) => onFilter('kind', joinMulti(next))}
      />
      <MultiSelectFilter
        label={t('filters.status')}
        options={statuses.map((s) => ({ value: s, label: statusLabel(s) }))}
        value={parseMulti(values.status)}
        onChange={(next) => onFilter('status', joinMulti(next))}
      />
      <MultiSelectFilter
        label={t('filters.payerRole')}
        options={FEE_PAYER_ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) }))}
        value={parseMulti(values.payerRole)}
        onChange={(next) => onFilter('payerRole', joinMulti(next))}
      />
      <div className="flex flex-col gap-1">
        {label('period')}
        <input
          id={id('period')}
          type="month"
          value={values.period}
          onChange={(e) => onFilter('period', e.target.value)}
          className={inputStyles({ className: 'w-44' })}
        />
      </div>
    </div>
  );
}


/** Paginación de un listado de `usePaginatedList`; sin barra si entra en una página. */
export function listPagination(list: {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  setPage: (page: number) => void;
}): DataTablePagination | undefined {
  return list.totalPages > 1
    ? { page: list.page, totalPages: list.totalPages, total: list.total, limit: list.limit, onPageChange: list.setPage }
    : undefined;
}
