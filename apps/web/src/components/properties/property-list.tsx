'use client';

import { useTranslations } from 'next-intl';
import {
  PropertyType,
  PropertyOperationType,
  PropertyState,
} from '@realfy/shared';
import { Link } from '@/i18n/navigation';
import { PropertyStateBadge } from './property-state-badge';
import { PropertyTypeBadge } from './property-type-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { EntityCard } from '@/components/ui/entity-card';
import { CardGrid } from '@/components/ui/card-grid';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { PaginationBar } from '@/components/ui/pagination';
import { inputStyles } from '@/components/ui/input';
import { MultiSelectFilter, joinMulti, parseMulti } from '@/components/ui/multi-select-filter';
import { ExportButtons } from '../import/export-buttons';
import { formatMoney } from '@/lib/format';
import { hasPhoto, usePhotoSrc } from '@/lib/property-photo';
import { useCan } from '@/lib/permissions';
import { useQueryClient } from '@tanstack/react-query';
import { DeletedViewToggle, type DeletedView } from '@/components/restore/deleted-view-toggle';
import { DeletedRowInfo } from '@/components/restore/deleted-row-info';
import { usePaginatedList } from '@/hooks/use-paginated-list';

/* ──────────── Types ──────────── */

interface PropertyOperation {
  id: string;
  operationType: string;
  state: string;
  price?: string | number;
  currency?: string;
}

interface PropertyMedia {
  id: string;
  /** Dirección directa de una foto anterior al almacén cifrado; las nuevas traen solo `fileId`. */
  url?: string | null;
  thumbnailUrl?: string | null;
  fileId?: string | null;
  isPrimary: boolean;
  sortOrder: number;
}

interface PropertyItem {
  id: string;
  title: string;
  type: string;
  street?: string;
  number?: string | null;
  city?: string;
  province?: string;
  /** Superficie en m². La API la expone como `area`. */
  area?: number;
  rooms?: number;
  bedrooms?: number;
  /** Precio de referencia de la ficha, usado cuando la operación no fija uno. */
  price?: string | number;
  currency?: string;
  operations: PropertyOperation[];
  media: PropertyMedia[];
  isActive: boolean;
  createdAt: string;
  deletedAt?: string | null;
  deletedBy?: { id: string; name: string } | null;
}

/* ──────────── Filters ──────────── */

/** `type`, `operationType` y `state` guardan las opciones elegidas separadas por comas. */
const INITIAL_FILTERS = {
  search: '',
  type: '',
  operationType: '',
  state: '',
  city: '',
  /** `only`: la vista de eliminados. */
  deleted: '',
};

const TEXT_FILTERS = ['search', 'city'] as const;

const LIMIT = 12;

/**
 * La operación que la tarjeta destaca: la que cumple lo filtrado (operación y estado elegidos, que la API
 * busca sobre una misma operación); sin filtro o sin coincidencia, la primera.
 */
export function pickOperation(
  operations: readonly PropertyOperation[],
  operationTypes: readonly string[],
  states: readonly string[],
): PropertyOperation | undefined {
  const match = operations.find(
    (op) =>
      (operationTypes.length === 0 || operationTypes.includes(op.operationType)) &&
      (states.length === 0 || states.includes(op.state)),
  );
  return match ?? operations[0];
}

/* ──────────── Card ──────────── */

