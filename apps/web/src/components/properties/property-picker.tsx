'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';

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
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickerProperty[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  async function search(text: string) {
    setQuery(text);
    const current = ++request.current;
    setFailed(false);
    if (text.trim().length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      const res = await apiClient<{ items: PickerProperty[] }>(
        `/properties?search=${encodeURIComponent(text.trim())}&limit=8`,
      );
      if (current === request.current) setResults(res.items ?? []);
    } catch {
      if (current === request.current) {
        setResults([]);
        setFailed(true);
      }
    } finally {
      if (current === request.current) setSearching(false);
    }
  }

  if (value) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-[var(--color-text)]">
          {label}
          {required ? ' *' : ''}
        </span>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border)] px-3.5 py-2 text-sm">
          <span className="font-medium text-[var(--color-text)]">{propertyLabel(value)}</span>
          {!disabled && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(null)}
              aria-label={t('change', { name: value.title })}
            >
              {t('changeShort')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const visible = (results ?? []).filter((p) => !excludeIds.includes(p.id));

  return (
    <div>
      <FormField label={label} error={error} hint={t('hint')} required={required}>
        {(c) => (
          <Input
            {...c}
            value={query}
            onChange={(e) => void search(e.target.value)}
            placeholder={t('placeholder')}
            autoComplete="off"
            disabled={disabled}
          />
        )}
      </FormField>
      {searching && <p className="mt-1 text-xs text-[var(--color-muted)]">{t('searching')}</p>}
      {failed && !searching && (
        <p role="alert" className="mt-1 text-xs text-[var(--color-danger)]">
          {t('searchError')}
        </p>
      )}
      {results && !searching && !failed && visible.length === 0 && (
        <p className="mt-1 text-xs text-[var(--color-muted)]">{t('noResults')}</p>
      )}
      {visible.length > 0 && (
        <ul
          className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-sm"
          aria-label={t('results')}
        >
          {visible.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(p);
                  setQuery('');
                  setResults(null);
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-sunken)] focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                <span className="font-medium text-[var(--color-text)]">{p.title}</span>
                {(p.street || p.city) && (
                  <span className="ml-2 text-xs text-[var(--color-muted)]">
                    {[p.street, p.city].filter(Boolean).join(', ')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
