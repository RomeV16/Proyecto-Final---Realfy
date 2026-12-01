'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { FiscalCondition, PayoutMethod, PersonType } from '@realfy/shared';
import { FormShell } from '@/components/ui/form-shell';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { formatCuitInput } from '@/lib/cuit';

/** Los campos de texto de una persona tal como los edita el formulario. */
export interface PersonFormValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  phone2: string;
  cuit: string;
  fiscalCondition: string;
  bankName: string;
  cbu: string;
  bankAlias: string;
  notes: string;
  personType: string;
  dni: string;
  address: string;
  maritalStatus: string;
  nationality: string;
  payoutMethod: string;
}

export const EMPTY_PERSON: PersonFormValues = {
  firstName: '', lastName: '', email: '', phone: '', phone2: '',
  cuit: '', fiscalCondition: '', bankName: '', cbu: '', bankAlias: '', notes: '',
  personType: '', dni: '', address: '', maritalStatus: '', nationality: '', payoutMethod: '',
};

interface PersonFieldsProps {
  values: PersonFormValues;
  errors: Partial<Record<string, string>>;
  set: (field: keyof PersonFormValues & string, value: string) => void;
  /** Consulta de duplicados: se llama al salir de CUIT, DNI, correo y teléfono. */
  onCheck: () => void;
  mode: 'create' | 'edit';
  /** La política oculta el documento: los campos DNI y CUIT muestran «Oculto por la política» como pista. */
  hiddenDocument?: boolean;
  /** Versión corta (alta rápida): lo esencial a la vista y el resto bajo «Más datos». */
  compact?: boolean;
  /** Bloque que va entre los datos personales y los de la parte (en el formulario completo: los roles del alta). */
  afterPersonal?: ReactNode;
}

/**
 * Los campos de una persona, compartidos por el formulario de la ficha y el alta rápida. No guarda estado de la
 * persona: lo maneja quien lo usa (esquema compartido, duplicados y envío).
 */
