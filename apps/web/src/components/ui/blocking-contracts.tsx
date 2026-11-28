'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ApiRequestError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { ErrorNotice } from './error-notice';

export interface BlockingContract {
  id: string;
  status: string;
  property?: string | null;
  startDate?: string;
  endDate?: string;
}

/** Los contratos que impiden una baja, tal como los devuelve la API en el 409 (`details.contracts`). */
export function blockingContractsOf(error: unknown): BlockingContract[] {
  if (!(error instanceof ApiRequestError)) return [];
  const list = error.details?.contracts;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (c): c is BlockingContract => typeof c === 'object' && c !== null && typeof (c as BlockingContract).id === 'string',
  );
}

/** Lista de enlaces a los contratos que bloquean la baja. */
export function BlockingContracts({ contracts, className }: { contracts: BlockingContract[]; className?: string }) {
  const t = useTranslations('errors');
  const tStatus = useTranslations('contracts.statuses');
  if (contracts.length === 0) return null;
  return (
    <ul className={cn('space-y-1 text-sm', className)} aria-label={t('blockingContracts')}>
      {contracts.map((c) => (
        <li key={c.id}>
          <Link href={`/contracts/${c.id}`} className="font-medium underline underline-offset-2">
            {[c.property, tStatus.has(c.status) ? tStatus(c.status) : c.status].filter(Boolean).join(' · ')}
            {c.startDate && c.endDate ? ` (${c.startDate} → ${c.endDate})` : ''}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Aviso de una baja rechazada. Si la API informa los contratos que la impiden
 * muestra el texto localizado del código y los enlaces a cada contrato; en
 * cualquier otro caso es el aviso común de error.
 */
export function DeleteBlockedNotice({ error, fallback, className }: { error: unknown; fallback?: string; className?: string }) {
  const contracts = blockingContractsOf(error);
  if (contracts.length === 0) return <ErrorNotice error={error} fallback={fallback} className={className} />;
  return (
    <div className={className}>
      <ErrorNotice error={error} fallback={fallback} />
      <BlockingContracts contracts={contracts} className="mt-2 px-3" />
    </div>
  );
}
