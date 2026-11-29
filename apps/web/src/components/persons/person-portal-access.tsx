'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { formatLocalDate } from '@/lib/format';
import { useCan } from '@/lib/permissions';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ErrorNotice } from '@/components/ui/error-notice';

interface PortalAccess {
  personId: string;
  hasAccess: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
}

/**
 * Acceso de la persona al portal de inquilinos (Admin y Gerente): si tiene, si está activo y cuándo ingresó por última vez.
 * «Desactivar acceso» no borra nada: la persona ya no puede ingresar y sus sesiones se cierran. Es lo que pide la unión de
 * dos personas que tienen las dos su acceso.
 */
export function PersonPortalAccess({ personId, readOnly = false }: { personId: string; readOnly?: boolean }) {
  const t = useTranslations('persons.portalAccess');
  const canManage = useCan('persons.portalAccess');
  const confirm = useConfirm();
  const [access, setAccess] = useState<PortalAccess | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setAccess(await apiClient<PortalAccess>(`/persons/${personId}/portal-access`));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [personId]);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  if (!canManage) return null;

  async function deactivate() {
    if (busy) return;
    const accepted = await confirm({
      title: t('confirmTitle'),
      body: <p>{t('confirmBody')}</p>,
      confirmLabel: t('confirmAction'),
      tone: 'danger',
    });
    if (!accepted) return;
    setBusy(true);
    try {
      await apiClient(`/persons/${personId}/portal-access/deactivate`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const status = !access ? null : !access.hasAccess ? t('none') : access.isActive ? t('active') : t('inactive');

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
      <h3 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">{t('title')}</h3>
      {error != null && <ErrorNotice error={error} />}
      {status && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-700">
            <p>{status}</p>
            {access?.lastLoginAt && <p className="text-xs text-slate-500">{t('lastLogin', { date: formatLocalDate(access.lastLoginAt, 'long') })}</p>}
          </div>
          {access?.hasAccess && access.isActive && !readOnly && (
            <button
              type="button"
              onClick={() => void deactivate()}
              disabled={busy}
              className="px-4 py-2 rounded-lg border border-red-200 text-sm font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
            >
              {t('deactivate')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
