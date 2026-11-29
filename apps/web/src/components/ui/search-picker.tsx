'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';

/** Textos de un selector con búsqueda (cada pantalla trae los suyos). */
export interface SearchPickerTexts {
  hint: string;
  placeholder: string;
  searching: string;
  searchError: string;
  noResults: string;
  /** Aviso cuando la página de resultados vino llena (con `pageSize`): puede haber más. */
  moreResults?: string;
  results: string;
  changeShort: string;
  change: (name: string) => string;
}

interface SearchPickerProps<T extends { id: string }> {
  label: string;
  value: T | null;
  onChange: (item: T | null) => void;
  /** Busca en el servidor (se llama con 2 letras o más). */
  search: (text: string) => Promise<T[]>;
  /** Nombre del elegido. */
  labelOf: (item: T) => string;
  /** Nombre que lleva el botón de cambiar (por defecto, el mismo). */
  changeLabel?: (item: T) => string;
  /** Renglón de un resultado (por defecto, el nombre). */
  renderItem?: (item: T) => ReactNode;
  /** Cuántos resultados trae una página: si vienen todos, se avisa que puede haber más. */
  pageSize?: number;
  texts: SearchPickerTexts;
  error?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  /** Ids que no se ofrecen. */
  excludeIds?: string[];
}

/**
 * Selector con búsqueda en el servidor: escribí, elegí un resultado y queda fijado hasta que se
 * cambia. No carga listas enteras, así que no tiene tope de elementos. Una respuesta tardía de una
 * búsqueda anterior no pisa la actual, una búsqueda que falla se muestra como error (no como «sin
 * resultados») y, si la página vino llena, avisa que puede haber más.
 */
export function SearchPicker<T extends { id: string }>({
  label,
  value,
  onChange,
  search,
  labelOf,
  changeLabel,
  renderItem,
  pageSize,
  texts,
  error,
  hint,
  disabled,
  required,
  excludeIds = [],
}: SearchPickerProps<T>) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<T[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  async function run(text: string) {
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
      const found = await search(text.trim());
      if (current === request.current) setResults(found);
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
          <span className="font-medium text-[var(--color-text)]">{labelOf(value)}</span>
          {!disabled && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(null)}
              aria-label={texts.change((changeLabel ?? labelOf)(value))}
            >
              {texts.changeShort}
            </Button>
          )}
        </div>
        {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
      </div>
    );
  }

  const visible = (results ?? []).filter((item) => !excludeIds.includes(item.id));

  return (
    <div>
      <FormField label={label} error={error} hint={hint ?? texts.hint} required={required}>
        {(c) => (
          <Input
            {...c}
            value={query}
            onChange={(e) => void run(e.target.value)}
            placeholder={texts.placeholder}
            autoComplete="off"
            disabled={disabled}
          />
        )}
      </FormField>
      {searching && <p className="mt-1 text-xs text-[var(--color-muted)]">{texts.searching}</p>}
      {failed && !searching && (
        <p role="alert" className="mt-1 text-xs text-[var(--color-danger)]">
          {texts.searchError}
        </p>
      )}
      {results && !searching && !failed && visible.length === 0 && (
        <p className="mt-1 text-xs text-[var(--color-muted)]">{texts.noResults}</p>
      )}
      {results && !searching && !failed && pageSize !== undefined && texts.moreResults && results.length >= pageSize && (
        <p className="mt-1 text-xs text-[var(--color-muted)]">{texts.moreResults}</p>
      )}
      {visible.length > 0 && (
        <ul
          className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-sm"
          aria-label={texts.results}
        >
          {visible.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(item);
                  setQuery('');
                  setResults(null);
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-sunken)] focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                {renderItem ? renderItem(item) : labelOf(item)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
