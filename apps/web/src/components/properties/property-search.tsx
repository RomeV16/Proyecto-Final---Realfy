'use client';

import { useRef, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { placeOf } from '@/lib/sales';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';

export interface PropertyRef {
  id: string;
  title: string;
  street?: string | null;
  number?: string | null;
}

interface Props {
  value: PropertyRef | null;
  onChange: (property: PropertyRef | null) => void;
  /** Textos de la pantalla que lo usa. */
  labels: { field: string; hint?: string; change: string; none: string; results: string };
  required?: boolean;
}

/** Buscador de propiedad en el servidor: escribe, elige un resultado y queda fijada hasta que se cambia. */
export function PropertySearch({ value, onChange, labels, required }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PropertyRef[] | null>(null);
  const request = useRef(0);

  async function search(text: string) {
    setQuery(text);
    const current = ++request.current;
    if (text.trim().length < 2) {
      setResults(null);
      return;
    }
    try {
      const res = await apiClient<{ items: PropertyRef[] }>(`/properties?search=${encodeURIComponent(text.trim())}&limit=8`);
      if (current === request.current) setResults(res.items ?? []);
    } catch {
      if (current === request.current) setResults([]);
    }
  }

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border)] px-3.5 py-2 text-sm">
        <span className="font-medium text-[var(--color-text)]">{placeOf(value)}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          {labels.change}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <FormField label={labels.field} hint={labels.hint} required={required}>
        {(c) => <Input {...c} value={query} onChange={(e) => void search(e.target.value)} autoComplete="off" />}
      </FormField>
      {results && results.length === 0 && <p className="mt-1 text-xs text-[var(--color-muted)]">{labels.none}</p>}
      {results && results.length > 0 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]" aria-label={labels.results}>
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(p);
                  setQuery('');
                  setResults(null);
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-[var(--color-surface-sunken)]"
              >
                {placeOf(p)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
