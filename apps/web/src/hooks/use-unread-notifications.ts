'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';

/** Evento con que la pantalla de avisos le dice a la campana que el contador cambió. */
export const NOTIFICATIONS_CHANGED = 'realfy:notifications-changed';

const REFRESH_MS = 60_000;

/**
 * Cuántos avisos sin leer tiene quien está mirando: el número de la campana. Se lee al montar, cada
 * minuto, al volver a la pestaña y cuando la pantalla de avisos marca algo como leído. Si la lectura
 * falla se conserva el último valor y no se inventa un cero.
 */
export function useUnreadNotifications(enabled = true): number | null {
  const [count, setCount] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await apiClient<{ count: number }>('/notifications/unread-count');
      setCount(res?.count ?? 0);
    } catch {
      /* se conserva el último valor */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const onChange = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, onChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  return count;
}
