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

/** Lo que impide una baja (liquidación, reclamo, llaves, saldo...), con el enlace a donde se resuelve (`details.items`). */
export interface BlockingItem {
  id: string;
  label: string;
  href: string;
}

export function blockingItemsOf(error: unknown): BlockingItem[] {
  if (!(error instanceof ApiRequestError)) return [];
  const list = error.details?.items;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (i): i is BlockingItem =>
      typeof i === 'object' && i !== null && typeof (i as BlockingItem).href === 'string' && (i as BlockingItem).href.startsWith('/'),
  );
}

/** Lista de enlaces a lo que bloquea la baja. */
export function BlockingItems({ items, className }: { items: BlockingItem[]; className?: string }) {
  const t = useTranslations('errors');
  if (items.length === 0) return null;
  return (
    <ul className={cn('space-y-1 text-sm', className)} aria-label={t('blockingItems')}>
      {items.map((i) => (
        <li key={`${i.href}-${i.id}`}>
          <Link href={i.href} className="font-medium underline underline-offset-2">
            {i.label}
          </Link>
        </li>
      ))}
    </ul>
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
 * Aviso de una baja rechazada. Si la API informa los contratos (o lo demás) que la
 * impiden, muestra el texto localizado del código y los enlaces a cada uno; en
 * cualquier otro caso es el aviso común de error.
 */
export function DeleteBlockedNotice({ error, fallback, className }: { error: unknown; fallback?: string; className?: string }) {
  const contracts = blockingContractsOf(error);
  const items = contracts.length === 0 ? blockingItemsOf(error) : [];
  if (contracts.length === 0 && items.length === 0) return <ErrorNotice error={error} fallback={fallback} className={className} />;
  return (
    <div className={className}>
      <ErrorNotice error={error} fallback={fallback} />
      <BlockingContracts contracts={contracts} className="mt-2 px-3" />
      <BlockingItems items={items} className="mt-2 px-3" />
    </div>
  );
}
