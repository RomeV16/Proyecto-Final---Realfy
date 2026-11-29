'use client';

import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { SearchPicker } from '@/components/ui/search-picker';
import { useDeletedLabel } from '@/components/ui/deleted-mark';

const PAGE_SIZE = 8;

export interface PickerProperty {
  /** Eliminada (ADR-0020): se ofrece solo para sacar sus históricos. */
  deletedAt?: string | null;
  id: string;
  title: string;
  street?: string | null;
  number?: string | null;
  city?: string | null;
  isActive?: boolean;
}

/** Nombre para mostrar de una propiedad: título y, si hay, calle y ciudad. */
export function propertyLabel(p: PickerProperty): string {
  const place = [p.street, p.city].filter(Boolean).join(', ');
  return place ? `${p.title} — ${place}` : p.title;
}

interface PropertyPickerProps {
  label: string;
  value: PickerProperty | null;
  onChange: (property: PickerProperty | null) => void;
  error?: string;
  disabled?: boolean;
  required?: boolean;
  /** Propiedades que no se ofrecen. */
  excludeIds?: string[];
  /** También ofrece las dadas de baja (para sacar históricos). */
  includeInactive?: boolean;
}

/** Selector de propiedad con búsqueda en el servidor: escribe, elige un resultado y queda fijada hasta que se cambia. */
export function PropertyPicker({
  label,
  value,
  onChange,
  error,
  disabled,
  required,
  excludeIds,
  includeInactive,
}: PropertyPickerProps) {
  const t = useTranslations('properties.picker');
  const deletedLabel = useDeletedLabel();
  // Una propiedad eliminada se ofrece (para sacar históricos) pero marcada.
  const titled = (p: PickerProperty) => deletedLabel(p.title, p.deletedAt);

  async function search(text: string) {
    const res = await apiClient<{ items: PickerProperty[] }>(
      `/properties?search=${encodeURIComponent(text)}&limit=${PAGE_SIZE}${includeInactive ? '&deleted=include' : ''}`,
    );
    return res.items ?? [];
  }

  return (
    <SearchPicker<PickerProperty>
      label={label}
      value={value}
      onChange={onChange}
      search={search}
      pageSize={PAGE_SIZE}
      // La propiedad elegida también se marca si está eliminada (se eligió para sacar su historia).
      labelOf={(p) => deletedLabel(propertyLabel(p), p.deletedAt)}
      changeLabel={titled}
      renderItem={(p) => (
        <>
          <span className="font-medium text-[var(--color-text)]">{titled(p)}</span>
          {(p.street || p.city) && (
            <span className="ml-2 text-xs text-[var(--color-muted)]">{[p.street, p.city].filter(Boolean).join(', ')}</span>
          )}
        </>
      )}
      texts={{
        hint: t('hint'),
        placeholder: t('placeholder'),
        searching: t('searching'),
        searchError: t('searchError'),
        noResults: t('noResults'),
        moreResults: t('moreResults'),
        results: t('results'),
        change: (name) => t('change', { name }),
        changeShort: t('changeShort'),
      }}
      error={error}
      disabled={disabled}
      required={required}
      excludeIds={excludeIds}
    />
  );
}
