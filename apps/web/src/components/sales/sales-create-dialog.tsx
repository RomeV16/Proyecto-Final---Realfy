'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@/lib/api-client';
import { parsePositiveAmount } from '@/lib/cash';
import { CURRENCIES } from '@/lib/sales';
import { FieldsDialog, type FieldDef } from '@/components/ui/fields-dialog';
import { PropertySearch, type PropertyRef } from '@/components/properties/property-search';

interface Props {
  /** Propiedad ya elegida (desde su ficha); sin ella se busca. */
  property?: PropertyRef;
  onClose: () => void;
  onDone: () => void;
}

/** Alta de una operación de venta: la propiedad (buscada o ya elegida), el precio de publicación y si es exclusiva. */
export function SalesCreateDialog({ property: initialProperty, onClose, onDone }: Props) {
  const t = useTranslations('sales');
  const [property, setProperty] = useState<PropertyRef | null>(initialProperty ?? null);

  const fields: FieldDef[] = [
    { name: 'status', label: t('create.status'), kind: 'select', required: true, options: ['Captacion', 'Publicada'].map((s) => ({ value: s, label: t(`statuses.${s}`) })) },
    { name: 'price', label: t('create.price'), kind: 'amount' },
    { name: 'currency', label: t('create.currency'), kind: 'select', required: true, options: CURRENCIES.map((c) => ({ value: c, label: c })) },
    {
      name: 'exclusive',
      label: t('create.exclusive'),
      kind: 'select',
      required: true,
      hint: t('create.exclusiveHint'),
      options: [
        { value: 'false', label: t('create.exclusiveNo') },
        { value: 'true', label: t('create.exclusiveYes') },
      ],
    },
    { name: 'notes', label: t('create.notes'), kind: 'textarea' },
  ];

  return (
    <FieldsDialog
      title={t('create.title')}
      description={t('create.description')}
      fields={fields}
      initial={{ status: 'Captacion', currency: 'USD', exclusive: 'false' }}
      submitLabel={t('create.submit')}
      successMessage={t('create.done')}
      errorFallback={t('create.error')}
      extra={
        <PropertySearch
          value={property}
          onChange={setProperty}
          required
          labels={{
            field: t('create.property'),
            hint: t('create.propertyHint'),
            change: t('create.changeProperty'),
            none: t('create.noProperties'),
            results: t('create.propertyResults'),
          }}
        />
      }
      precheck={() => (property ? null : t('create.propertyRequired'))}
      request={(v) =>
        apiClient('/sales-operations', {
          method: 'POST',
          body: JSON.stringify({
            propertyId: property!.id,
            status: v.status,
            price: v.price ? parsePositiveAmount(v.price) : null,
            currency: v.currency,
            exclusive: v.exclusive === 'true',
            notes: v.notes || null,
          }),
        })
      }
      onClose={onClose}
      onDone={onDone}
    />
  );
}
