'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

/** Qué muestra un listado: lo vigente o la vista de eliminados (`deleted=only` en la API). */
export type DeletedView = 'active' | 'deleted';

const VIEWS: readonly DeletedView[] = ['active', 'deleted'];

/** Parámetro de la API que corresponde a cada vista ('' = no se manda, lo vigente). */
export function deletedParam(view: string): string {
  return view === 'deleted' ? 'only' : '';
}

interface DeletedViewToggleProps {
  value: DeletedView;
  onChange: (view: DeletedView) => void;
  className?: string;
}

/**
 * Selector «Activos / Eliminados» de los listados de personas, propiedades, interesados y proveedores. Quien lo
 * muestra lo condiciona al permiso de restaurar (los mismos roles que pueden ver la lista de eliminados).
 */
export function DeletedViewToggle({ value, onChange, className }: DeletedViewToggleProps) {
  const t = useTranslations('restore');
  return (
    <div
      role="radiogroup"
      aria-label={t('viewLabel')}
      className={cn(
        'inline-flex shrink-0 gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-sunken)] p-1',
        className,
      )}
    >
      {VIEWS.map((view) => (
        <button
          key={view}
          type="button"
          role="radio"
          aria-checked={value === view}
          onClick={() => onChange(view)}
          className={cn(
            'whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-colors',
            value === view
              ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm'
              : 'text-[var(--color-muted)] hover:text-[var(--color-text)]',
          )}
        >
          {t(view)}
        </button>
      ))}
    </div>
  );
}
