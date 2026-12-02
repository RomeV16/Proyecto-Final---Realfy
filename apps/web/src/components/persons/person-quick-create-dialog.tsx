'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { PERSON_CREATE_ROLES } from '@realfy/shared';
import { personFormSchema } from '@realfy/shared/schemas';
import { apiClient } from '@/lib/api-client';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Button } from '@/components/ui/button';
import { DeletedOwnerNotice, deletedOwnerOf } from '@/components/restore/deleted-owner-notice';
import { useSchemaMessages, useZodForm } from '@/hooks/use-zod-form';
import { optionalText, withoutUndefined } from '@/lib/form-body';
import { formatCuitInput } from '@/lib/cuit';
import type { PartyPerson } from '@/components/parties/parties';
import { DuplicateNotice, acknowledgedIds } from './duplicate-notice';
import { EMPTY_PERSON, PersonFields, type PersonFormValues } from './person-fields';
import { usePersonDuplicates } from './use-person-duplicates';

interface PersonQuickCreateDialogProps {
  open: boolean;
  onClose: () => void;
  /** La persona creada o la elegida entre las existentes; el diálogo se cierra solo después. */
  onSelected: (person: PartyPerson) => void;
  /** Roles que la persona tiene que tener sí o sí: se asignan al crearla y, si se elige una existente, se le agregan los que le faltan. */
  requiredRoles?: string[];
  /** Roles con los que se crea la persona además de los obligatorios. */
  defaultRoles?: string[];
  /** Lo que se escribió en el buscador: se reparte entre nombre y apellido, o va al CUIT o al DNI si son dígitos. */
  initialText?: string;
  title: string;
}

/** Reparte el texto del buscador entre los campos del alta. */
export function valuesFromText(text?: string): PersonFormValues {
  const value = (text ?? '').trim();
  if (!value) return EMPTY_PERSON;
  if (/^[\d.\-\s]+$/.test(value)) {
    const digits = value.replace(/\D/g, '');
    return digits.length === 11 ? { ...EMPTY_PERSON, cuit: formatCuitInput(digits) } : { ...EMPTY_PERSON, dni: value };
  }
  const [first, ...rest] = value.split(/\s+/);
  return { ...EMPTY_PERSON, firstName: first, lastName: rest.join(' ') };
}

/**
 * Alta rápida de una persona sin salir de la pantalla en la que se está (el asistente de contrato, los titulares de
 * una propiedad). Los duplicados se avisan dentro del diálogo, con «Usar esta persona».
 */
export function PersonQuickCreateDialog({ open, onClose, onSelected, requiredRoles, defaultRoles, initialText, title }: PersonQuickCreateDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onClose={onClose} busy={busy} size="lg">
      {open && (
        <QuickCreateForm
          onClose={onClose}
          onSelected={onSelected}
          requiredRoles={requiredRoles}
          defaultRoles={defaultRoles}
          initialText={initialText}
          title={title}
          onBusy={setBusy}
        />
      )}
    </Dialog>
  );
}

function QuickCreateForm({
  onClose, onSelected, requiredRoles = [], defaultRoles = [], initialText, title, onBusy,
}: Omit<PersonQuickCreateDialogProps, 'open'> & { onBusy: (busy: boolean) => void }) {
  const tForm = useTranslations('persons.form');
  const tCommon = useTranslations('common');
  const tQuick = useTranslations('persons.quickCreate');
  const [using, setUsing] = useState(false);
  const [useError, setUseError] = useState<unknown>(null);
  const { values: form, set, errors, formError, submitting, submit } = useZodForm({
    schema: personFormSchema,
    initialValues: valuesFromText(initialText),
    translate: useSchemaMessages(),
  });
  const duplicates = usePersonDuplicates({ values: form, mode: 'create' });
  const { matches, acknowledged } = duplicates;
  const working = submitting || using;
  useEffect(() => {
    onBusy(working);
  }, [working, onBusy]);

  const roles = PERSON_CREATE_ROLES.filter((r) => requiredRoles.includes(r) || defaultRoles.includes(r));

  const save = submit(async () => {
    if (duplicates.blocked) return;
    const text = (value: string) => optionalText(value, 'create');
    const body: Record<string, unknown> = withoutUndefined({
      firstName: form.firstName,
      lastName: form.lastName,
      email: text(form.email),
      phone: text(form.phone),
      phone2: text(form.phone2),
      cuit: text(form.cuit),
      fiscalCondition: text(form.fiscalCondition),
      notes: text(form.notes),
      personType: text(form.personType),
      dni: text(form.dni),
      address: text(form.address),
      maritalStatus: text(form.maritalStatus),
      nationality: text(form.nationality),
      payoutMethod: text(form.payoutMethod),
      bankName: text(form.bankName),
      cbu: text(form.cbu),
      bankAlias: text(form.bankAlias),
      ...(roles.length > 0 ? { roles } : {}),
      ...(acknowledged && matches.warnings.length > 0 ? { acknowledgeDuplicates: acknowledgedIds(matches.warnings) } : {}),
    });
    try {
      const res = await apiClient<{ id: string; firstName?: string; lastName?: string }>('/persons', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onSelected({ id: res.id, firstName: res.firstName ?? form.firstName.trim(), lastName: res.lastName ?? form.lastName.trim() });
      onClose();
    } catch (err) {
      if (!duplicates.rearm(err)) throw err;
    }
  });

  /** Usa a la persona que ya existe: le agrega los roles obligatorios que le faltan y la devuelve. */
  async function adoptExisting(personId: string) {
    setUsing(true);
    setUseError(null);
    try {
      const person = await apiClient<{ id: string; firstName: string; lastName: string; deletedAt?: string | null; roles?: { role: string }[] }>(
        `/persons/${personId}`,
      );
      const has = new Set((person.roles ?? []).map((r) => r.role));
      for (const role of requiredRoles.filter((r) => !has.has(r))) {
        await apiClient(`/persons/${personId}/roles`, { method: 'POST', body: JSON.stringify({ role }) });
      }
      onSelected({ id: person.id, firstName: person.firstName, lastName: person.lastName, deletedAt: person.deletedAt ?? null });
      onClose();
    } catch (err) {
      setUseError(err);
    } finally {
      setUsing(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    // El diálogo puede estar dentro de otro formulario en el árbol de React: el envío no debe subir.
    e.stopPropagation();
    void save(e);
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <DialogHeader>
        <h2 className="text-base font-semibold text-[var(--color-text)]">{title}</h2>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <p className="text-sm text-[var(--color-muted)]">{tQuick('hint')}</p>
        {formError != null &&
          (deletedOwnerOf(formError) ? (
            <DeletedOwnerNotice error={formError} />
          ) : (
            <ErrorNotice error={formError} fallback={tForm('error')} />
          ))}
        {useError != null && <ErrorNotice error={useError} fallback={tQuick('useError')} />}
        <DuplicateNotice
          blocking={matches.blocking}
          warnings={matches.warnings}
          acknowledged={acknowledged}
          onAcknowledge={duplicates.setAcknowledged}
          onUse={(id) => void adoptExisting(id)}
          newTab
        />
        <PersonFields values={form} errors={errors} set={set} onCheck={() => void duplicates.check()} mode="create" compact />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={working}>
          {tCommon('cancel')}
        </Button>
        <Button type="submit" disabled={working || duplicates.blocked}>
          {submitting ? tForm('creating') : tQuick('submit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
