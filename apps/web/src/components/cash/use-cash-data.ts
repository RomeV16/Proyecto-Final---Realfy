'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient, ApiRequestError } from '@/lib/api-client';
import type { AccountsResponse } from '@/lib/cash';

/**
 * Cuentas de la inmobiliaria con su saldo y los totales por moneda. `includeInactive` trae también las dadas de
 * baja (la pantalla de caja las muestra para reactivarlas; los formularios usan solo las activas).
 */
export function useCashAccounts(enabled: boolean, includeInactive = false) {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiClient<AccountsResponse>(`/financial-accounts${includeInactive ? '?includeInactive=true' : ''}`);
        if (cancelled) return;
        setData({ items: res?.items ?? [], totals: res?.totals ?? [], custodyInAgencyBalance: !!res?.custodyInAgencyBalance });
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, includeInactive, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload };
}

export { useErrorText } from '@/lib/use-error-text';
