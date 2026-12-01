'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { PERSON_CREATE_ROLES } from '@realfy/shared';
import { personFormSchema } from '@realfy/shared/schemas';
import { apiClient } from '@/lib/api-client';
import { ErrorNotice } from '@/components/ui/error-notice';
import { DeletedOwnerNotice, deletedOwnerOf } from '@/components/restore/deleted-owner-notice';
import { FormShell } from '@/components/ui/form-shell';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { useReadAccessForWrite } from '@/lib/permissions';
import { optionalText, withoutUndefined } from '@/lib/form-body';
import { DuplicateNotice, acknowledgedIds } from './duplicate-notice';
import { EMPTY_PERSON, PersonFields } from './person-fields';
import { usePersonDuplicates } from './use-person-duplicates';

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
  const { values: form, set, errors, formError, submitting, submit } = useZodForm({
    schema: personFormSchema,
    initialValues: { ...EMPTY_PERSON, ...initialData },
    translate: useSchemaMessages(),
  });
  const duplicates = usePersonDuplicates({ values: form, mode, original: initialData, personId });
  const { matches, acknowledged } = duplicates;

  // A quien la política le oculta los documentos, la ficha le llega sin DNI ni CUIT: al editar no se mandan vacíos
  // (borrarían los guardados); solo se mandan si los escribe. Mientras la política carga, cuenta como oculto y no se
  // deja guardar.
  const { canRead: canReadDocument, loading: policyLoading } = useReadAccessForWrite('persons.document');
  const waitingPolicy = mode === 'edit' && policyLoading;
  const hiddenDocument = mode === 'edit' && !policyLoading && !canReadDocument;
  const blocked = duplicates.blocked;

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
      if (!duplicates.rearm(err)) throw err;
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
        onAcknowledge={duplicates.setAcknowledged}
        editing={mode === 'edit'}
      />
      <PersonFields
        values={form}
        errors={errors}
        set={set}
        onCheck={() => void duplicates.check()}
        mode={mode}
        hiddenDocument={hiddenDocument}
        afterPersonal={
          mode === 'create' && (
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
          )
        }
      />
    </FormShell>
  );
}