export function PersonFields({ values: form, errors, set, onCheck, mode, hiddenDocument, compact, afterPersonal }: PersonFieldsProps) {
  const t = useTranslations('persons');
  const tForm = useTranslations('persons.form');
  const check = () => onCheck();

  const firstName = (
    <FormField label={tForm('firstName')} required error={errors.firstName}>
      {(c) => <Input {...c} value={form.firstName} onChange={(e) => set('firstName', e.target.value)} placeholder={tForm('firstNamePlaceholder')} />}
    </FormField>
  );
  const lastName = (
    <FormField label={tForm('lastName')} required error={errors.lastName}>
      {(c) => <Input {...c} value={form.lastName} onChange={(e) => set('lastName', e.target.value)} placeholder={tForm('lastNamePlaceholder')} />}
    </FormField>
  );
  const email = (
    <FormField label={tForm('email')} error={errors.email}>
      {(c) => <Input {...c} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} onBlur={check} placeholder={tForm('emailPlaceholder')} />}
    </FormField>
  );
  const phone = (
    <FormField label={tForm('phone')} error={errors.phone}>
      {(c) => <Input {...c} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} onBlur={check} placeholder={tForm('phonePlaceholder')} />}
    </FormField>
  );
  const phone2 = (
    <FormField label={tForm('phone2')} error={errors.phone2} className="sm:col-span-2">
      {(c) => <Input {...c} type="tel" value={form.phone2} onChange={(e) => set('phone2', e.target.value)} onBlur={check} placeholder={tForm('phone2Placeholder')} />}
    </FormField>
  );
  const personType = (
    <FormField label={tForm('personType')} error={errors.personType}>
      {(c) => (
        <Select {...c} value={form.personType} onChange={(e) => set('personType', e.target.value)}>
          <option value="">{tForm('personTypePlaceholder')}</option>
          {Object.values(PersonType).map((pt) => <option key={pt} value={pt}>{t(`personTypes.${pt}`)}</option>)}
        </Select>
      )}
    </FormField>
  );
  const dni = (
    <FormField label={tForm('dni')} error={errors.dni}>
      {(c) => <Input {...c} value={form.dni} maxLength={20} onChange={(e) => set('dni', e.target.value)} onBlur={check} placeholder={hiddenDocument ? tForm('documentHidden') : tForm('dniPlaceholder')} />}
    </FormField>
  );
  const address = (
    <FormField label={tForm('address')} error={errors.address} className="sm:col-span-2">
      {(c) => <Input {...c} value={form.address} maxLength={500} onChange={(e) => set('address', e.target.value)} placeholder={tForm('addressPlaceholder')} />}
    </FormField>
  );
  const maritalStatus = (
    <FormField label={tForm('maritalStatus')} error={errors.maritalStatus}>
      {(c) => <Input {...c} value={form.maritalStatus} maxLength={50} onChange={(e) => set('maritalStatus', e.target.value)} placeholder={tForm('maritalStatusPlaceholder')} />}
    </FormField>
  );
  const nationality = (
    <FormField label={tForm('nationality')} error={errors.nationality}>
      {(c) => <Input {...c} value={form.nationality} maxLength={100} onChange={(e) => set('nationality', e.target.value)} placeholder={tForm('nationalityPlaceholder')} />}
    </FormField>
  );
  const payoutMethod = (
    <FormField label={tForm('payoutMethod')} error={errors.payoutMethod} className="sm:col-span-2">
      {(c) => (
        <Select {...c} value={form.payoutMethod} onChange={(e) => set('payoutMethod', e.target.value)}>
          <option value="">{tForm('payoutMethodPlaceholder')}</option>
          {Object.values(PayoutMethod).map((pm) => <option key={pm} value={pm}>{t(`payoutMethods.${pm}`)}</option>)}
        </Select>
      )}
    </FormField>
  );
  const cuit = (
    <FormField label={tForm('cuit')} error={errors.cuit}>
      {(c) => <Input {...c} value={form.cuit} onChange={(e) => set('cuit', formatCuitInput(e.target.value))} onBlur={check} placeholder={hiddenDocument ? tForm('documentHidden') : tForm('cuitPlaceholder')} maxLength={13} />}
    </FormField>
  );
  const fiscalCondition = (
    <FormField label={tForm('fiscalCondition')} error={errors.fiscalCondition}>
      {(c) => (
        <Select {...c} value={form.fiscalCondition} onChange={(e) => set('fiscalCondition', e.target.value)}>
          <option value="">{tForm('fiscalConditionPlaceholder')}</option>
          {Object.values(FiscalCondition).map((fc) => <option key={fc} value={fc}>{t(`fiscalConditions.${fc}`)}</option>)}
        </Select>
      )}
    </FormField>
  );
  const bank = (
    <>
      <FormField label={tForm('bankName')} error={errors.bankName}>
        {(c) => <Input {...c} value={form.bankName} onChange={(e) => set('bankName', e.target.value)} placeholder={tForm('bankNamePlaceholder')} />}
      </FormField>
      <FormField label={tForm('bankAlias')} error={errors.bankAlias}>
        {(c) => <Input {...c} value={form.bankAlias} onChange={(e) => set('bankAlias', e.target.value)} placeholder={tForm('bankAliasPlaceholder')} />}
      </FormField>
      <FormField label={tForm('cbu')} error={errors.cbu} className="sm:col-span-2">
        {(c) => <Input {...c} inputMode="numeric" value={form.cbu} onChange={(e) => set('cbu', e.target.value.replace(/\D/g, '').slice(0, 22))} placeholder={tForm('cbuPlaceholder')} maxLength={22} />}
      </FormField>
    </>
  );
  const notes = (
    <FormField label={<span className="sr-only">{tForm('notes')}</span>} error={errors.notes}>
      {(c) => <Textarea {...c} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder={tForm('notesPlaceholder')} />}
    </FormField>
  );

  if (compact) return <CompactLayout {...{ firstName, lastName, personType, dni, cuit, email, phone, afterPersonal }} more={<>{phone2}{address}{maritalStatus}{nationality}{fiscalCondition}{payoutMethod}{mode === 'create' && bank}<div className="sm:col-span-2">{notes}</div></>} />;

  const grid = 'grid grid-cols-1 sm:grid-cols-2 gap-4';
  return (
    <>
      <FormShell.Section title={tForm('personalInfo')} className="max-w-sm sm:max-w-none">
        <div className={grid}>{firstName}{lastName}{email}{phone}{phone2}</div>
      </FormShell.Section>
      {afterPersonal}
      <FormShell.Section title={tForm('partyData')} className="max-w-sm sm:max-w-none">
        <div className={grid}>{personType}{dni}{address}{maritalStatus}{nationality}{payoutMethod}</div>
      </FormShell.Section>
      <FormShell.Section title={tForm('fiscalData')} className="max-w-sm sm:max-w-none">
        <div className={grid}>{cuit}{fiscalCondition}</div>
      </FormShell.Section>
      {mode === 'create' && (
        <FormShell.Section title={tForm('bankingData')} className="max-w-sm sm:max-w-none">
          <div className={grid}>{bank}</div>
        </FormShell.Section>
      )}
      <FormShell.Section title={tForm('notes')} className="max-w-sm sm:max-w-none">
        {notes}
      </FormShell.Section>
    </>
  );
}

function CompactLayout({ firstName, lastName, personType, dni, cuit, email, phone, afterPersonal, more }: Record<'firstName' | 'lastName' | 'personType' | 'dni' | 'cuit' | 'email' | 'phone' | 'more', ReactNode> & { afterPersonal?: ReactNode }) {
  const tForm = useTranslations('persons.form');
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {firstName}{lastName}{personType}{dni}{cuit}{email}{phone}
      </div>
      {afterPersonal}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="text-sm font-medium text-brand-600 hover:text-brand-700"
      >
        {open ? tForm('lessData') : tForm('moreData')}
      </button>
      {open && <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{more}</div>}
    </div>
  );
}
