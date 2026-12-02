'use client';

import { useQuery } from '@tanstack/react-query';
import { portalApiClient } from '@/lib/portal-api-client';

/**
 * Lo que el portal de titulares lee de la API (`/portal/titular/*`). Solo lectura: las listas llegan con los campos
 * que el servidor decidió mostrar, sin documentos, CUIT ni datos de contacto de nadie.
 */

export const OWNER_PAGE_SIZE = 20;
export const LEDGER_PAGE_SIZE = 25;

export interface OwnerPropertyRef {
  id: string;
  title: string | null;
  label: string;
  type: string | null;
  street: string | null;
  number: string | null;
  city: string | null;
}

/** GET /portal/titular/propiedades — una titularidad vigente. */
export interface OwnerProperty {
  id: string;
  property: OwnerPropertyRef;
  /** Porcentaje propio, como texto decimal (`"60"`), o `null` si no está cargado. */
  sharePct: string | null;
  title: string | null;
  /** Hay otros titulares vigentes; nunca se dice quiénes. */
  shared: boolean;
}

/** GET /portal/titular/contratos — un contrato en curso del que la persona es locadora. */
export interface OwnerContract {
  id: string;
  status: string;
  property: OwnerPropertyRef;
  startDate: string;
  endDate: string;
  rentAmount: string;
  rentCurrency: string;
  adjustmentType: string;
  adjustmentPeriod: string;
  nextAdjustmentDate: string | null;
  payoutPct: string;
  tenants: { firstName: string; lastName: string }[];
}

export interface OwnerLedgerItem {
  id: string;
  date: string;
  period: string;
  type: string;
  amount: string;
  balance: string;
  description: string;
  property: string | null;
  statement: { id: string; period: string } | null;
}

/** GET /portal/titular/cuenta-corriente — hasta el cierre del último estado emitido. */
export interface OwnerLedger {
  currency: string;
  currencies: string[];
  cutoff: string | null;
  lastStatement: { id: string; period: string } | null;
  closing: string;
  items: OwnerLedgerItem[];
  /** Asentado después del último estado emitido: todavía no está en ningún estado. */
  afterLastStatement: { total: number; items: OwnerLedgerItem[] };
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface OwnerStatement {
  id: string;
  period: string;
  currency: string;
  status: string;
  opening: string;
  credits: string;
  debits: string;
  payouts: string;
  closing: string;
  issuedAt: string | null;
  sentAt: string | null;
}

export interface OwnerRendition {
  id: string;
  period: string;
  currency: string;
  status: string;
  rentCollected: string;
  commissionAmount: string;
  adminFeeAmount: string;
  deductionTotal: string;
  netDeposit: string;
  sentAt: string | null;
  depositedAt: string | null;
  property: OwnerPropertyRef | null;
}

export interface OwnerPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const get = <T,>(path: string) => portalApiClient<T>(`/portal/titular${path}`);

export function useOwnerProperties() {
  return useQuery({ queryKey: ['portal', 'titular', 'properties'], queryFn: () => get<{ items: OwnerProperty[] }>('/propiedades') });
}

export function useOwnerContracts() {
  return useQuery({ queryKey: ['portal', 'titular', 'contracts'], queryFn: () => get<{ items: OwnerContract[] }>('/contratos') });
}

export function useOwnerLedger(currency: string | undefined, page: number) {
  const query = new URLSearchParams({ page: String(page), limit: String(LEDGER_PAGE_SIZE) });
  if (currency) query.set('currency', currency);
  return useQuery({
    queryKey: ['portal', 'titular', 'ledger', currency ?? null, page],
    queryFn: () => get<OwnerLedger>(`/cuenta-corriente?${query.toString()}`),
  });
}

export function useOwnerStatements(limit: number = OWNER_PAGE_SIZE) {
  return useQuery({
    queryKey: ['portal', 'titular', 'statements', limit],
    queryFn: () => get<OwnerPage<OwnerStatement>>(`/estados-de-cuenta?limit=${limit}`),
  });
}

export function useOwnerRenditions(limit: number = OWNER_PAGE_SIZE) {
  return useQuery({
    queryKey: ['portal', 'titular', 'renditions', limit],
    queryFn: () => get<OwnerPage<OwnerRendition>>(`/rendiciones?limit=${limit}`),
  });
}

/** Parte propia como texto: "60 %"; sin porcentaje cargado, `null`. */
export function formatShare(sharePct: string | null): string | null {
  if (sharePct === null || sharePct === '') return null;
  const n = Number(sharePct);
  return Number.isFinite(n) ? `${Number.isInteger(n) ? n : n.toFixed(2).replace(/\.?0+$/, '')}` : null;
}