function PropertyCard({
  property,
  operationTypes,
  states,
  onRestored,
}: {
  property: PropertyItem;
  operationTypes: readonly string[];
  states: readonly string[];
  onRestored?: () => void;
}) {
  const t = useTranslations('properties');
  const primaryOp = pickOperation(property.operations, operationTypes, states);
  const photos = property.media || [];
  const coverPhoto = photos.find((m) => m.isPrimary) ?? photos[0] ?? null;
  const cover = hasPhoto(coverPhoto);
  // Una foto del almacén cifrado se baja con la sesión; una anterior usa su dirección directa.
  const coverSrc = usePhotoSrc(coverPhoto, 'thumb');

  // "Guatemala 4521, CABA": calle con altura, y la provincia solo si no repite la ciudad.
  const address = [
    [property.street, property.number].filter(Boolean).join(' '),
    property.city,
    property.province !== property.city ? property.province : null,
  ]
    .filter(Boolean)
    .join(', ');
  /* La operación puede fijar su propio precio (p. ej. venta y alquiler con
     valores distintos); si no lo hace, vale el precio de referencia de la ficha. */
  const price = primaryOp?.price ?? property.price;
  const currency = primaryOp?.currency || property.currency || 'ARS';
  const href = `/properties/${property.id}`;

  const specs: Array<{ icon?: 'mapPin'; label: string }> = [];
  if (property.rooms) specs.push({ label: t('card.rooms', { count: property.rooms }) });
  if (property.bedrooms) specs.push({ label: t('card.bedrooms', { count: property.bedrooms }) });
  if (property.area) specs.push({ label: `${property.area} m²` });
  if (property.city) specs.push({ icon: 'mapPin', label: property.city });

  /* The card states what's blocking this listing, so the grid doubles as a
     worklist instead of just a catalogue. */
  const blocker = !cover
    ? { tone: 'warning' as const, icon: 'image' as const, text: t('card.needsPhotos') }
    : !price
      ? { tone: 'warning' as const, icon: 'alert' as const, text: t('card.needsPrice') }
      : null;

  return (
    <EntityCard href={href} label={property.title} featured>
      <EntityCard.Cover
        src={coverSrc ?? null}
        alt={property.title}
        seed={property.id}
        icon="properties"
        aspect="aspect-[3/2]"
        topLeft={<PropertyTypeBadge type={property.type} onCover />}
        topRight={primaryOp && <PropertyStateBadge state={primaryOp.state} onCover />}
        bottomLeft={
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white drop-shadow-sm">
            {property.title}
          </h3>
        }
        bottomRight={
          photos.length > 0 && (
            <Badge onCover>
              <Icon name="image" className="h-3 w-3" strokeWidth={2} />
              {photos.length}
            </Badge>
          )
        }
      />

      <EntityCard.Body>
        <div className="flex items-start justify-between gap-2">
          {price ? (
            <EntityCard.Amount
              value={formatMoney(price, currency)}
              hint={primaryOp && t(`operationTypes.${primaryOp.operationType}`)}
            />
          ) : (
            <EntityCard.Amount value={t('card.noPrice')} tone="muted" />
          )}
        </div>

        <EntityCard.Meta items={specs.length ? specs : [{ icon: 'mapPin', label: address || t('card.noAddress') }]} />

        <DeletedRowInfo
          kind="property"
          id={property.id}
          name={property.title}
          deletedAt={property.deletedAt}
          deletedBy={property.deletedBy}
          onRestored={onRestored}
        />

        {blocker && !property.deletedAt && (
          <EntityCard.Alert tone={blocker.tone} icon={blocker.icon}>
            {blocker.text}
          </EntityCard.Alert>
        )}
      </EntityCard.Body>

      <EntityCard.Footer>
        <p className="min-w-0 truncate text-[11px] text-[var(--color-muted)]">
          {address || t('card.noAddress')}
        </p>
        <EntityCard.Actions>
          <EntityCard.Action href={href} icon="arrowRight" variant="ghost">
            {t('card.view')}
          </EntityCard.Action>
        </EntityCard.Actions>
      </EntityCard.Footer>
    </EntityCard>
  );
}

/* ──────────── Main Component ──────────── */

