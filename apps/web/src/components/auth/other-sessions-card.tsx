'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';

/** Cierra las sesiones de los demás dispositivos sin tocar la actual. */
export function OtherSessionsCard() {
  const t = useTranslations('perfil.sessions');
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function revokeOthers() {
    setBusy(true);
    setError(null);
    setRevoked(null);
    try {
      const result = await apiClient<{ revoked?: number }>('/auth/sessions/revoke-others', { method: 'POST' });
      setRevoked(Number(result?.revoked ?? 0));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6">
      <h2 className="text-base font-semibold text-slate-900">{t('title')}</h2>
      <p className="mt-1 mb-5 text-sm text-slate-500">{t('subtitle')}</p>
      {error != null && <ErrorNotice error={error} fallback={t('error')} />}
      {revoked !== null && (
        <p role="status" className="mb-4 text-sm text-emerald-600">
          {t('done', { count: revoked })}
        </p>
      )}
      <Button type="button" variant="secondary" onClick={revokeOthers} disabled={busy}>
        {busy ? t('closing') : t('action')}
      </Button>
    </div>
  );
}
