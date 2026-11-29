'use client';

import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { SearchPicker } from '@/components/ui/search-picker';

export interface PickerContract {
  id: string;
  /** Lo que se muestra: propiedad, inquilino e inicio. */
  label: string;
  propertyId: string;
}

const PAGE_SIZE = 8;

interface ContractRow {
  id: string;
  startDate?: string | null;
  property?: { id: string; title: string } | null;
  persons?: { role: string; person?: { firstName?: string; lastName?: string } | null }[];
}

/** Nombre de un contrato para elegirlo: la propiedad, el inquilino y el mes de inicio. */
export function contractLabel(c: ContractRow): string {
  const tenant = (c.persons ?? [])
    .filter((p) => p.role === 'Inquilino' && p.person)
    .map((p) => `${p.person?.firstName ?? ''} ${p.person?.lastName ?? ''}`.trim())
    .filter(Boolean)
    .join(', ');
  return [c.property?.title ?? c.id, tenant, c.startDate?.slice(0, 7)].filter(Boolean).join(' · ');
}

function toPickerContract(c: ContractRow): PickerContract {
  return { id: c.id, label: contractLabel(c), propertyId: c.property?.id ?? '' };
}

interface ContractPickerProps {
  label: string;
  value: PickerContract | null;
  onChange: (contract: PickerContract | null) => void;
  error?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  /** Estado de los contratos que se buscan (por defecto, los activos). */
  status?: string;
}

/**
 * Selector de contrato con búsqueda en el servidor (inquilino, locador o dirección de la
 * propiedad): no tiene tope de contratos. Escribí, elegí un resultado y queda fijado hasta que se
 * cambia.
 */
export function ContractPicker({ label, value, onChange, error, hint, disabled, required, status = 'Activo' }: ContractPickerProps) {
  const t = useTranslations('contracts.picker');
  return (
    <SearchPicker<PickerContract>
      label={label}
      value={value}
      onChange={onChange}
      error={error}
      hint={hint}
      disabled={disabled}
      required={required}
      labelOf={(c) => c.label}
      pageSize={PAGE_SIZE}
      search={async (text) => {
        const params = new URLSearchParams({ search: text, limit: String(PAGE_SIZE) });
        if (status) params.set('status', status);
        return ((await apiClient<{ items: ContractRow[] }>(`/contracts?${params.toString()}`)).items ?? []).map(toPickerContract);
      }}
      texts={{
        hint: t('hint'),
        placeholder: t('placeholder'),
        searching: t('searching'),
        searchError: t('searchError'),
        noResults: t('noResults'),
        moreResults: t('moreResults'),
        results: t('results'),
        changeShort: t('changeShort'),
        change: (name) => t('change', { name }),
      }}
    />
  );
}
