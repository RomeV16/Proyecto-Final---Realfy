'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { isValidCuit } from '@realfy/shared';
import { apiClient } from '@/lib/api-client';
import { useReadAccessForWrite } from '@/lib/permissions';
import { formatCuitInput } from '@/lib/cuit';
import { Link } from '@/i18n/navigation';
import { optionalText, withoutUndefined, type FormMode } from '@/lib/form-body';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { DuplicateNotice, acknowledgedIds, duplicateWarningsOf, type PersonMatch } from '@/components/persons/duplicate-notice';
import { DeletedOwnerNotice, deletedOwnerOf } from '@/components/restore/deleted-owner-notice';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';

interface ProviderFormValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  cuit: string;
  /** Rubros separados por comas. */
  rubros: string;
  /** Zonas de cobertura separadas por comas. */
  coverageZones: string;
  notes: string;
}

const EMPTY: ProviderFormValues = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  cuit: '',
  rubros: '',
  coverageZones: '',
  notes: '',
};

/** Parte un texto separado por comas en valores limpios, sin vacíos ni repetidos. */
export function parseList(raw: string): string[] {
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

/** Cuerpo de alta (`POST /providers`) o edición (`PATCH /providers/:id`). Al editar, vaciar un dato lo borra. */
export function providerBody(values: ProviderFormValues, mode: FormMode, canReadDocument = true) {
  // Sin permiso para ver documentos el CUIT llega oculto: al editar no se manda vacío (borraría el guardado).
  const hiddenCuit = mode === 'edit' && !canReadDocument && !values.cuit.trim();
  return withoutUndefined({
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    email: optionalText(values.email, mode),
    phone: optionalText(values.phone, mode),
    cuit: hiddenCuit ? undefined : optionalText(values.cuit, mode),
    rubros: parseList(values.rubros),
    coverageZones: parseList(values.coverageZones),
    notes: optionalText(values.notes, mode),
  });
}

interface ProviderFormProps {
  mode: FormMode;
  providerId?: string;
  initial?: Partial<ProviderFormValues>;
  /** Se llama con el id del proveedor ya guardado. */
  onSaved: (id: string) => void;
  /** Sin esto no se muestra el botón "Cancelar" (el alta tiene su propio enlace de salida). */
  onCancel?: () => void;
  cancelSlot?: React.ReactNode;
}

/** Formulario de alta y edición de un proveedor: contacto, rubros, zonas de cobertura y notas. */
export function ProviderForm({ mode, providerId, initial, onSaved, onCancel, cancelSlot }: ProviderFormProps) {
  const tForm = useTranslations('providers.form');
  const tCommon = useTranslations('common');
  // Mientras la política de lectura carga, el CUIT cuenta como oculto (no se manda vacío) y no se deja guardar.
  const { canRead: canReadDocument, loading: policyLoading } = useReadAccessForWrite('persons.document');
  const waitingPolicy = mode === 'edit' && policyLoading;

  const [values, setValues] = useState<ProviderFormValues>({ ...EMPTY, ...initial });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Un alta con el CUIT de una persona que ya existe reutiliza su ficha: se avisa antes de seguir.
  const [reused, setReused] = useState<{ id: string; ignored: string[] } | null>(null);
  // Personas con el mismo correo o teléfono que avisó la API: para seguir hay que confirmar que es otra.
  const [duplicates, setDuplicates] = useState<PersonMatch[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);

  const rubros = parseList(values.rubros);
  const zones = parseList(values.coverageZones);
  const canSubmit =
    !!values.firstName.trim() && !!values.lastName.trim() && rubros.length > 0 && zones.length > 0;

  const field = (name: keyof ProviderFormValues) => ({
    value: values[name],
    onChange: (e: { target: { value: string } }) => setValues((prev) => ({ ...prev, [name]: e.target.value })),
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (waitingPolicy) return;
    if (!canSubmit) {
      setError(tForm('requiredFields'));
      return;
    }
    const cuit = values.cuit.trim();
    if (cuit && !isValidCuit(cuit.replace(/\D/g, ''))) {
      setError(tForm('cuitInvalid'));
      return;
    }
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = providerBody(values, mode, canReadDocument);
      if (acknowledged && duplicates.length > 0) body.acknowledgeDuplicates = acknowledgedIds(duplicates);
      if (mode === 'create') {
        const created = await apiClient<{ id: string; reused?: boolean; ignoredFields?: string[] }>('/providers', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (created.reused) {
          setReused({ id: created.id, ignored: created.ignoredFields ?? [] });
          setSubmitting(false);
          return;
        }
        onSaved(created.id);
      } else {
        await apiClient(`/providers/${providerId}`, { method: 'PATCH', body: JSON.stringify(body) });
        onSaved(providerId!);
      }
    } catch (err) {
      const warnings = duplicateWarningsOf(err);
      if (warnings) {
        setDuplicates(warnings);
        setAcknowledged(false);
      } else {
        setError(err);
      }
      setSubmitting(false);
    }
  }

  if (reused) {
    const names = reused.ignored.map((key) => (tForm.has(key) ? tForm(key) : key));
    return (
      <div className="w-full max-w-2xl space-y-4" role="status">
        <p className="card-lux p-6 text-sm">
          {tForm('reusedNotice')}
          {names.length > 0 && ` ${tForm('reusedIgnored', { fields: names.join(', ') })}`}
        </p>
        <Link href={`/providers/${reused.id}`}>
          <Button type="button" variant="primary" onClick={() => onSaved(reused.id)}>
            {tForm('reusedContinue')}
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="w-full max-w-2xl space-y-6">
      {error != null &&
        (deletedOwnerOf(error) ? (
          <DeletedOwnerNotice error={error} />
        ) : (
          <ErrorNotice error={error} fallback={typeof error === 'string' ? undefined : tForm('error')} />
        ))}
      <DuplicateNotice blocking={[]} warnings={duplicates} acknowledged={acknowledged} onAcknowledge={setAcknowledged} />

      <div className="card-lux p-6 space-y-5">
        <div>
          <h2 className="h3">{tForm('personalInfo')}</h2>
          <p className="text-sm text-[var(--color-muted)] mt-1">{tForm('personalInfoHint')}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            id="firstName"
            label={`${tForm('firstName')} *`}
            {...field('firstName')}
            placeholder={tForm('firstNamePlaceholder')}
            required
          />
          <Input
            id="lastName"
            label={`${tForm('lastName')} *`}
            {...field('lastName')}
            placeholder={tForm('lastNamePlaceholder')}
            required
          />
          <Input
            id="email"
            type="email"
            label={tForm('email')}
            {...field('email')}
            placeholder={tForm('emailPlaceholder')}
          />
          <Input
            id="phone"
            type="tel"
            label={tForm('phone')}
            {...field('phone')}
            placeholder={tForm('phonePlaceholder')}
          />
          <Input
            id="cuit"
            label={tForm('cuit')}
            value={values.cuit}
            onChange={(e) => setValues((prev) => ({ ...prev, cuit: formatCuitInput(e.target.value) }))}
            placeholder={mode === 'edit' && !policyLoading && !canReadDocument ? tForm('documentHidden') : tForm('cuitPlaceholder')}
            maxLength={13}
          />
        </div>
      </div>

      <div className="card-lux p-6 space-y-5">
        <div>
          <h2 className="h3">{tForm('providerInfo')}</h2>
          <p className="text-sm text-[var(--color-muted)] mt-1">{tForm('providerInfoHint')}</p>
        </div>

        <div className="space-y-2">
          <Input
            id="rubros"
            label={`${tForm('rubrosLabel')} *`}
            {...field('rubros')}
            placeholder={tForm('rubrosPlaceholder')}
            hint={tForm('rubrosHint')}
          />
          {rubros.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {rubros.map((r) => (
                <span key={r} className="px-3 py-1.5 rounded-full text-sm bg-brand-50 text-brand-700 border border-brand-200">
                  {r}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Input
            id="coverageZones"
            label={`${tForm('coverageZonesLabel')} *`}
            {...field('coverageZones')}
            placeholder={tForm('coverageZonesPlaceholder')}
            hint={tForm('coverageZonesHint')}
          />
          {zones.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {zones.map((z) => (
                <span key={z} className="px-3 py-1.5 rounded-full text-sm bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {z}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="notes" className="text-[0.8rem] font-medium text-[var(--color-text)]">
            {tForm('notes')}
          </label>
          <textarea
            id="notes"
            {...field('notes')}
            placeholder={tForm('notesPlaceholder')}
            rows={3}
            className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-muted)] transition-[border-color,box-shadow] duration-300 focus:outline-none focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-brand-500)_15%,transparent)] focus:border-brand-500 resize-none"
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={submitting || waitingPolicy || (duplicates.length > 0 && !acknowledged)}>
          {submitting ? (
            <>
              <Spinner className="h-4 w-4 text-white" />
              {mode === 'create' ? tForm('creating') : tForm('updating')}
            </>
          ) : (
            tForm('submit')
          )}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
            {tCommon('cancel')}
          </Button>
        )}
        {cancelSlot}
      </div>
    </form>
  );
}
