'use client';

import { useTranslations } from 'next-intl';
import { ApiRequestError } from '@/lib/api-client';
import { ErrorNotice } from '@/components/ui/error-notice';
import { EmptyState } from '@/components/ui/empty-state';
import type { IconName } from '@/components/ui/icon';

/** Por qué no se pudo mostrar una ficha: no existe, no hay permiso o falló la carga. */
type LoadFailureKind = 'notFound' | 'forbidden' | 'error';

export function loadFailureKind(error: unknown): LoadFailureKind {
  if (error instanceof ApiRequestError) {
    if (error.statusCode === 404) return 'notFound';
    if (error.statusCode === 403) return 'forbidden';
  }
  return 'error';
}

interface LoadFailureProps {
  error: unknown;
  /** Vuelve a pedir la ficha (solo para un error de carga). */
  onRetry: () => void;
  iconName?: IconName;
  /** Texto de la ficha que no existe (404). */
  notFoundTitle: string;
  /** Acciones debajo (por ejemplo "Volver al listado"). */
  action?: React.ReactNode;
}

/**
 * Lo que se muestra en lugar de una ficha que no cargó. Distingue los tres casos para que
 * un permiso faltante o una caída del servidor no se lean como "no existe".
 */
export function LoadFailure({ error, onRetry, iconName = 'alert', notFoundTitle, action }: LoadFailureProps) {
  const t = useTranslations('errors');
  const kind = loadFailureKind(error);

  if (kind === 'notFound') {
    return <EmptyState iconName={iconName} title={notFoundTitle} action={action} />;
  }
  if (kind === 'forbidden') {
    return <EmptyState iconName="alert" title={t('forbidden')} action={action} />;
  }
  return (
    <div className="mx-auto max-w-xl space-y-4 py-10">
      <p className="text-center text-sm font-medium text-[var(--color-text)]">{t('loadFailed')}</p>
      <ErrorNotice error={error} onRetry={onRetry} />
      {action && <div className="flex justify-center">{action}</div>}
    </div>
  );
}
