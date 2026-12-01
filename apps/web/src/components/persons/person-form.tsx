'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiscalCondition, PERSON_CREATE_ROLES, PayoutMethod, PersonType } from '@realfy/shared';
import { personFormSchema } from '@realfy/shared/schemas';
import { apiClient } from '@/lib/api-client';
import { ErrorNotice } from '@/components/ui/error-notice';
import { DeletedOwnerNotice, deletedOwnerOf } from '@/components/restore/deleted-owner-notice';
import { FormShell } from '@/components/ui/form-shell';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { useReadAccessForWrite } from '@/lib/permissions';
import { optionalText, withoutUndefined } from '@/lib/form-body';
import { formatCuitInput } from '@/lib/cuit';
import { DuplicateNotice, NO_MATCHES, acknowledgedIds, duplicateWarningsOf, matchesOf, type DuplicateMatches } from './duplicate-notice';

export interface PersonFormData {
  id?: string;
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
  personType?: string;
  dni?: string;
  address?: string;
  maritalStatus?: string;
  nationality?: string;
  payoutMethod?: string;
}

const EMPTY_PERSON: Required<Omit<PersonFormData, 'id'>> = {
  firstName: '', lastName: '', email: '', phone: '', phone2: '',
  cuit: '', fiscalCondition: '', bankName: '', cbu: '', bankAlias: '', notes: '',
  personType: '', dni: '', address: '', maritalStatus: '', nationality: '', payoutMethod: '',
};

interface PersonFormProps {
  mode: 'create' | 'edit';
  initialData?: PersonFormData;
  personId?: string;
  onSuccess?: (id: string) => void;
  onCancel?: () => void;
}

