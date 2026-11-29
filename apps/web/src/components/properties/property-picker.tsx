'use client';

import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { SearchPicker } from '@/components/ui/search-picker';

export interface PickerProperty {
  id: string;
  title: string;
  street?: string | null;
  number?: string | null;
  city?: string | null;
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
}

/** Selector de propiedad con búsqueda en el servidor: escribe, elige un resultado y queda fijada hasta que se cambia. */
export function PropertyPicker({ label, value, onChange, error, disabled, required, excludeIds = [] }: PropertyPickerProps) {
  const t = useTranslations('properties.picker');
  return (
    <SearchPicker<PickerProperty>
      label={label}
      value={value}
      onChange={onChange}
      error={error}
      disabled={disabled}
      required={required}
      excludeIds={excludeIds}
      labelOf={propertyLabel}
      search={async (text) =>
        (await apiClient<{ items: PickerProperty[] }>(`/properties?search=${encodeURIComponent(text)}&limit=8`)).items ?? []
      }
      renderItem={(p) => (
        <>
          <span className="font-medium text-[var(--color-text)]">{p.title}</span>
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
        results: t('results'),
        changeShort: t('changeShort'),
        change: () => t('change', { name: value?.title ?? '' }),
      }}
    />
  );
}
