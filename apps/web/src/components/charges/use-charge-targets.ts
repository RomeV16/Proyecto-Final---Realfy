'use client';

import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';

export interface ChargeContractOption {
  id: string;
  propertyId: string;
  label: string;
}

interface ContractItem {
  id: string;
  startDate: string;
  property?: { id: string; title: string } | null;
}

/** Tope de páginas de contratos activos (de a 100): 5000 contratos. */
const MAX_CONTRACT_PAGES = 50;

/**
 * Contratos activos para la planilla de cargos, todos (página a página, sin el tope de 100 de
 * antes): la planilla reconoce el contrato de cada renglón pegado por su nombre, así que necesita
 * la lista entera. El alta de un cargo suelto y el de un honorario usan el selector con búsqueda.
 */
export function useChargeTargets(enabled = true) {
  const [contracts, setContracts] = useState<ChargeContractOption[]>([]);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const all: ContractItem[] = [];
        for (let page = 1; page <= MAX_CONTRACT_PAGES; page++) {
          const res = await apiClient<{ items: ContractItem[]; totalPages?: number }>(
            `/contracts?status=Activo&limit=100&page=${page}`,
          );
          if (cancelled) return;
          all.push(...(res.items ?? []));
          if (page >= (res.totalPages ?? 1)) break;
        }
        setContracts(
          all.map((item) => ({
            id: item.id,
            propertyId: item.property?.id ?? '',
            label: `${item.property?.title ?? item.id} · ${item.startDate.slice(0, 7)}`,
          })),
        );
      } catch (err) {
        if (!cancelled) setError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { contracts, error };
}

export interface ChargeLessorOption {
  personId: string;
  name: string;
}

interface LessorRow {
  personId: string;
  validTo?: string | null;
  person: { firstName: string; lastName: string };
}

/**
 * Locadores que pueden soportar un gasto: los vigentes del contrato elegido o, sin contrato,
 * los titulares de la propiedad. Sin elegir ninguno, el gasto es de todos según su porcentaje.
 */
export function useChargeLessors(contractId: string, propertyId: string, enabled: boolean) {
  const [lessors, setLessors] = useState<ChargeLessorOption[]>([]);

  useEffect(() => {
    if (!enabled || (!contractId && !propertyId)) {
      setLessors([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const rows = contractId
          ? ((await apiClient<{ lessors?: LessorRow[] }>(`/contracts/${contractId}`)).lessors ?? [])
          : await apiClient<LessorRow[]>(`/properties/${propertyId}/ownerships`);
        const now = Date.now();
        const inForce = rows.filter((row) => !row.validTo || new Date(row.validTo).getTime() > now);
        const unique = new Map(inForce.map((row) => [row.personId, `${row.person.firstName} ${row.person.lastName}`]));
        if (!cancelled) setLessors([...unique].map(([personId, name]) => ({ personId, name })));
      } catch {
        if (!cancelled) setLessors([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contractId, propertyId, enabled]);

  return lessors;
}
