'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PropertyType, PropertyOperationType } from '@realfy/shared';
import { AmountInput } from '@/components/ui/amount-input';
import { inputStyles } from '@/components/ui/input';
import { editableAmount, MONEY, readAmount, type AmountSpec, type NumberLocale } from '@/lib/amount-input';
import { Select } from '@/components/ui/select';

/** Precio del filtro: se escribe como en el idioma de la interfaz y a la dirección va como decimal con punto. */
const PRICE: AmountSpec = { ...MONEY, pad: false };

/** Un precio mínimo o máximo: se aplica al salir del campo o con Enter; un texto que no se entiende no se aplica. */
function PriceFilter({
  field,
  initial,
  label,
  placeholder,
  onApply,
}: {
  field: 'minPrice' | 'maxPrice';
  initial: string;
  label: string;
  placeholder: string;
  onApply: (field: 'minPrice' | 'maxPrice', value: string) => void;
}) {
  const locale = useLocale() as NumberLocale;
  const [text, setText] = useState(() => editableAmount(initial, locale));
  const apply = () => {
    const value = text.trim() === '' ? '' : readAmount(text, locale, PRICE);
    // Un enlace con un valor no canónico («1500.50») no navega ni vuelve a la primera página solo por pasar por el campo.
    const current = initial.trim() === '' ? '' : readAmount(editableAmount(initial, locale), locale, PRICE);
    if (value !== null && value !== current) onApply(field, value);
  };
  return (
    <div>
      <label htmlFor={`filter-${field}`} className="mb-1 block text-xs font-medium text-[var(--color-muted)]">
        {label}
      </label>
      <AmountInput
        id={`filter-${field}`}
        spec={PRICE}
        value={text}
        onChange={setText}
        placeholder={placeholder}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply();
        }}
        className={inputStyles()}
      />
    </div>
  );
}

/**
 * Filtros de la grilla pública. Al cambiar, actualizan la query string y
 * navegan a la misma ruta — la página (Server Component) vuelve a pedir la
 * lista con los nuevos parámetros, así que el fetch sigue corriendo en el
 * servidor y este componente solo maneja la interacción.
 */
export function PropertyFilters({
  initialOperation,
  initialType,
  initialCity,
  initialMinPrice = '',
  initialMaxPrice = '',
}: {
  initialOperation: string;
  initialType: string;
  initialCity: string;
  initialMinPrice?: string;
  initialMaxPrice?: string;
}) {
  const t = useTranslations('properties');
  const tFilters = useTranslations('portalPublico.filters');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function applyFilter(key: 'operation' | 'type' | 'city' | 'minPrice' | 'maxPrice', value: string) {
    if ((searchParams.get(key) ?? '') === value) return;
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    params.delete('page');
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname);
  }

  const hasFilters = Boolean(
    initialOperation || initialType || initialCity || initialMinPrice || initialMaxPrice,
  );

  return (
    <div className="rounded-[var(--radius-2xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <div>
          <label htmlFor="filter-operation" className="mb-1 block text-xs font-medium text-[var(--color-muted)]">
            {tFilters('operationLabel')}
          </label>
          <Select
            id="filter-operation"
            value={initialOperation}
            onChange={(e) => applyFilter('operation', e.target.value)}
            
          >
            <option value="">{tFilters('operationPlaceholder')}</option>
            {Object.values(PropertyOperationType).map((op) => (
              <option key={op} value={op}>
                {t(`operationTypes.${op}`)}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label htmlFor="filter-type" className="mb-1 block text-xs font-medium text-[var(--color-muted)]">
            {tFilters('typeLabel')}
          </label>
          <Select
            id="filter-type"
            value={initialType}
            onChange={(e) => applyFilter('type', e.target.value)}
            
          >
            <option value="">{tFilters('typePlaceholder')}</option>
            {Object.values(PropertyType).map((pt) => (
              <option key={pt} value={pt}>
                {t(`types.${pt}`)}
              </option>
            ))}
          </Select>
        </div>

        <div className="col-span-2 lg:col-span-1">
          <label htmlFor="filter-city" className="mb-1 block text-xs font-medium text-[var(--color-muted)]">
            {tFilters('cityLabel')}
          </label>
          <input
            id="filter-city"
            type="text"
            defaultValue={initialCity}
            placeholder={tFilters('cityPlaceholder')}
            onBlur={(e) => applyFilter('city', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyFilter('city', e.currentTarget.value);
            }}
            className={inputStyles()}
          />
        </div>

        {(['minPrice', 'maxPrice'] as const).map((key) => (
          <PriceFilter
            key={`${key}-${key === 'minPrice' ? initialMinPrice : initialMaxPrice}`}
            field={key}
            initial={key === 'minPrice' ? initialMinPrice : initialMaxPrice}
            label={tFilters(`${key}Label`)}
            placeholder={tFilters('pricePlaceholder')}
            onApply={applyFilter}
          />
        ))}

        {hasFilters && (
          <div className="col-span-2 flex items-end lg:col-span-1">
            <button
              type="button"
              onClick={() => router.push(pathname)}
              className="h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-sunken)]"
            >
              {tFilters('clear')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