export function PropertyList() {
  const t = useTranslations('properties');
  const tFilters = useTranslations('properties.filters');
  const tCommon = useTranslations('common');

  const list = usePaginatedList<PropertyItem, typeof INITIAL_FILTERS>({
    key: 'properties',
    path: '/properties',
    limit: LIMIT,
    initialFilters: INITIAL_FILTERS,
    syncUrl: true,
    debounce: TEXT_FILTERS,
  });
  const { filters, isDirty: hasFilters, items } = list;
  const operationTypes = parseMulti(filters.operationType);
  const states = parseMulti(filters.state);

  const canCreate = useCan('properties.manage');
  const canSeeDeleted = useCan('properties.restore');
  const queryClient = useQueryClient();
  const view: DeletedView = filters.deleted === 'only' ? 'deleted' : 'active';
  const onRestored = () => void queryClient.invalidateQueries({ queryKey: ['properties'] });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="h1">{t('title')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <ExportButtons entityPath="properties" />
          {canCreate && (
            <Link
              href={'/properties/new'}
              className="w-full sm:w-auto px-4 py-2.5 rounded-lg bg-brand-500 text-white text-sm font-medium hover:bg-brand-600 active:bg-brand-700 transition-colors shadow-sm flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              {t('newProperty')}
            </Link>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <div>
            <label htmlFor="filter-search" className="mb-1 block text-xs font-medium text-slate-500">
              {tFilters('search')}
            </label>
            <input
              id="filter-search"
              type="search"
              value={filters.search}
              onChange={(e) => list.setFilter('search', e.target.value)}
              placeholder={tFilters('searchPlaceholder')}
              className={inputStyles()}
            />
          </div>
          <div>
            <label htmlFor="filter-city" className="mb-1 block text-xs font-medium text-slate-500">
              {tFilters('city')}
            </label>
            <input
              id="filter-city"
              type="text"
              value={filters.city}
              onChange={(e) => list.setFilter('city', e.target.value)}
              placeholder={tFilters('cityPlaceholder')}
              className={inputStyles()}
            />
          </div>
          {hasFilters && (
            <div className="flex items-end">
              <button
                type="button"
                onClick={list.reset}
                aria-label={tFilters('clear')}
                title={tFilters('clear')}
                className="h-11 rounded-lg border border-slate-200 px-3 text-xs text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:gap-x-8">
          {canSeeDeleted && (
            <DeletedViewToggle value={view} onChange={(next) => list.setFilter('deleted', next === 'deleted' ? 'only' : '')} />
          )}
          <MultiSelectFilter
            label={tFilters('type')}
            options={Object.values(PropertyType).map((pt) => ({ value: pt, label: t(`types.${pt}`) }))}
            value={parseMulti(filters.type)}
            onChange={(next) => list.setFilter('type', joinMulti(next))}
          />
          <MultiSelectFilter
            label={tFilters('operationType')}
            options={Object.values(PropertyOperationType).map((ot) => ({ value: ot, label: t(`operationTypes.${ot}`) }))}
            value={operationTypes}
            onChange={(next) => list.setFilter('operationType', joinMulti(next))}
          />
          <MultiSelectFilter
            label={tFilters('state')}
            options={Object.values(PropertyState).map((st) => ({ value: st, label: t(`states.${st}`) }))}
            value={states}
            onChange={(next) => list.setFilter('state', joinMulti(next))}
          />
        </div>
      </div>

      {list.error != null && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}

      {/* Grid — owns the loading → content → empty transition */}
      <div className={list.error != null ? 'hidden' : undefined}>
        <CardGrid
          items={items}
          loading={list.isLoading}
          busy={list.isFetching && !list.isLoading}
          columns={4}
          skeletonCount={8}
          keyOf={(p) => p.id}
          renderItem={(property) => (
            <PropertyCard property={property} operationTypes={operationTypes} states={states} onRestored={onRestored} />
          )}
          empty={
            hasFilters ? (
              <EmptyState
                variant="filtered"
                iconName="search"
                title={tCommon('noResults')}
                subtitle={t('empty.filtered')}
                action={
                  <button
                    onClick={list.reset}
                    className="rounded-[var(--radius-lg)] border border-[var(--color-border)] px-4 py-2 text-sm text-[var(--color-text)] transition-colors hover:bg-[var(--color-bg)]"
                  >
                    {tFilters('clear')}
                  </button>
                }
              />
            ) : (
              <EmptyState
                iconName="properties"
                title={t('empty.title')}
                subtitle={t('empty.description')}
                steps={[t('empty.step1'), t('empty.step2'), t('empty.step3'), t('empty.step4')]}
                action={
                  canCreate && (
                    <Link
                      href={'/properties/new'}
                      className="inline-flex items-center gap-2 rounded-[var(--radius-lg)] bg-[var(--color-brand-500)] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[var(--color-brand-600)]"
                    >
                      <Icon name="plus" className="h-4 w-4" strokeWidth={2.25} />
                      {t('newProperty')}
                    </Link>
                  )
                }
              />
            )
          }
        />
      </div>

      {/* Pagination */}
      {!list.isLoading && (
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
