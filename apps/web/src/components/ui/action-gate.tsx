'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useCan, type Action } from '@/lib/permissions';

interface ActionGateProps {
  /** La acción que habilita la pantalla (los mismos roles que acepta la API). */
  action: Action;
  children: ReactNode;
  /** Qué se muestra sin permiso; por defecto, un aviso de falta de permiso. */
  fallback?: ReactNode;
}

/**
 * Protege una pantalla por rol: con el permiso muestra el contenido; sin él, un
 * aviso claro y no una pantalla que pide datos y falla con un 403. La API es la
 * que impone el permiso de verdad; esto evita llegar a una pantalla rota
 * escribiendo la dirección.
 */
export function ActionGate({ action, children, fallback }: ActionGateProps) {
  const t = useTranslations('actionGate');
  const allowed = useCan(action);
  if (allowed) return <>{children}</>;
  return (
    <>
      {fallback ?? (
        <div role="alert" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-sm">
          <p className="font-medium text-[var(--color-text)]">{t('title')}</p>
          <p className="mt-0.5 text-[var(--color-muted)]">{t('body')}</p>
        </div>
      )}
    </>
  );
}
