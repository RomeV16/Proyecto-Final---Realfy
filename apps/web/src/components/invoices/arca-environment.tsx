'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { loadBillingEnvironment } from '@/lib/invoices';
import { cn } from '@/lib/cn';

export type ArcaEnvironment = 'production' | 'testing' | 'unknown';

export interface BillingEnvironment {
  /** Contra qué ambiente de ARCA emite la inmobiliaria, según su certificado (`unknown` si no hay certificado). */
  environment: ArcaEnvironment;
  /** El servidor factura contra un simulador: nada llega a ARCA. */
  simulated: boolean;
}

/**
 * El ambiente de facturación que informa la API (`GET /invoices/environment`): lo puede leer quien ve las facturas, no
 * solo el administrador, y no trae nada del certificado.
 */
export function useBillingEnvironment(): BillingEnvironment {
  const [state, setState] = useState<BillingEnvironment>({ environment: 'unknown', simulated: false });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const env = await loadBillingEnvironment();
      if (cancelled || !env) return;
      setState({
        environment: env.isProduction === null ? 'unknown' : env.isProduction ? 'production' : 'testing',
        simulated: env.simulated,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

const NOTICE =
  'flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-dashed px-4 py-2.5 text-sm ' +
  'border-[color-mix(in_oklab,var(--color-warning)_55%,var(--color-border))] ' +
  'bg-[color-mix(in_oklab,var(--color-warning)_10%,var(--color-surface))] text-[var(--color-text)]';
const TAG =
  'font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[color-mix(in_oklab,var(--color-warning)_70%,var(--color-text))]';

/** Franja que avisa que se opera contra homologación: lo emitido es de prueba y no vale ante ARCA. */
export function TestingNotice({ environment, className }: { environment: ArcaEnvironment; className?: string }) {
  const t = useTranslations('invoices.environment');
  if (environment !== 'testing') return null;
  return (
    <div role="note" className={cn(NOTICE, className)}>
      <span className={TAG}>{t('testingTag')}</span>
      <span>{t('testingBody')}</span>
    </div>
  );
}

/** Franja que avisa que la facturación está en modo simulado: ningún comprobante llega a ARCA ni tiene validez fiscal. */
export function SimulatedNotice({ environment, className }: { environment: BillingEnvironment; className?: string }) {
  const t = useTranslations('invoices.environment');
  if (!environment.simulated) return null;
  return (
    <div role="note" className={cn(NOTICE, className)}>
      <span className={TAG}>{t('simulatedTag')}</span>
      <span>{t('simulatedBody')}</span>
    </div>
  );
}