export function PersonForm({ mode, initialData, personId, onSuccess, onCancel }: PersonFormProps) {
  const t = useTranslations('persons');
  const tForm = useTranslations('persons.form');
  const tCommon = useTranslations('common');
  const tRoles = useTranslations('persons.roles');
  // Roles del alta (varios a la vez); en la edición se cambian en la sección de roles de la ficha.
  const [roles, setRoles] = useState<string[]>([]);
  const toggleRole = (role: string) =>
    setRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : PERSON_CREATE_ROLES.filter((r) => r === role || prev.includes(r))));
  // Duplicados (CUIT/DNI bloquean, correo/teléfono advierten): se consultan al salir de esos campos y se rearman con
  // lo que devuelva la API si al guardar aparece una coincidencia nueva.
  const [matches, setMatches] = useState<DuplicateMatches>(NO_MATCHES);
  const [acknowledged, setAcknowledged] = useState(false);
  const lastQuery = useRef('');
  const { values: form, set, errors, formError, submitting, submit } = useZodForm({
    schema: personFormSchema,
    initialValues: { ...EMPTY_PERSON, ...initialData },
    translate: useSchemaMessages(),
  });

  // A quien la política le oculta los documentos, la ficha le llega sin DNI ni CUIT: al editar no se mandan vacíos
  // (borrarían los guardados); solo se mandan si los escribe. Mientras la política carga, cuenta como oculto y no se
  // deja guardar.
  const { canRead: canReadDocument, loading: policyLoading } = useReadAccessForWrite('persons.document');
  const waitingPolicy = mode === 'edit' && policyLoading;
  const hiddenDocument = mode === 'edit' && !policyLoading && !canReadDocument;
  const blocked = matches.blocking.length > 0 || (matches.warnings.length > 0 && !acknowledged);

  async function checkDuplicates() {
    // En la edición solo se consulta lo que cambió respecto de la ficha: un DNI, CUIT, correo o teléfono repetido de
    // antes no bloquea ni advierte mientras no se toque (igual que la API al guardar).
    const original = mode === 'edit' ? initialData : undefined;
    const onlyDigits = (v?: string | null) => (v ?? '').replace(/\D/g, '');
    // El documento se compara como la API: sin prefijo «DNI», separadores ni ceros a la izquierda, y con letras si las tiene.
    const documentKey = (v?: string | null) =>
      (v ?? '').normalize('NFKC').replace(/^\s*DNI[\s.:-]*/i, '').replace(/[\s.-]/g, '').toUpperCase().replace(/^0+/, '');
    const changed = {
      cuit: !original || onlyDigits(form.cuit) !== onlyDigits(original.cuit),
      dni: !original || documentKey(form.dni) !== documentKey(original.dni),
      email: !original || form.email.trim().toLowerCase() !== (original.email ?? '').trim().toLowerCase(),
      phone: !original || onlyDigits(form.phone) !== onlyDigits(original.phone),
      phone2: !original || onlyDigits(form.phone2) !== onlyDigits(original.phone2),
    };
    const query = withoutUndefined({
      cuit: changed.cuit ? form.cuit.trim() || undefined : undefined,
      dni: changed.dni ? form.dni?.trim() || undefined : undefined,
      // Si solo cambia el DNI, el CUIL guardado dice si el otro dueño del DNI solo advierte (la API compara igual).
      ownCuit: original && !changed.cuit && changed.dni ? form.cuit.trim() || undefined : undefined,
      personType: form.personType || undefined,
      email: changed.email ? form.email.trim() || undefined : undefined,
      phone: changed.phone ? form.phone.trim() || undefined : undefined,
      phone2: changed.phone2 ? form.phone2.trim() || undefined : undefined,
      excludeId: mode === 'edit' ? personId : undefined,
    });
    // Solo se consulta con datos que alcanzan para comparar (los mismos umbrales que la API).
    const digits = (v?: string) => (v ?? '').replace(/\D/g, '');
    const comparable =
      digits(query.cuit as string | undefined).length === 11 ||
      documentKey(query.dni as string | undefined).length >= 6 ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((query.email as string | undefined) ?? '') ||
      digits(query.phone as string | undefined).length >= 8 ||
      digits(query.phone2 as string | undefined).length >= 8;
    if (!comparable) {
      lastQuery.current = '';
      setMatches(NO_MATCHES);
      return;
    }
    const key = JSON.stringify(query);
    if (key === lastQuery.current) return;
    lastQuery.current = key;
    try {
      const next = matchesOf(await apiClient('/persons/match', { method: 'POST', body: JSON.stringify(query) }));
      if (lastQuery.current !== key) return;
      setMatches(next);
      setAcknowledged(false);
    } catch {
      // Si la consulta falla no se avisa nada: la API vuelve a controlar al guardar.
    }
  }

  const handleSubmit = submit(async () => {
    if (waitingPolicy || blocked) return;
    const text = (value: string) => optionalText(value, mode);
    const document = (value: string) => (mode === 'edit' && !canReadDocument && !value.trim() ? undefined : text(value));
    const body: Record<string, unknown> = withoutUndefined({
      firstName: form.firstName,
      lastName: form.lastName,
      email: text(form.email),
      phone: text(form.phone),
      phone2: text(form.phone2),
      cuit: document(form.cuit),
      fiscalCondition: text(form.fiscalCondition),
      notes: text(form.notes),
      // Datos de la parte: al editar, vaciar un campo lo limpia (null); al crear, se omite.
      // El tipo de persona no se puede quitar: solo se manda si hay uno elegido.
      personType: optionalText(form.personType, 'create'),
      dni: document(form.dni ?? ''),
      address: text(form.address),
      maritalStatus: text(form.maritalStatus),
      nationality: text(form.nationality),
      payoutMethod: text(form.payoutMethod),
      // El atajo de cuenta solo vale al crear la persona: al editar, las cuentas se tocan en su sección.
      ...(mode === 'create'
        ? { bankName: text(form.bankName), cbu: text(form.cbu), bankAlias: text(form.bankAlias) }
        : {}),
      ...(mode === 'create' && roles.length > 0 ? { roles } : {}),
      ...(acknowledged && matches.warnings.length > 0 ? { acknowledgeDuplicates: acknowledgedIds(matches.warnings) } : {}),
    });
    try {
      if (mode === 'create') {
        const res = await apiClient<{ id: string }>('/persons', { method: 'POST', body: JSON.stringify(body) });
        onSuccess?.(res.id);
      } else {
        await apiClient(`/persons/${personId}`, { method: 'PATCH', body: JSON.stringify(body) });
        onSuccess?.(personId!);
      }
    } catch (err) {
      const warnings = duplicateWarningsOf(err);
      if (!warnings) throw err;
      setMatches((prev) => ({ ...prev, warnings }));
      setAcknowledged(false);
    }
  });

  return (
    <FormShell
      onSubmit={handleSubmit}
      submitLabel={submitting ? (mode === 'create' ? tForm('creating') : tForm('updating')) : tForm('submit')}
      submitBusy={submitting || waitingPolicy || blocked}
      secondaryAction={onCancel ? { label: tCommon('cancel'), onClick: onCancel } : undefined}
    >
      {formError != null &&
        (deletedOwnerOf(formError) ? (
          <DeletedOwnerNotice error={formError} />
        ) : (
          <ErrorNotice error={formError} fallback={tForm('error')} />
        ))}
      <DuplicateNotice
        blocking={matches.blocking}
        warnings={matches.warnings}
        acknowledged={acknowledged}
        onAcknowledge={setAcknowledged}
        editing={mode === 'edit'}
      />
      <FormShell.Section title={tForm('personalInfo')} className="max-w-sm sm:max-w-none">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label={tForm('firstName')} required error={errors.firstName}>
            {(c) => <Input {...c} value={form.firstName} onChange={(e) => set('firstName', e.target.value)} placeholder={tForm('firstNamePlaceholder')} />}
          </FormField>
          <FormField label={tForm('lastName')} required error={errors.lastName}>
            {(c) => <Input {...c} value={form.lastName} onChange={(e) => set('lastName', e.target.value)} placeholder={tForm('lastNamePlaceholder')} />}
          </FormField>
          <FormField label={tForm('email')} error={errors.email}>
            {(c) => <Input {...c} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} onBlur={() => void checkDuplicates()} placeholder={tForm('emailPlaceholder')} />}
          </FormField>
          <FormField label={tForm('phone')} error={errors.phone}>
            {(c) => <Input {...c} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} onBlur={() => void checkDuplicates()} placeholder={tForm('phonePlaceholder')} />}
          </FormField>
          <FormField label={tForm('phone2')} error={errors.phone2} className="sm:col-span-2">
            {(c) => <Input {...c} type="tel" value={form.phone2} onChange={(e) => set('phone2', e.target.value)} onBlur={() => void checkDuplicates()} placeholder={tForm('phone2Placeholder')} />}
          </FormField>
        </div>
      </FormShell.Section>
      {mode === 'create' && (
        <FormShell.Section title={tForm('roles')} className="max-w-sm sm:max-w-none">
          <fieldset aria-describedby="person-roles-hint">
            <legend className="sr-only">{tForm('roles')}</legend>
            <p id="person-roles-hint" className="mb-2 text-xs text-[var(--color-muted)]">
              {tForm('rolesHint')}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {PERSON_CREATE_ROLES.map((role) => (
                <label key={role} className="inline-flex items-center gap-2 text-sm text-[var(--color-text)]">
                  <input
                    type="checkbox"
                    checked={roles.includes(role)}
                    onChange={() => toggleRole(role)}
                    disabled={submitting}
                    className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-brand-500)]"
                  />
                  {tRoles(role)}
                </label>
              ))}
            </div>
          </fieldset>
        </FormShell.Section>
      )}
      <FormShell.Section title={tForm('partyData')} className="max-w-sm sm:max-w-none">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label={tForm('personType')} error={errors.personType}>
            {(c) => (
              <Select {...c} value={form.personType} onChange={(e) => set('personType', e.target.value)}>
                <option value="">{tForm('personTypePlaceholder')}</option>
                {Object.values(PersonType).map((pt) => <option key={pt} value={pt}>{t(`personTypes.${pt}`)}</option>)}
              </Select>
            )}
          </FormField>
          <FormField label={tForm('dni')} error={errors.dni}>
            {(c) => <Input {...c} value={form.dni} maxLength={20} onChange={(e) => set('dni', e.target.value)} onBlur={() => void checkDuplicates()} placeholder={hiddenDocument ? tForm('documentHidden') : tForm('dniPlaceholder')} />}
          </FormField>
          <FormField label={tForm('address')} error={errors.address} className="sm:col-span-2">
            {(c) => <Input {...c} value={form.address} maxLength={500} onChange={(e) => set('address', e.target.value)} placeholder={tForm('addressPlaceholder')} />}
          </FormField>
          <FormField label={tForm('maritalStatus')} error={errors.maritalStatus}>
            {(c) => <Input {...c} value={form.maritalStatus} maxLength={50} onChange={(e) => set('maritalStatus', e.target.value)} placeholder={tForm('maritalStatusPlaceholder')} />}
          </FormField>
          <FormField label={tForm('nationality')} error={errors.nationality}>
            {(c) => <Input {...c} value={form.nationality} maxLength={100} onChange={(e) => set('nationality', e.target.value)} placeholder={tForm('nationalityPlaceholder')} />}
          </FormField>
          <FormField label={tForm('payoutMethod')} error={errors.payoutMethod} className="sm:col-span-2">
            {(c) => (
              <Select {...c} value={form.payoutMethod} onChange={(e) => set('payoutMethod', e.target.value)}>
                <option value="">{tForm('payoutMethodPlaceholder')}</option>
                {Object.values(PayoutMethod).map((pm) => <option key={pm} value={pm}>{t(`payoutMethods.${pm}`)}</option>)}
              </Select>
            )}
          </FormField>
        </div>
      </FormShell.Section>
      <FormShell.Section title={tForm('fiscalData')} className="max-w-sm sm:max-w-none">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label={tForm('cuit')} error={errors.cuit}>
            {(c) => <Input {...c} value={form.cuit} onChange={(e) => set('cuit', formatCuitInput(e.target.value))} onBlur={() => void checkDuplicates()} placeholder={hiddenDocument ? tForm('documentHidden') : tForm('cuitPlaceholder')} maxLength={13} />}
          </FormField>
          <FormField label={tForm('fiscalCondition')} error={errors.fiscalCondition}>
            {(c) => (
              <Select {...c} value={form.fiscalCondition} onChange={(e) => set('fiscalCondition', e.target.value)}>
                <option value="">{tForm('fiscalConditionPlaceholder')}</option>
                {Object.values(FiscalCondition).map((fc) => <option key={fc} value={fc}>{t(`fiscalConditions.${fc}`)}</option>)}
              </Select>
            )}
          </FormField>
        </div>
      </FormShell.Section>
      {mode === 'create' && (
      <FormShell.Section title={tForm('bankingData')} className="max-w-sm sm:max-w-none">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label={tForm('bankName')} error={errors.bankName}>
            {(c) => <Input {...c} value={form.bankName} onChange={(e) => set('bankName', e.target.value)} placeholder={tForm('bankNamePlaceholder')} />}
          </FormField>
          <FormField label={tForm('bankAlias')} error={errors.bankAlias}>
            {(c) => <Input {...c} value={form.bankAlias} onChange={(e) => set('bankAlias', e.target.value)} placeholder={tForm('bankAliasPlaceholder')} />}
          </FormField>
          <FormField label={tForm('cbu')} error={errors.cbu} className="sm:col-span-2">
            {(c) => <Input {...c} inputMode="numeric" value={form.cbu} onChange={(e) => set('cbu', e.target.value.replace(/\D/g, '').slice(0, 22))} placeholder={tForm('cbuPlaceholder')} maxLength={22} />}
          </FormField>
        </div>
      </FormShell.Section>
      )}
      <FormShell.Section title={tForm('notes')} className="max-w-sm sm:max-w-none">
        <FormField label={<span className="sr-only">{tForm('notes')}</span>} error={errors.notes}>
          {(c) => <Textarea {...c} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder={tForm('notesPlaceholder')} />}
        </FormField>
      </FormShell.Section>
    </FormShell>
  );
}
