'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { usePaginatedList } from '@/hooks/use-paginated-list';
import { useCan, useCanRead } from '@/lib/permissions';
import { formatDateTime } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Input } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/pagination';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { auditDetail } from './audit-diff';

interface AuditEntry {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  entity: string;
  entityId: string | null;
  changes: unknown;
  createdAt: string;
  user: { id: string; email: string; firstName: string; lastName: string } | null;
}

interface TeamUser {
  id: string;
  firstName: string;
  lastName: string;
}

const LIMIT = 20;
const INITIAL = { entity: '', action: '', userId: '', from: '', to: '' };
const ACTIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;

const ACTION_TONE = { CREATE: 'success', UPDATE: 'info', DELETE: 'danger' } as const;

/** El detalle de un registro: qué campos cambiaron, con su valor anterior y el posterior. */
function EntryDetail({ entry }: { entry: AuditEntry }) {
  const t = useTranslations('audit');
  const detail = auditDetail(entry.changes);
  if (detail.rows.length === 0) return <p className="text-sm text-[var(--color-muted)]">{t('detail.none')}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs text-[var(--color-muted)]">
            <th scope="col" className="py-1 pr-4 font-medium">{t('detail.field')}</th>
            {detail.hasState && <th scope="col" className="py-1 pr-4 font-medium">{t('detail.before')}</th>}
            <th scope="col" className="py-1 font-medium">{detail.hasState ? t('detail.after') : t('detail.value')}</th>
          </tr>
        </thead>
        <tbody>
          {detail.rows.map((row) => (
            <tr key={row.field} className="border-t border-[var(--color-border)] align-top">
              <th scope="row" className="py-1 pr-4 font-medium text-[var(--color-text)]">{row.field}</th>
              {detail.hasState && (
                <td className="break-all py-1 pr-4 text-[var(--color-muted)]">{row.before ?? t('detail.empty')}</td>
              )}
              <td className="break-all py-1 text-[var(--color-text)]">{row.after ?? t('detail.empty')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Registro de auditoría, de solo lectura: lista paginada en el servidor con filtros por entidad, acción, persona
 * y fechas, y el detalle de cada registro con lo que cambió. Los datos sensibles llegan enmascarados según el
 * rol de quien consulta.
 */
export function AuditLogScreen() {
  const t = useTranslations('audit');
  const tCommon = useTranslations('common');
  const allowed = useCan('audit.view');
  const readable = useCanRead('audit');
  const list = usePaginatedList<AuditEntry, typeof INITIAL>({
    key: 'audit-logs',
    path: '/audit-logs',
    limit: LIMIT,
    initialFilters: INITIAL,
    enabled: allowed && readable,
    syncUrl: true,
  });

  const [entities, setEntities] = useState<string[]>([]);
  const [team, setTeam] = useState<TeamUser[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!allowed || !readable) return;
    // Los filtros se arman aparte: si fallan, la lista sigue funcionando sin ellos.
    void apiClient<string[]>('/audit-logs/entities').then((r) => setEntities(Array.isArray(r) ? r : [])).catch(() => setEntities([]));
    void apiClient<TeamUser[] | { items?: TeamUser[] }>('/users')
      .then((r) => setTeam(Array.isArray(r) ? r : (r?.items ?? [])))
      .catch(() => setTeam([]));
  }, [allowed, readable]);

  if (!allowed || !readable) {
    return <EmptyState iconName="shield" title={t('forbidden')} subtitle={t('forbiddenHint')} />;
  }

  const entityLabel = (name: string) => (t.has(`entities.${name}`) ? t(`entities.${name}`) : name);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">{t('title')}</h1>
        <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1 text-xs font-medium text-[var(--color-muted)]">
          {t('filters.entity')}
          <Select value={list.filters.entity} onChange={(e) => list.setFilter('entity', e.target.value)}>
            <option value="">{t('filters.entityPlaceholder')}</option>
            {entities.map((name) => (
              <option key={name} value={name}>{entityLabel(name)}</option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs font-medium text-[var(--color-muted)]">
          {t('filters.action')}
          <Select value={list.filters.action} onChange={(e) => list.setFilter('action', e.target.value)}>
            <option value="">{t('filters.actionPlaceholder')}</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>{t(`actions.${a}`)}</option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs font-medium text-[var(--color-muted)]">
          {t('filters.user')}
          <Select value={list.filters.userId} onChange={(e) => list.setFilter('userId', e.target.value)}>
            <option value="">{t('filters.userPlaceholder')}</option>
            {team.map((u) => (
              <option key={u.id} value={u.id}>{`${u.firstName} ${u.lastName}`}</option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs font-medium text-[var(--color-muted)]">
          {t('filters.dateFrom')}
          <Input type="date" value={list.filters.from} max={list.filters.to || undefined} onChange={(e) => list.setFilter('from', e.target.value)} />
        </label>
        <label className="space-y-1 text-xs font-medium text-[var(--color-muted)]">
          {t('filters.dateTo')}
          <Input type="date" value={list.filters.to} min={list.filters.from || undefined} onChange={(e) => list.setFilter('to', e.target.value)} />
        </label>
        {list.isDirty && (
          <div className="sm:col-span-2 lg:col-span-5">
            <Button variant="ghost" size="sm" onClick={list.reset}>
              {t('filters.clear')}
            </Button>
          </div>
        )}
      </div>

      {list.error != null ? (
        <ErrorNotice error={list.error} fallback={t('loadError')} onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : list.items.length === 0 ? (
        <EmptyState
          variant={list.isDirty ? 'filtered' : 'default'}
          iconName="scroll"
          title={list.isDirty ? tCommon('noResults') : t('noEntries')}
        />
      ) : (
        <>
          <ul
            aria-label={t('title')}
            className={`divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ${list.isFetching ? 'opacity-60' : ''}`}
          >
            {list.items.map((entry) => {
              const expanded = open === entry.id;
              return (
                <li key={entry.id} className="space-y-3 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge variant={ACTION_TONE[entry.action]}>{t(`actions.${entry.action}`)}</Badge>
                    <span className="font-medium text-[var(--color-text)]">{entityLabel(entry.entity)}</span>
                    {entry.entityId && (
                      <span className="max-w-[10rem] truncate text-xs text-[var(--color-muted)]" title={entry.entityId}>
                        {t('table.entityId')}: {entry.entityId}
                      </span>
                    )}
                    <span className="text-xs text-[var(--color-muted)]">
                      {entry.user ? `${entry.user.firstName} ${entry.user.lastName}` : t('system')}
                    </span>
                    <span className="ml-auto text-xs tabular-nums text-[var(--color-muted)]">
                      {formatDateTime(entry.createdAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? null : entry.id)}
                    >
                      {expanded ? t('table.hideDetails') : t('table.showDetails')}
                    </Button>
                  </div>
                  {expanded && <EntryDetail entry={entry} />}
                </li>
              );
            })}
          </ul>
          <PaginationBar page={list.page} totalPages={list.totalPages} total={list.total} limit={LIMIT} onPageChange={list.setPage} />
        </>
      )}
    </div>
  );
}
