'use client';

import { useId, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

export interface MultiSelectOption {
  value: string;
  label: string;
}

interface MultiSelectFilterProps {
  /** Nombre del filtro, el mismo que la columna o la ficha ("Roles", "Estado"). */
  label: string;
  options: readonly MultiSelectOption[];
  /** Valores elegidos; vacío = sin filtrar. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** Muestra las opciones sin poder cambiarlas (el filtro no aplica con lo elegido en otro). */
  disabled?: boolean;
  className?: string;
}

/** `'A,B'` → `['A', 'B']`: los filtros de `usePaginatedList` son texto y las opciones viajan separadas por comas. */
export function parseMulti(value: string): string[] {
  return value ? value.split(',').filter(Boolean) : [];
}

/** `['A', 'B']` → `'A,B'`, en el orden en que se muestran las opciones. */
export function joinMulti(values: readonly string[]): string {
  return values.join(',');
}

/**
 * Para un grupo con un atajo que reúne varias opciones (p. ej. «Abiertos»): elegir el atajo deja solo el atajo,
 * y elegir otra opción lo quita. La API cruza el atajo con los estados, así que juntos no suman.
 */
export function exclusiveOption(previous: readonly string[], next: string[], exclusive: string): string[] {
  if (!next.includes(exclusive)) return next;
  return previous.includes(exclusive) ? next.filter((v) => v !== exclusive) : [exclusive];
}

/**
 * Filtro de selección múltiple: un grupo de botones de dos estados (`aria-pressed`) bajo un rótulo, con
 * contador de elegidos y un botón para limpiarlos. Sin nada elegido no se filtra; con varias opciones se
 * muestra lo que cumpla cualquiera de ellas. Se recorre con Tab y se activa con Espacio o Enter, y las
 * opciones saltan de renglón en pantallas angostas.
 *
 * Uso con `usePaginatedList` (el filtro guarda las opciones separadas por comas, que es lo que acepta la API):
 *
 *   <MultiSelectFilter
 *     label={t('columns.roles')}
 *     options={roles.map((r) => ({ value: r, label: t(`roles.${r}`) }))}
 *     value={parseMulti(list.filters.role)}
 *     onChange={(next) => list.setFilter('role', joinMulti(next))}
 *   />
 */
export function MultiSelectFilter({ label, options, value, onChange, disabled = false, className }: MultiSelectFilterProps) {
  const t = useTranslations('common.multiFilter');
  const labelId = useId();
  const selected = new Set(value);
  const firstOption = useRef<HTMLButtonElement>(null);

  function toggle(optionValue: string) {
    const next = new Set(selected);
    if (next.has(optionValue)) next.delete(optionValue);
    else next.add(optionValue);
    // Se conserva el orden de las opciones, no el de los clics.
    onChange(options.filter((o) => next.has(o.value)).map((o) => o.value));
  }

  return (
    <div role="group" aria-labelledby={labelId} className={cn('space-y-1.5', className)}>
      <div className="flex items-center gap-2 text-xs">
        <span id={labelId} className="font-medium text-[var(--color-muted)]">
          {label}
        </span>
        <span aria-live="polite" className="tabular-nums text-[var(--color-muted)]">
          {selected.size > 0 ? t('selected', { count: selected.size }) : ''}
        </span>
        {selected.size > 0 && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange([]);
              // El botón desaparece al vaciar la selección: el foco pasa a la primera opción en vez de perderse.
              firstOption.current?.focus();
            }}
            aria-label={t('clearLabel', { label })}
            className="rounded px-1 text-[var(--color-muted)] underline-offset-2 hover:text-[var(--color-text)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          >
            {t('clear')}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {options.map((option, index) => {
          const active = selected.has(option.value);
          return (
            <button
              key={option.value}
              ref={index === 0 ? firstOption : undefined}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => toggle(option.value)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50',
                active
                  ? 'border-[var(--color-text)] bg-[var(--color-text)] text-[var(--color-surface)]'
                  : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:text-[var(--color-text)]',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
