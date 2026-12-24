'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { CHARGE_KINDS, CHARGE_STATUSES, CHARGE_TARGETS, type ChargesResponse } from '@/lib/charges';
import { useCan } from '@/lib/permissions';
import { currentMonth } from '@/lib/service-bills';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { inputStyles } from '@/components/ui/input';
import { ChargeBulkEntry } from './charge-bulk-entry';
import { ChargeQuickAdd } from './charge-quick-add';
import { ChargeTable } from './charge-table';
import { useChargeTargets } from './use-charge-targets';
import { MultiSelectFilter, joinMulti, parseMulti } from '@/components/ui/multi-select-filter';

const LIMIT = 50;

/**
 * Centro de carga: los gastos del mes (reparaciones, expensas extraordinarias, devoluciones, honorarios por gestión)
 * que se imputan al inquilino en su próxima liquidación o al locador en su estado. Un gasto que supera el umbral de
 * anticipo queda marcado para pedir el pago por adelantado en lugar de entrar solo en la liquidación.
 */
export function ChargeCenter() {
  const t = useTranslations('charges');
  const canManage = useCan('charges.manage');
  const targets = useChargeTargets(canManage);

  const [status, setStatus] = useState('Pendiente');
  const [chargedTo, setChargedTo] = useState('');
  const [kind, setKind] = useState('');
  const [period, setPeriod] = useState('');
  const [upfrontOnly, setUpfrontOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ChargesResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (status) params.set('status', status);
      if (chargedTo) params.set('chargedTo', chargedTo);
      // La clase se filtra en el servidor (DEF-260): sobre la página dejaba afuera los cargos de las siguientes.
      if (kind) params.set('kind', kind);
      if (period) params.set('period', period);
      if (upfrontOnly) params.set('requiresUpfront', 'true');
      setData(await apiClient<ChargesResponse>(`/charges?${params.toString()}`));
    } catch (err) {
      setError(err);
      setData(null);
    }
  }, [status, chargedTo, kind, period, upfrontOnly, page]);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load, version]);

  if (!canManage) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-sm text-[var(--color-muted)]">{t('forbidden')}</p>
      </div>
    );
  }

  const refresh = () => setVersion((v) => v + 1);
  const visible = data?.items ?? [];
  const hasFilters = status !== 'Pendiente' || !!chargedTo || !!kind || !!period || upfrontOnly;
  const filter = (apply: () => void) => {
    apply();
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setShowBulk((v) => !v)} aria-expanded={showBulk}>
            {showBulk ? t('bulk.hide') : t('bulk.show')}
          </Button>
          <Button type="button" onClick={() => setShowAdd(true)}>
            {t('add')}
          </Button>
        </div>
      </header>

      {targets.error != null && <ErrorNotice error={targets.error} fallback={t('targetsError')} />}

      {showBulk && (
        <ChargeBulkEntry
          contracts={targets.contracts}
          onSaved={() => {
            refresh();
          }}
        />
      )}

      <div className="space-y-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <MultiSelectFilter
            label={t('filters.status')}
            options={CHARGE_STATUSES.map((s) => ({ value: s, label: t(`statuses.${s}`) }))}
            value={parseMulti(status)}
            onChange={(next) => filter(() => setStatus(joinMulti(next)))}
          />
          <MultiSelectFilter
            label={t('filters.chargedTo')}
            options={CHARGE_TARGETS.map((c) => ({ value: c, label: t(`targets.${c}`) }))}
            value={parseMulti(chargedTo)}
            onChange={(next) => filter(() => setChargedTo(joinMulti(next)))}
          />
          <MultiSelectFilter
            label={t('filters.kind')}
            options={CHARGE_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
            value={parseMulti(kind)}
            onChange={(next) => filter(() => setKind(joinMulti(next)))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--color-border)] pt-3">
          <div className="flex items-center gap-2">
            <label htmlFor="charges-period" className="text-xs font-medium text-[var(--color-muted)]">
              {t('filters.period')}
            </label>
            <input
              id="charges-period"
              type="month"
              value={period}
              placeholder={currentMonth()}
              onChange={(e) => filter(() => setPeriod(e.target.value))}
              className={inputStyles({ className: 'w-44' })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-[var(--color-text)]">
            <input
              type="checkbox"
              checked={upfrontOnly}
              onChange={(e) => filter(() => setUpfrontOnly(e.target.checked))}
            />
            {t('filters.upfrontOnly')}
          </label>
        </div>
      </div>

      <ChargeTable
        items={visible}
        filtered={hasFilters}
        loading={data === null && error == null}
        error={error}
        canManage={canManage}
        onChanged={refresh}
        pagination={
          data && data.totalPages > 1
            ? { page: data.page, totalPages: data.totalPages, total: data.total, limit: data.limit, onPageChange: setPage }
            : undefined
        }
        emptyAction={
          <Button type="button" size="sm" onClick={() => setShowAdd(true)}>
            {t('add')}
          </Button>
        }
      />
      <p className="text-xs text-[var(--color-muted)]">{t('lateNote')}</p>

      {showAdd && (
        <ChargeQuickAdd
          onClose={() => setShowAdd(false)}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
