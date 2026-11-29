'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useCan } from '@/lib/permissions';
import { apiClient } from '@/lib/api-client';
import { TicketStatus, TicketPriority } from '@realfy/shared';
import { StatusBadge } from '@/components/ui/status-badge';
import { TicketPriorityBadge } from '@/components/tickets/ticket-priority-badge';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { msSince, useElapsedText } from '@/components/tickets/elapsed';
import { EmptyState } from '@/components/ui/empty-state';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { formatLocalDate } from '@/lib/format';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';

type GroupKey = 'overdue' | 'open' | 'closed';

interface UserOption {
  id: string;
  firstName: string;
  lastName: string;
}

interface NamedOption {
  id: string;
  name?: string;
  title?: string;
}

interface TicketItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  slaDeadline?: string;
  group?: GroupKey;
  assignedTo?: { id: string; firstName: string; lastName: string };
  category?: { id: string; name: string };
  property?: { id: string; title: string };
  visibleToTenant?: boolean;
  createdAt: string;
}

interface ListResponse {
  data: TicketItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    groupTotals?: Record<GroupKey, number>;
  };
}

const PRIORITY_BAR: Record<string, string> = {
  [TicketPriority.Urgente]: 'var(--color-danger)',
  [TicketPriority.Alta]: 'var(--color-warning)',
  [TicketPriority.Media]: 'var(--color-info)',
  [TicketPriority.Baja]: 'var(--color-border)',
};

/* ──────────── Row ──────────── */

function TicketRow({ ticket, now }: { ticket: TicketItem; now: Date }) {
  const group: GroupKey = ticket.group ?? 'open';
  const t = useTranslations('tickets');
  const elapsed = useElapsedText();
  const href = `/tickets/${ticket.id}`;
  const deadline = ticket.slaDeadline ? new Date(ticket.slaDeadline) : null;
  const assignedName = ticket.assignedTo
    ? `${ticket.assignedTo.firstName} ${ticket.assignedTo.lastName}`
    : null;
  const context = [ticket.category?.name || t('card.noCategory'), ticket.property?.title].filter(Boolean).join(' · ');

  let deadlineText: string;
  if (group === 'closed') deadlineText = '';
  else if (!deadline) deadlineText = t('list.noDeadline');
  else if (group === 'overdue') deadlineText = t('list.overdueFor', { time: elapsed(msSince(deadline, now)) });
  else deadlineText = t('list.dueIn', { time: elapsed(msSince(deadline, now)) });

  return (
    <li className="relative">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: PRIORITY_BAR[ticket.priority] ?? 'var(--color-border)' }}
      />
      <Link
        href={href}
        className="grid gap-x-4 gap-y-2 py-3.5 pl-5 pr-4 transition-colors hover:bg-[var(--color-surface-sunken)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 md:grid-cols-[minmax(0,1fr)_11rem_13rem_11rem] md:items-center"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <TicketPriorityBadge priority={ticket.priority} />
            <span className="min-w-0 truncate font-medium text-[var(--color-text)]">{ticket.title}</span>
            <Badge variant={ticket.visibleToTenant ? 'info' : 'neutral'} size="sm">
              {ticket.visibleToTenant ? t('detail.visibleToTenant') : t('detail.internalShort')}
            </Badge>
          </div>
          <p className="mt-1 truncate text-xs text-[var(--color-muted)]">{context}</p>
        </div>

        <div className="flex items-center md:justify-start">
          <StatusBadge domain="ticket" status={ticket.status} />
        </div>

        <div className="min-w-0 text-xs">
          {deadlineText && (
            <p
              className={
                group === 'overdue'
                  ? 'flex items-center gap-1.5 font-medium text-[var(--color-danger)]'
                  : 'flex items-center gap-1.5 text-[var(--color-text)]'
              }
            >
              <Icon name="clock" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              <span>{deadlineText}</span>
            </p>
          )}
          <p className="mt-0.5 text-[var(--color-muted)]">
            {deadline && group !== 'closed'
              ? t('list.deadlineOn', { date: formatLocalDate(deadline, 'dayMonth') })
              : t('list.openedAgo', { time: elapsed(msSince(ticket.createdAt, now)) })}
          </p>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <Avatar name={assignedName} seed={ticket.assignedTo?.id} size="xs" />
          <span
            className={
              assignedName || group === 'closed'
                ? 'truncate text-xs text-[var(--color-muted)]'
                : 'truncate text-xs font-medium text-[var(--color-warning)]'
            }
          >
            {assignedName || t('card.noAssignee')}
          </span>
        </div>
      </Link>
    </li>
  );
}

function ListSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-[var(--color-border)] px-5 py-4 last:border-b-0">
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="hidden h-4 w-32 md:block" />
          <Skeleton className="hidden h-4 w-28 md:block" />
        </div>
      ))}
    </div>
  );
}

/* ──────────── Page ──────────── */

const filterClass =
  'rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text)] focus:border-brand-500 focus:outline-none';

export default function TicketListPage() {
  const t = useTranslations('tickets');
  const tCommon = useTranslations('common');
  const { user } = useAuth();
  const canCreate = useCan('tickets.manage');

  const [items, setItems] = useState<TicketItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [propertyFilter, setPropertyFilter] = useState<PickerProperty | null>(null);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [groupTotals, setGroupTotals] = useState<Partial<Record<GroupKey, number>>>({});
  const [categories, setCategories] = useState<NamedOption[]>([]);
  const limit = 20;

  // Opciones de los filtros: si alguna no carga, el filtro queda sin opciones y el listado sigue.
  useEffect(() => {
    // Solo quien gestiona tickets puede pedir los usuarios asignables (a los demás les daría 403).
    if (canCreate) {
      void apiClient<UserOption[]>('/tickets/assignable-users')
        .then((list) => setUsers(Array.isArray(list) ? list : []))
        .catch(() => setUsers([]));
    }
    void apiClient<NamedOption[]>('/ticket-categories')
      .then((list) => setCategories(Array.isArray(list) ? list : []))
      .catch(() => setCategories([]));
  }, [canCreate]);

  // El enlace del panel llega con `?status=open`.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    if (fromUrl) setStatusFilter(fromUrl);
  }, []);

  // La búsqueda por texto espera a que se deje de escribir.
  useEffect(() => {
    const id = setTimeout(() => {
      const next = searchInput.trim();
      setSearch((prev) => {
        if (next !== prev) setPage(1);
        return next;
      });
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  // Una respuesta que llega después de otra más nueva (el filtro cambió) se descarta.
  const latestRequest = useRef(0);

  const loadTickets = useCallback(async () => {
    const mine = ++latestRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(limit));
      // "Abiertos" es el filtro del panel de inicio: todo lo que no está resuelto, cerrado ni cancelado.
      if (statusFilter === 'open') params.set('open', 'true');
      else if (statusFilter) params.set('status', statusFilter);
      if (priorityFilter) params.set('priority', priorityFilter);
      if (assigneeFilter) params.set('assignedToUserId', assigneeFilter);
      if (propertyFilter) params.set('propertyId', propertyFilter.id);
      if (categoryFilter) params.set('categoryId', categoryFilter);
      if (search) params.set('q', search);

      const res = await apiClient<ListResponse>(`/tickets?${params.toString()}`);
      if (mine !== latestRequest.current) return;
      setItems(res.data || []);
      setTotal(res.meta?.total || 0);
      setGroupTotals(res.meta?.groupTotals ?? {});
      setLoadFailed(false);
    } catch {
      if (mine !== latestRequest.current) return;
      setItems([]);
      setLoadFailed(true);
    } finally {
      if (mine === latestRequest.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [page, statusFilter, priorityFilter, assigneeFilter, propertyFilter, categoryFilter, search]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const totalPages = Math.ceil(total / limit);
  const from = (page - 1) * limit + 1;
  const to = Math.min(page * limit, total);
  const hasFilters = Boolean(
    statusFilter || priorityFilter || assigneeFilter || propertyFilter || categoryFilter || search,
  );
  const now = new Date();

  // El servidor ya entrega el orden global: se parte en secciones donde cambia el grupo.
  const sections: { group: GroupKey; rows: TicketItem[] }[] = [];
  for (const ticket of items) {
    const group = ticket.group ?? 'open';
    const last = sections[sections.length - 1];
    if (last && last.group === group) last.rows.push(ticket);
    else sections.push({ group, rows: [ticket] });
  }

  function clearFilters() {
    setStatusFilter('');
    setPriorityFilter('');
    setAssigneeFilter('');
    setPropertyFilter(null);
    setCategoryFilter('');
    setSearchInput('');
    setSearch('');
    setPage(1);
  }

  function filterSelect(
    label: string,
    value: string,
    onChange: (v: string) => void,
    children: React.ReactNode,
  ) {
    return (
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setPage(1);
        }}
        className={filterClass}
      >
        {children}
      </select>
    );
  }

  const newTicketLink = (
    <Link href={'/tickets/new'} className="shrink-0">
      <Button variant="primary">
        <Icon name="plus" className="h-4 w-4" strokeWidth={2.25} />
        {t('newTicket')}
      </Button>
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="mt-2 text-sm text-[var(--color-muted)]">{t('subtitle')}</p>
        </div>
        {canCreate && newTicketLink}
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          aria-label={t('filters.search')}
          placeholder={t('filters.searchPlaceholder')}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          maxLength={200}
          className={`${filterClass} w-64`}
        />
        {filterSelect(
          t('filters.status'),
          statusFilter,
          setStatusFilter,
          <>
            <option value="">{t('filters.statusPlaceholder')}</option>
            <option value="open">{t('filters.statusOpen')}</option>
            {Object.values(TicketStatus).map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </>,
        )}
        {filterSelect(
          t('filters.priority'),
          priorityFilter,
          setPriorityFilter,
          <>
            <option value="">{t('filters.priorityPlaceholder')}</option>
            {Object.values(TicketPriority).map((p) => (
              <option key={p} value={p}>
                {t(`priorities.${p}`)}
              </option>
            ))}
          </>,
        )}
        {filterSelect(
          t('filters.assignee'),
          assigneeFilter,
          setAssigneeFilter,
          <>
            <option value="">{t('filters.assigneePlaceholder')}</option>
            {user?.id && <option value={user.id}>{t('filters.mine')}</option>}
            {users
              .filter((u) => u.id !== user?.id)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.firstName} {u.lastName}
                </option>
              ))}
          </>,
        )}
        <div className="w-72">
          <PropertyPicker
            label={t('filters.property')}
            value={propertyFilter}
            onChange={(p) => {
              setPropertyFilter(p);
              setPage(1);
            }}
          />
        </div>
        {filterSelect(
          t('filters.category'),
          categoryFilter,
          setCategoryFilter,
          <>
            <option value="">{t('filters.categoryPlaceholder')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </>,
        )}
        {hasFilters && (
          <Button variant="secondary" size="sm" onClick={clearFilters}>
            {t('filters.clear')}
          </Button>
        )}
      </div>

      {loading && !loaded ? (
        <ListSkeleton />
      ) : loadFailed ? (
        <div role="alert" className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="max-w-sm text-sm text-[var(--color-muted)]">{t('list.loadError')}</p>
          <Button variant="primary" onClick={() => void loadTickets()}>
            {t('list.retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            variant="filtered"
            iconName="search"
            title={tCommon('noResults')}
            subtitle={t('empty.filtered')}
            action={
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                {t('filters.clear')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            iconName="tickets"
            title={t('empty.title')}
            subtitle={t('empty.subtitle')}
            steps={canCreate ? [t('empty.step1'), t('empty.step2'), t('empty.step3')] : undefined}
            action={canCreate ? newTicketLink : undefined}
          />
        )
      ) : (
        <div className={loading ? 'space-y-6 opacity-60 transition-opacity' : 'space-y-6 transition-opacity'}>
          {sections.map(({ group, rows }, index) => (
            <section key={`${group}-${index}`} aria-label={t(`list.groups.${group}`)}>
              <h2 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-[var(--color-text)]">
                <span className={group === 'overdue' ? 'text-[var(--color-danger)]' : undefined}>
                  {t(`list.groups.${group}`)}
                </span>
                <span className="text-xs font-normal tabular-nums text-[var(--color-muted)]">{groupTotals[group] ?? rows.length}</span>
              </h2>
              <ul className="divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
                {rows.map((ticket) => (
                  <TicketRow key={ticket.id} ticket={ticket} now={now} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-[var(--color-muted)]">
            {t('pagination.showing', { from, to, total })}
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              {t('pagination.prev')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              {t('pagination.next')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
