'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { loadBillingEnvironment } from '@/lib/invoices';
import { useCan } from '@/lib/permissions';
import { cn } from '@/lib/cn';

export type ArcaEnvironment = 'production' | 'testing' | 'unknown';

export interface BillingEnvironment {
  /** Contra qué ambiente de ARCA emite la inmobiliaria, según su certificado (`unknown` si no hay certificado). */
  environment: ArcaEnvironment;
  /** El servidor factura contra un simulador: nada llega a ARCA. */
  simulated: boolean;
  /** `false`: la clave privada del certificado guardado no se puede leer y hay que volver a subirlo. */
  keyReadable?: boolean | null;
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
        keyReadable: env.keyReadable ?? null,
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

/**
 * Aviso del panel: el certificado guardado no se puede usar (su clave privada se guardó sin poder recuperarla) y hay que volver a
 * subirlo. Quien administra el certificado tiene el enlace a la configuración fiscal; el resto, a quién pedírselo.
 */
export function CertificateKeyNotice({ className }: { className?: string }) {
  const t = useTranslations('invoices.environment');
  const canManage = useCan('fiscal.certificate');
  const { keyReadable } = useBillingEnvironment();
  if (keyReadable !== false) return null;
  return (
    <div role="alert" className={cn('rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800', className)}>
      <p className="font-medium">{t('keyUnreadableTitle')}</p>
      <p>
        {t('keyUnreadableBody')}{' '}
        {canManage ? (
          <Link href="/configuracion/fiscal" className="font-medium underline">
            {t('keyUnreadableAction')}
          </Link>
        ) : (
          t('keyUnreadableAskAdmin')
        )}
      </p>
    </div>
  );
}
