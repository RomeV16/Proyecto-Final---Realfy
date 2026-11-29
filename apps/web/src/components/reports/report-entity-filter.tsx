'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PersonRole } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Select } from '@/components/ui/select';
import { ContractPicker, type PickerContract } from '@/components/contracts/contract-picker';
import { PersonPicker } from '@/components/parties/person-picker';
import type { PartyPerson } from '@/components/parties/parties';
import { PropertyPicker, type PickerProperty } from '@/components/properties/property-picker';

/** Dato propio de cada reporte: qué parámetro manda y si es obligatorio. */
export type EntityFilterKey = 'ownerId' | 'propertyId' | 'contractId' | 'pipelineId';

export const REPORT_ENTITY_FILTER: Record<string, { key: EntityFilterKey; required: boolean }> = {
  ownerStatement: { key: 'ownerId', required: true },
  propertyProfitability: { key: 'propertyId', required: false },
  commissionSummary: { key: 'contractId', required: false },
  pipelineAnalytics: { key: 'pipelineId', required: false },
};

/** Lo elegido: el id que viaja a la API y el registro completo para mostrarlo. */
export interface EntitySelection {
  id: string;
  person?: PartyPerson;
  property?: PickerProperty;
  contract?: PickerContract;
  pipeline?: { id: string; name: string };
}

interface ReportEntityFilterProps {
  filterKey: EntityFilterKey;
  value: EntitySelection | null;
  onChange: (value: EntitySelection | null) => void;
  error?: string;
  disabled?: boolean;
}

/**
 * Selector del dato propio de un reporte (locador, propiedad, contrato o embudo), con
 * búsqueda en el servidor: ninguna opción queda fuera por un tope de la lista.
 */
export function ReportEntityFilter({ filterKey, value, onChange, error, disabled }: ReportEntityFilterProps) {
  const t = useTranslations('reports.filters');

  switch (filterKey) {
    case 'ownerId':
      return (
        <PersonPicker
          label={t('ownerId')}
          role={PersonRole.Propietario}
          includeInactive
          value={value?.person ?? null}
          onChange={(person) => onChange(person ? { id: person.id, person } : null)}
          error={error}
          disabled={disabled}
        />
      );
    case 'propertyId':
      return (
        <PropertyPicker
          label={t('propertyId')}
          includeInactive
          value={value?.property ?? null}
          onChange={(property) => onChange(property ? { id: property.id, property } : null)}
          error={error}
          disabled={disabled}
        />
      );
    case 'contractId':
      return (
        <ContractPicker
          label={t('contractId')}
          // Un reporte mira contratos de cualquier estado: la búsqueda no se limita a los activos.
          status=""
          value={value?.contract ?? null}
          onChange={(contract) => onChange(contract ? { id: contract.id, contract } : null)}
          error={error}
          disabled={disabled}
        />
      );
    default:
      return <PipelineSelect value={value} onChange={onChange} disabled={disabled} />;
  }
}

/** Los embudos son pocos: se listan todos, y si la carga falla se avisa y se puede reintentar. */
function PipelineSelect({
  value,
  onChange,
  disabled,
}: {
  value: EntitySelection | null;
  onChange: (value: EntitySelection | null) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('reports.filters');
  const [pipelines, setPipelines] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void apiClient<Array<{ id: string; name: string }> | { items: Array<{ id: string; name: string }> }>('/pipelines')
      .then((res) => {
        if (!cancelled) setPipelines(Array.isArray(res) ? res : (res?.items ?? []));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="report-entity" className="text-[0.8rem] font-medium text-[var(--color-text)]">
        {t('pipelineId')}
      </label>
      <Select
        id="report-entity"
        value={value?.id ?? ''}
        disabled={disabled}
        onChange={(e) => {
          const pipeline = pipelines.find((p) => p.id === e.target.value);
          onChange(pipeline ? { id: pipeline.id, pipeline } : null);
        }}
      >
        <option value="">{t('pipelineIdAll')}</option>
        {pipelines.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      {error != null && <ErrorNotice error={error} onRetry={() => setAttempt((n) => n + 1)} />}
    </div>
  );
}
